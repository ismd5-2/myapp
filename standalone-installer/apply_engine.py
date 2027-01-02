#!/usr/bin/env python3
"""Application Standalone Phase 4: opt-in, LAB-ONLY Docker apply executor.

No deployment is performed unless an explicit local lab gate, exact confirmation,
first-install ownership checks and fresh preflight all pass. Never writes Nginx,
modifies aaPanel, installs OS packages, deletes Docker volumes or touches Fleet.

The lab executor is intentionally not certified for production. No resume/update.
"""
from __future__ import annotations

import argparse
import ctypes
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import uuid

from deploy_engine import (
    PROJECT, PROJECTS, LEGACY_PROJECT, installed_project, project_name, DeployPlanError, build_compose, fqdn, inspect_host,
    make_plan, mongo_bootstrap, nginx_preview, validate_staged_release,
)
from runtime_probe import NoRedirect, accepted, readiness_summary

LAB_MARKER = "ISMD5_STANDALONE_LAB_ONLY=1\n"
EXPECTED_FILES = {
    "compose.json", "plan.json", "mongo-bootstrap.js", "ROLLBACK.txt",
    "nginx/review-only.conf", "secrets/app.env", "secrets/mongo-keyfile",
    "secrets/mongo-root-password", "secrets/mongo-app-password",
    "secrets/redis-password", "secrets/redis.acl",
}
EXPECTED_ENV_KEYS = {
    "NODE_ENV", "HOST", "PORT", "APP_NAME", "APP_URL", "TRUST_PROXY",
    "VPS_FLEET_PRIMARY", "CLUSTER_EXPECTED_NODES", "CACHE_DRIVER", "REALTIME_DRIVER",
    "RATE_LIMIT_STORE", "RATE_LIMIT_FAIL_CLOSED", "MONGO_URI", "REDIS_URL",
    "REDIS_PREFIX", "JWT_SECRET", "TOTP_ENCRYPTION_KEY",
}


class ApplyError(Exception):
    pass


class ImageUnavailable(ApplyError):
    pass


def lab_paths() -> tuple[Path, Path, Path, bool]:
    """Fixture mode cannot write outside the fixture; real mode uses fixed paths."""
    if os.environ.get("ISMD5_INSTALLER_TESTING") == "1":
        root_arg = os.environ.get("ISMD5_INSTALLER_TEST_ROOT", "")
        root = Path(root_arg)
        if not root_arg or not root.is_absolute() or not root.is_dir() or root.is_symlink() or root.resolve() != root or root == Path("/"):
            raise ApplyError("Invalid isolated test fixture root")
        fixture = True
    else:
        root, fixture = Path("/"), False
    project = installed_project(root)
    return (root / "srv" / project, root / "run/lock" / (project + ".lock"),
            root / "etc" / project.split("-", 1)[0] / "standalone-lab.marker", fixture)


def check_lab_marker(marker: Path, fixture: bool) -> None:
    try:
        info = marker.lstat()
        if not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) & 0o077:
            raise ApplyError("Lab authorization marker must be a private regular file")
        if not fixture and (os.geteuid() != 0 or info.st_uid != 0):
            raise ApplyError("Lab apply requires root-owned authorization marker and root process")
        expected = "QUANGIT_STANDALONE_LAB_ONLY=1\n" if marker.parent.name == "quangit" else LAB_MARKER
        if marker.read_text(encoding="ascii") != expected:
            raise ApplyError("Lab authorization marker has unexpected content")
    except FileNotFoundError as exc:
        raise ApplyError("Lab authorization marker missing; apply is disabled by default") from exc


def check_private_tree(path: Path) -> None:
    if not path.is_absolute() or not path.is_dir() or path.is_symlink() or path.resolve() != path:
        raise ApplyError("Prepared directory must be an existing absolute, non-symlink directory")
    if stat.S_IMODE(path.stat().st_mode) & 0o077:
        raise ApplyError("Prepared directory must be owner-private (0700)")
    found = set()
    for item in path.rglob("*"):
        if item.is_symlink():
            raise ApplyError("Prepared output contains a symlink")
        if item.is_file():
            if not stat.S_ISREG(item.stat().st_mode) or stat.S_IMODE(item.stat().st_mode) & 0o077:
                raise ApplyError("Prepared output files must be private regular files")
            found.add(item.relative_to(path).as_posix())
        elif not item.is_dir():
            raise ApplyError("Prepared output contains unsupported filesystem entries")
    if found != EXPECTED_FILES:
        raise ApplyError("Prepared output inventory differs from the expected deployment plan")


def parse_env(text: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in text.splitlines():
        if not line or "=" not in line:
            raise ApplyError("Malformed prepared environment")
        name, value = line.split("=", 1)
        if not re.fullmatch(r"[A-Z_][A-Z0-9_]*", name) or name in out or "\x00" in value:
            raise ApplyError("Invalid or duplicated prepared environment variable")
        out[name] = value
    if set(out) != EXPECTED_ENV_KEYS:
        raise ApplyError("Unexpected environment variable inventory")
    return out


def check_prepared(directory: Path, plan: dict) -> dict[str, str]:
    check_private_tree(directory)
    try:
        prepared_plan = json.loads((directory / "plan.json").read_text())
        compose = json.loads((directory / "compose.json").read_text())
    except (ValueError, UnicodeError) as exc:
        raise ApplyError("Prepared plan or Compose config invalid") from exc
    if prepared_plan != plan or compose != build_compose(plan):
        raise ApplyError("Prepared plan differs from freshly verified host and release plan")
    project = project_name(plan)
    namespace = project.split("-", 1)[0]
    if (directory / "mongo-bootstrap.js").read_text() != mongo_bootstrap(project):
        raise ApplyError("Mongo bootstrap source differs from trusted generator")
    if (directory / "nginx/review-only.conf").read_text() != nginx_preview(plan["domain"], plan["appBinding"].rsplit(":", 1)[-1]):
        raise ApplyError("Nginx preview differs from trusted generator")
    env = parse_env((directory / "secrets/app.env").read_text())
    if any(env[k] != v for k, v in {
        "NODE_ENV": "production", "HOST": "0.0.0.0", "PORT": "3000",
        "APP_URL": "https://" + plan["domain"],
        "TRUST_PROXY": "1", "VPS_FLEET_PRIMARY": "false",
        "CLUSTER_EXPECTED_NODES": "1", "CACHE_DRIVER": "redis", "REALTIME_DRIVER": "redis",
        "RATE_LIMIT_STORE": "redis", "RATE_LIMIT_FAIL_CLOSED": "true",
        "REDIS_PREFIX": project
    }.items()):
        raise ApplyError("Prepared environment violates standalone safety policy")
    if env["APP_NAME"] not in {"Application", "ISMD5"} and not (
            project == LEGACY_PROJECT and env["APP_NAME"].lower() == "quangit"):
        raise ApplyError("Unexpected application name")
    mongo_pass = (directory / "secrets/mongo-app-password").read_text()
    redis_pass = (directory / "secrets/redis-password").read_text()
    root_pass = (directory / "secrets/mongo-root-password").read_text()
    keyfile = (directory / "secrets/mongo-keyfile").read_text()
    if any(len(x) < 32 or not re.fullmatch(r"[A-Za-z0-9_-]+", x)
           for x in (mongo_pass, redis_pass, root_pass)):
        raise ApplyError("Prepared credentials malformed or insufficiently random")
    # Mongo keyfiles use standard Base64, unlike URL-safe URI credentials.
    # Match the generator's 96-byte / 128-character format without padding.
    if not re.fullmatch(r"[A-Za-z0-9+/]{128}", keyfile):
        raise ApplyError("Prepared Mongo keyfile malformed")
    if (env["MONGO_URI"] != f"mongodb://{namespace}:{mongo_pass}@mongodb:27017/{namespace}?authSource={namespace}&replicaSet={project}-rs"
            or env["REDIS_URL"] != f"redis://{namespace}:{redis_pass}@redis:6379"):
        raise ApplyError("Prepared database credentials mismatch")
    acl = (directory / "secrets/redis.acl").read_text()
    if acl != f"user default off\nuser {namespace} on #" + hashlib.sha256(redis_pass.encode()).hexdigest() + f" ~* resetchannels &{project}:realtime:cluster +@all\n":
        raise ApplyError("Prepared Redis ACL and secret mismatch")
    if len(env["JWT_SECRET"]) < 43 or not re.fullmatch(r"[A-Za-z0-9_-]+", env["JWT_SECRET"]):
        raise ApplyError("JWT secret invalid")
    if not re.fullmatch(r"[a-f0-9]{64}", env["TOTP_ENCRYPTION_KEY"]):
        raise ApplyError("TOTP encryption key invalid")
    return env


def docker_binary() -> str:
    if os.environ.get("ISMD5_INSTALLER_TESTING") == "1":
        # Mock Docker is used only with an explicit, path-isolated fixture root.
        lab_paths()
        executable = shutil.which("docker")
        if not executable:
            raise ApplyError("Docker test binary is missing")
        fixture_root = Path(os.environ["ISMD5_INSTALLER_TEST_ROOT"])
        if Path(executable).resolve().parent != fixture_root.parent / "bin":
            raise ApplyError("Docker test binary must be in a dedicated fixture tool directory")
        return executable
    for binary in (Path("/usr/bin/docker"), Path("/usr/local/bin/docker")):
        try:
            info = binary.lstat()
        except FileNotFoundError:
            continue
        if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022 or not os.access(binary, os.X_OK):
            raise ApplyError("Untrusted Docker binary: root-owned executable required")
        return str(binary)
    raise ApplyError("A trusted Docker CLI is not installed")


def docker(args: list[str], *, cwd: Path | None = None, timeout: int = 120) -> str:
    try:
        local = [] if os.environ.get("ISMD5_INSTALLER_TESTING") == "1" else ["--host=unix:///var/run/docker.sock"]
        result = subprocess.run([docker_binary(), *local, *args], cwd=cwd, capture_output=True, text=True,
                                timeout=timeout, check=False)
    except subprocess.TimeoutExpired as exc:
        if args[0] == "pull":
            raise ImageUnavailable("Docker image source timed out") from exc
        raise ApplyError("Docker command timed out") from exc
    except FileNotFoundError as exc:
        raise ApplyError("Docker command unavailable") from exc
    if result.returncode:
        # Docker stderr might echo credentials. Use it only to distinguish a
        # missing/unreachable registry from an integrity or daemon error.
        if args[0] == "pull" and re.search(
            r"manifest unknown|name unknown|context deadline exceeded|i/o timeout|"
            r"connection refused|connection reset|network is unreachable|no such host|"
            r"temporary failure in name resolution|unexpected status.*(?:404|429|50[0234])",
            result.stderr.lower(),
        ):
            raise ImageUnavailable("Docker image is unavailable from the selected registry")
        raise ApplyError("Docker operation failed: " + " ".join(args[:2]))
    return result.stdout.strip()


def ensure_no_project_resources() -> None:
    docker(["info", "--format", "{{.ServerVersion}}"], timeout=20)
    docker(["compose", "version"], timeout=20)
    for project in PROJECTS:
        ensure_no_resources_named(project)


def ensure_no_resources_named(project: str) -> None:
    filter_label = "label=com.docker.compose.project=" + project
    for category, args in (
        ("containers", ["ps", "-a", "--filter", filter_label, "--format", "{{.ID}}"]),
        ("networks", ["network", "ls", "--filter", filter_label, "--format", "{{.ID}}"]),
        ("volumes", ["volume", "ls", "--filter", filter_label, "--format", "{{.Name}}"]),
    ):
        if docker(args, timeout=20):
            raise ApplyError("Existing standalone " + category + " detected; ownership takeover prohibited")
    # Docker resources may be pre-created manually without Compose labels. Compose
    # can otherwise adopt their project-prefixed names and overwrite their data.
    for category, args, prefix in (
        ("containers", ["ps", "-a", "--format", "{{.Names}}"], project + "-"),
        ("networks", ["network", "ls", "--format", "{{.Name}}"], project + "_"),
        ("volumes", ["volume", "ls", "--format", "{{.Name}}"], project + "_"),
    ):
        names = docker(args, timeout=20).splitlines()
        if any(name == project or name.startswith(prefix) for name in names):
            raise ApplyError("Existing standalone " + category + " name detected without verified ownership")


def ensure_install_path(path: Path, fixture: bool) -> None:
    if not path.is_absolute() or path.is_symlink() or path.exists():
        raise ApplyError("Installation directory already exists or is unsafe; no overwrite")
    if not path.parent.is_dir() or path.parent.is_symlink() or path.parent.resolve() != path.parent:
        raise ApplyError("Installation parent must be a real existing directory")
    if path.parent.stat().st_mode & 0o022:
        raise ApplyError("Installation parent must not be group/world writable")
    if not fixture and path != Path("/srv/ismd5-standalone"):
        raise ApplyError("Live installer path must be /srv/ismd5-standalone")


def lock_exclusive(path: Path):
    if not path.parent.is_dir():
        raise ApplyError("Lock directory not available")
    flags = os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
    fd = os.open(path, flags, 0o600)
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) & 0o077:
        os.close(fd)
        raise ApplyError("Lock file ownership/permissions invalid")
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError as exc:
        os.close(fd)
        raise ApplyError("Standalone installation already running") from exc
    return fd


def journal(root: Path, *, state: str, step: str, install_id: str, plan: dict, error: str | None = None) -> None:
    project = project_name(plan)
    data = {"schemaVersion": 1, "owner": project + "-installer", "project": project,
            "installId": install_id, "state": state, "step": step,
            "commit": plan["release"]["commit"], "domain": plan["domain"],
            "appBinding": plan["appBinding"], "ingress": "pending-manual-review",
            "managedResources": ["compose-project:" + project], "volumeDeletionAllowed": False}
    if error:
        data["errorCode"] = error
    temp = root / "state.json.tmp"
    with temp.open("x", encoding="utf-8") as out:
        json.dump(data, out, sort_keys=True)
        out.write("\n")
        out.flush()
        os.fsync(out.fileno())
    temp.chmod(0o600)
    temp.replace(root / "state.json")



def publish_no_replace(source: Path, destination: Path) -> None:
    """Linux renameat2(RENAME_NOREPLACE): no TOCTOU overwrite of an empty directory."""
    libc = ctypes.CDLL(None, use_errno=True)
    try:
        renameat2 = libc.renameat2
    except AttributeError as exc:
        raise ApplyError("Atomic no-overwrite directory publish is unavailable") from exc
    renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    renameat2.restype = ctypes.c_int
    at_fdcwd = -100
    rename_noreplace = 1
    if renameat2(at_fdcwd, os.fsencode(source), at_fdcwd, os.fsencode(destination), rename_noreplace):
        raise ApplyError("Installation directory appeared or cannot be published atomically")


def installation_copy(prepared: Path, destination: Path, plan: dict, install_id: str) -> None:
    with tempfile.TemporaryDirectory(prefix=".ismd5-standalone-", dir=destination.parent) as tmp:
        stage = Path(tmp) / "root"
        stage.mkdir(mode=0o700)
        for name in sorted(EXPECTED_FILES):
            source = prepared / name
            target = stage / name
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with source.open("rb") as inp, target.open("xb") as out:
                shutil.copyfileobj(inp, out, 1024 * 1024)
            target.chmod(0o600)
        (stage / "owner.json").write_text(json.dumps({"schemaVersion": 1, "owner": "ismd5-standalone-installer",
                                                    "project": PROJECT, "installId": install_id,
                                                    "commit": plan["release"]["commit"]}, sort_keys=True) + "\n")
        (stage / "owner.json").chmod(0o600)
        journal(stage, state="prepared", step="files", install_id=install_id, plan=plan)
        # Docker secrets are bind-mounted from this newly owned private tree.
        # On enforcing hosts label only this new tree, never any source DB volume.
        if os.environ.get("ISMD5_INSTALLER_TESTING") != "1" and shutil.which("getenforce"):
            try:
                enforcement = subprocess.run(["getenforce"], capture_output=True, check=True, timeout=10).stdout.strip()
                if enforcement == b"Enforcing":
                    subprocess.run(["chcon", "-R", "-t", "container_file_t", str(stage)],
                                   capture_output=True, check=True, timeout=30)
            except (OSError, subprocess.SubprocessError) as exc:
                raise ApplyError("Cannot label the new private install tree under SELinux Enforcing") from exc
        publish_no_replace(stage, destination)


def compose(root: Path, args: list[str], timeout: int = 240) -> str:
    project = LEGACY_PROJECT if root.name == LEGACY_PROJECT else PROJECT
    return docker(["compose", "-p", project, "-f", "compose.json", *args], cwd=root, timeout=timeout)


def ready(port: int, expected_sha: str, *, timeout: int = 10) -> bool:
    try:
        # Local readiness only; no HTTP public endpoint or TLS verification here.
        request = urllib.request.Request(f"http://127.0.0.1:{port}/api/system/ready")
        with urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect()).open(request, timeout=timeout) as response:
            return accepted(readiness_summary(response.status, response.read(16384), expected_sha))
    except (OSError, http.client.HTTPException, ValueError):
        return False


def error_page_directory(install: Path, plan: dict) -> Path:
    # Keep this directory outside the private installation and secret tree.
    return install.parent.parent / "var/lib" / (project_name(plan) + "-error-pages")


def prepare_error_pages(install: Path, plan: dict, *, resume=False):
    if plan.get("staticErrorPages") is not True:
        return
    folder = error_page_directory(install, plan)
    fixture = os.environ.get("ISMD5_INSTALLER_TESTING") == "1"
    if fixture:
        folder.parent.mkdir(parents=True, exist_ok=True)
    if folder.parent.resolve(strict=True) != folder.parent:
        raise ApplyError("Unsafe error page directory parent")
    if os.path.lexists(folder):
        if not resume or folder.is_symlink() or not folder.is_dir():
            raise ApplyError("Unexpected error page directory")
    else:
        folder.mkdir(mode=0o755)
    fd = os.open(folder, os.O_NOFOLLOW | os.O_DIRECTORY | os.O_RDONLY)
    try:
        info = os.fstat(fd)
        if info.st_uid != os.geteuid() or info.st_mode & 0o002:
            raise ApplyError("Unsafe error page directory owner or mode")
        if not fixture:
            os.fchown(fd, -1, 1000)
        os.fchmod(fd, 0o775)
    finally:
        os.close(fd)


def apply(args) -> dict:
    domain = fqdn(args.domain)
    if args.confirm != f"INSTALL-STANDALONE:{domain}:{args.commit}":
        raise ApplyError("Exact domain+commit confirmation phrase required")
    install, lockfile, marker, fixture = lab_paths()
    if not args.experimental_lab:
        raise ApplyError("Experimental lab-only apply gate is not enabled")
    check_lab_marker(marker, fixture)
    fd = lock_exclusive(lockfile)
    try:
        ensure_install_path(install, fixture)
        # Every mutable input is freshly verified AFTER taking the lock.
        release = validate_staged_release(args.stage, args.commit)
        if release.get("images"):
            raise ApplyError("Offline docker-save image loading not yet certified; online pinned images only")
        report = inspect_host(domain)
        selection = getattr(args, "image_selection", None)
        plan = make_plan(release, report, selection, pusher_host=getattr(args, "pusher_host", None),
                         static_pages=getattr(args, "static_pages", False))
        check_prepared(args.prepared, plan)
        ensure_no_project_resources()
        # Validate rendered Compose before creating any installation directories.
        # Use prepared directory so Docker sees correct relative secret references.
        compose(args.prepared, ["config", "--quiet"], timeout=35)
        ensure_install_path(install, fixture)
        # A failed fresh install must never leave resumable state for an unrelated directory.
        if plan.get("staticErrorPages") is True and os.path.lexists(error_page_directory(install, plan)):
            raise ApplyError("Unexpected error page directory")
        install_id = uuid.uuid4().hex
        installation_copy(args.prepared, install, plan, install_id)
        up_attempted = False
        try:
            journal(install, state="installing", step="pull", install_id=install_id, plan=plan)
            if selection is None:
                compose(install, ["pull", "--quiet"], timeout=1200)
            else:
                for image in selection.values():
                    docker(["image", "inspect", image], timeout=30)
            # Socket ownership can change while pulling. Fail before exposing a port.
            fresh_report = inspect_host(domain)
            if (fresh_report["host"]["appPort"] != report["host"]["appPort"]
                    or fresh_report["host"]["nginx"] != report["host"]["nginx"]
                    or fresh_report["host"]["aaPanel"] != report["host"]["aaPanel"]):
                raise ApplyError("Host network/aaPanel state changed while pulling images")
            ensure_no_project_resources()
            journal(install, state="installing", step="up", install_id=install_id, plan=plan)
            prepare_error_pages(install, plan)
            up_attempted = True
            pull = ["--pull", "never"] if selection is not None else []
            compose(install, ["up", "-d", *pull, "--wait", "--wait-timeout", "240"], timeout=330)
            if not ready(int(report["host"]["appPort"]), args.commit):
                raise ApplyError("Application local readiness failed")
            journal(install, state="ready-local", step="health", install_id=install_id, plan=plan)
            return {"status": "ready-local", "phase": "experimental-lab-apply", "project": PROJECT,
                    "domain": domain, "commit": args.commit, "appBinding": plan["appBinding"],
                    "ingress": "not-configured", "tls": "not-configured", "volumesRetained": True,
                    "productionCertified": False, "fleetUsed": False, "nginxChanged": False}
        except ApplyError as exc:
            if up_attempted:
                try:
                    # Stop known service names; NEVER down --volumes or prune.
                    compose(install, ["stop", "app", "mongo-init", "redis", "mongodb"], timeout=80)
                except ApplyError:
                    pass  # Keep volumes, journal and failed containers for inspection.
            journal(install, state="failed", step="manual-recovery-required", install_id=install_id,
                    plan=plan, error="apply-step-failed")
            raise ApplyError("Installation stopped safely; persisted state and volumes retained for manual recovery") from exc
    finally:
        os.close(fd)


def main() -> int:
    parser = argparse.ArgumentParser(description="Application standalone LAB-ONLY Docker apply — NEVER production")
    parser.add_argument("--stage", type=Path, required=True)
    parser.add_argument("--prepared", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--domain", required=True)
    parser.add_argument("--apply", action="store_true", help="Explicitly opt into lab apply")
    parser.add_argument("--experimental-lab", action="store_true", help="Lab only, requires private lab marker")
    parser.add_argument("--confirm", default="", help="INSTALL-STANDALONE:domain:exact-commit")
    args = parser.parse_args()
    if not args.apply:
        parser.error("No default execution: use --apply --experimental-lab after inspecting plans")
    try:
        print(json.dumps(apply(args), sort_keys=True))
        return 0
    except (ApplyError, DeployPlanError, OSError, KeyError, TypeError, ValueError) as exc:
        # Do not echo subprocess stderr, raw secrets, paths with tokens, or Compose args.
        print("ERROR: " + str(exc), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
