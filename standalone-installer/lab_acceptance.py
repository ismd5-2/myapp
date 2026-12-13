#!/usr/bin/env python3
"""Phase 5: read-only acceptance probes on an explicitly authorized isolated lab.

This is NOT an installer, backup tool, certificate issuer or production verifier.
Never touches aaPanel/Nginx configs, Docker resources or application data.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import urllib.error
import urllib.request

from runtime_probe import accepted, readiness_summary

from deploy_engine import installed_project

PROJECT = installed_project()
NAMESPACE = PROJECT.split("-", 1)[0]
MARKER_TEXT = NAMESPACE.upper() + "_STANDALONE_LAB_ONLY=1\n"
SERVICES = {"app", "mongodb", "redis", "mongo-init"}
HEALTHY = {"app", "mongodb", "redis"}
IMAGE_KEYS = {"app", "mongodb", "redis"}
PORT_MIN, PORT_MAX = 39080, 39099
MANAGED_FILES = {
    "compose.json", "plan.json", "mongo-bootstrap.js", "ROLLBACK.txt",
    "nginx/review-only.conf", "secrets/app.env", "secrets/mongo-keyfile",
    "secrets/mongo-root-password", "secrets/mongo-app-password",
    "secrets/redis-password", "secrets/redis.acl", "owner.json", "state.json",
}
MONGO_PROBE = """const fs=require('fs');
const admin=db.getSiblingDB('admin');
const auth=admin.auth('root',fs.readFileSync('/run/secrets/mongo-root-password','utf8').trim());
if (auth!==1 && (!auth || auth.ok!==1)) quit(21);
const hello=admin.hello();
if(hello.setName!=='ismd5-standalone-rs'||hello.isWritablePrimary!==true) quit(22);
if(admin.runCommand({replSetGetStatus:1}).ok!==1) quit(23);
print('QIT_MONGO_READY_OK');""".replace("ismd5-standalone", PROJECT)
REDIS_PROBE = 'REDISCLI_AUTH="$(cat /run/secrets/redis-password)" redis-cli --no-auth-warning --user ismd5 ping'.replace('ismd5', NAMESPACE)


class LabError(Exception):
    pass


def paths() -> tuple[Path, Path, bool]:
    if os.environ.get("ISMD5_INSTALLER_TESTING") == "1":
        raw = os.environ.get("ISMD5_INSTALLER_TEST_ROOT", "")
        root = Path(raw)
        if (not raw or not root.is_absolute() or not root.is_dir() or root.is_symlink()
                or root.resolve() != root or root == Path("/")):
            raise LabError("Invalid isolated test fixture root")
        return root / "srv" / PROJECT, root / "etc" / NAMESPACE / "standalone-lab.marker", True
    if os.environ.get("ISMD5_INSTALLER_TEST_ROOT"):
        raise LabError("Fixture root is permitted in test mode only")
    return Path("/srv") / PROJECT, Path("/etc") / NAMESPACE / "standalone-lab.marker", False


def authorize(marker: Path, fixture: bool) -> None:
    try:
        meta = marker.lstat()
        if (not stat.S_ISREG(meta.st_mode) or stat.S_IMODE(meta.st_mode) & 0o077
                or marker.is_symlink() or marker.resolve() != marker
                or marker.read_text(encoding="ascii") != MARKER_TEXT):
            raise LabError("Private lab authorization marker is invalid")
        if not fixture and (os.geteuid() != 0 or meta.st_uid != 0):
            raise LabError("Lab acceptance requires root and a root-owned marker")
    except (FileNotFoundError, UnicodeError) as exc:
        raise LabError("Explicit private lab authorization marker is required") from exc


def safe_tree(root: Path, fixture: bool) -> None:
    if (not root.is_absolute() or not root.is_dir() or root.is_symlink()
            or root.resolve() != root or stat.S_IMODE(root.stat().st_mode) & 0o077):
        raise LabError("Standalone install root must be a private real directory")
    if not fixture and (root != Path("/srv") / PROJECT or root.stat().st_uid != 0):
        raise LabError("Unexpected or non-root-owned installation directory")
    actual = set()
    for item in root.rglob("*"):
        if item.is_symlink():
            raise LabError("Installation contains an unexpected symlink")
        if item.is_file():
            meta = item.stat()
            if (not stat.S_ISREG(meta.st_mode) or stat.S_IMODE(meta.st_mode) & 0o077
                    or (not fixture and meta.st_uid != 0)):
                raise LabError("Installation contains a nonprivate or irregular file")
            actual.add(item.relative_to(root).as_posix())
        elif item.is_dir():
            meta = item.stat()
            if stat.S_IMODE(meta.st_mode) & 0o077 or (not fixture and meta.st_uid != 0):
                raise LabError("Installation contains a nonprivate directory")
        else:
            raise LabError("Installation contains an unsupported filesystem entry")
    if actual != MANAGED_FILES:
        raise LabError("Installed file inventory differs from the standalone manifest")


def load_installation(root: Path, expected_domain: str, expected_commit: str) -> tuple[dict, dict]:
    if not re.fullmatch(r"[a-f0-9]{40}", expected_commit):
        raise LabError("Exact lowercase 40-character commit is required")
    if (not re.fullmatch(r"[a-z0-9.-]{1,253}", expected_domain)
            or expected_domain.startswith(".") or ".." in expected_domain
            or len(expected_domain.split(".")) < 2):
        raise LabError("Invalid expected domain")
    try:
        owner = json.loads((root / "owner.json").read_text(encoding="utf-8"))
        state = json.loads((root / "state.json").read_text(encoding="utf-8"))
        plan = json.loads((root / "plan.json").read_text(encoding="utf-8"))
        compose = json.loads((root / "compose.json").read_text(encoding="utf-8"))
        env = (root / "secrets/app.env").read_text(encoding="utf-8")
    except (OSError, ValueError, UnicodeError) as exc:
        raise LabError("Installation metadata cannot be read or parsed") from exc
    if any(x.get("owner") != PROJECT + "-installer" or x.get("project") != PROJECT
           or x.get("installId") != owner.get("installId") for x in (owner, state)):
        raise LabError("Installation owner/journal identity mismatch")
    if (owner.get("commit") != expected_commit or state.get("commit") != expected_commit
            or state.get("domain") != expected_domain or plan.get("domain") != expected_domain
            or plan.get("release", {}).get("commit") != expected_commit):
        raise LabError("Installation commit/domain does not match trusted inputs")
    if state.get("state") != "ready-local" or state.get("step") != "health":
        raise LabError("Standalone installation has not reached local readiness")
    if state.get("volumeDeletionAllowed") is not False or state.get("ingress") != "pending-manual-review":
        raise LabError("Unexpected ownership/recovery state")
    if compose.get("name") != PROJECT or set(compose.get("services", {})) != SERVICES:
        raise LabError("Unexpected Compose project or services")
    services = compose["services"]
    binding = plan.get("appBinding", "")
    match = re.fullmatch(r"127\.0\.0\.1:(\d{5})", binding)
    if (
        not match
        or not PORT_MIN <= int(match.group(1)) <= PORT_MAX
        or state.get("appBinding") != binding
        or services["app"].get("ports") != [binding + ":3000"]
    ):
        raise LabError("Standalone application binding changed unexpectedly")
    if any("ports" in services[x] for x in ("mongodb", "redis", "mongo-init")):
        raise LabError("Database/cache may not expose host ports")
    if compose.get("networks", {}).get("backend", {}).get("internal") is not True:
        raise LabError("Database/cache network must remain private")
    for service, secret in (("mongodb", "mongo-keyfile"), ("redis", "redis-acl")):
        command = services[service].get("command")
        if isinstance(command, list) and all(isinstance(arg, str) for arg in command):
            command = " ".join(command)
        if not isinstance(command, str) or not re.search(
            re.escape("/run/secrets/" + secret) + r"(?=$|[\s'\";&|)])", command
        ):
            raise LabError("Database/cache authentication configuration changed")
    images = plan.get("release", {}).get("imageDigests", {})
    if not isinstance(images, dict) or set(images) != IMAGE_KEYS:
        raise LabError("Release image digest inventory is incomplete")
    image_re = re.compile(r"^[a-z0-9][a-z0-9./:_-]+@sha256:[0-9a-f]{64}$")
    if any(not isinstance(images[x], str) or not image_re.fullmatch(images[x]) for x in IMAGE_KEYS):
        raise LabError("Invalid or mutable OCI image digest")
    if (services["app"].get("image") != images["app"]
            or services["mongodb"].get("image") != images["mongodb"]
            or services["mongo-init"].get("image") != images["mongodb"]
            or services["redis"].get("image") != images["redis"]):
        raise LabError("Compose image digest drift detected")
    if ("APP_URL=https://" + expected_domain + "\n") not in ("\n" + env + ("" if env.endswith("\n") else "\n")):
        raise LabError("Application domain configuration mismatch")
    if "VPS_FLEET_PRIMARY=false\n" not in (env + ("" if env.endswith("\n") else "\n")):
        raise LabError("Standalone Fleet isolation policy missing")
    if not owner.get("installId") or not re.fullmatch(r"[a-f0-9]{32}", owner["installId"]):
        raise LabError("Installation identity is invalid")
    if plan.get("isolated", {}).get("fleetWorkerEnabled") is not False:
        raise LabError("Standalone plan unexpectedly enables Fleet")
    return plan, compose


def docker_cli(fixture: bool) -> str:
    if fixture:
        binary = shutil.which("docker")
        if not binary:
            raise LabError("Isolated mock Docker CLI missing")
        root = Path(os.environ["ISMD5_INSTALLER_TEST_ROOT"])
        if Path(binary).resolve().parent != root.parent / "bin":
            raise LabError("Docker test binary outside fixture tools")
        return binary
    for candidate in ("/usr/bin/docker", "/usr/local/bin/docker"):
        p = Path(candidate)
        try:
            meta = p.lstat()
        except FileNotFoundError:
            continue
        if (stat.S_ISREG(meta.st_mode) and meta.st_uid == 0 and not meta.st_mode & 0o022
                and os.access(p, os.X_OK)):
            return candidate
        raise LabError("Untrusted Docker CLI")
    raise LabError("Trusted Docker CLI not installed")


def docker(root: Path, fixture: bool, args: list[str], timeout: int = 45) -> str:
    try:
        proc = subprocess.run([docker_cli(fixture), *args], cwd=root, text=True,
                              capture_output=True, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise LabError("Read-only Docker probe failed or timed out") from exc
    if proc.returncode:
        # Never expose stderr: Docker can echo command/env/secrets in diagnostics.
        raise LabError("Docker read-only probe failed")
    return proc.stdout.strip()


def compose_cmd(root: Path, fixture: bool, extra: list[str]) -> str:
    return docker(root, fixture, ["compose", "-p", PROJECT, "-f", "compose.json", *extra])


def container_inventory(root: Path, fixture: bool) -> None:
    raw = compose_cmd(root, fixture, ["ps", "-a", "--format", "json"])
    try:
        payload = json.loads(raw) if raw.startswith("[") else [json.loads(line) for line in raw.splitlines() if line]
    except (ValueError, TypeError) as exc:
        raise LabError("Invalid Docker Compose service inventory") from exc
    if not isinstance(payload, list) or len(payload) != len(SERVICES):
        raise LabError("Unexpected number of standalone containers")
    service_names = set()
    for svc in payload:
        if not isinstance(svc, dict) or svc.get("Service") not in SERVICES:
            raise LabError("Foreign or unknown Compose service detected")
        name = svc["Service"]
        if name in service_names or svc.get("Project") != PROJECT:
            raise LabError("Duplicate or foreign Compose service identity")
        service_names.add(name)
        ident = svc.get("ID", "")
        if not isinstance(ident, str) or not re.fullmatch(r"[a-f0-9]{12,64}", ident):
            raise LabError("Invalid Compose container identity")
        labels = docker(root, fixture, ["inspect", ident, "--format", "{{json .Config.Labels}}"])
        try:
            parsed = json.loads(labels)
        except ValueError as exc:
            raise LabError("Docker container labels are unreadable") from exc
        if (not isinstance(parsed, dict) or parsed.get("com.docker.compose.project") != PROJECT
                or parsed.get("com.docker.compose.service") != name):
            raise LabError("Container ownership labels do not match standalone installation")
        if name in HEALTHY:
            if svc.get("State") != "running" or svc.get("Health") != "healthy":
                raise LabError("Standalone service is not healthy: " + name)
        elif svc.get("State") != "exited" or svc.get("ExitCode") != 0:
            raise LabError("MongoDB init job has not completed successfully")
    if service_names != SERVICES:
        raise LabError("Missing standalone Compose services")


def canonical_repo_digest(value: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[^@\s]+@sha256:[a-f0-9]{64}", value):
        raise LabError("Invalid immutable Docker repository digest")
    repository, digest = value.split("@")
    for official in ("mongo", "redis"):
        if repository in {
            official,
            "library/" + official,
            "docker.io/" + official,
            "docker.io/library/" + official,
            "index.docker.io/library/" + official,
        }:
            repository = "docker.io/library/" + official
            break
    return repository + "@" + digest


def image_digests(root: Path, fixture: bool, images: dict) -> None:
    for ref in images.values():
        raw = docker(root, fixture, ["image", "inspect", ref, "--format", "{{json .RepoDigests}}"])
        try:
            observed = json.loads(raw)
        except ValueError as exc:
            raise LabError("Docker image digest inventory invalid") from exc
        if not isinstance(observed, list) or canonical_repo_digest(ref) not in {
            canonical_repo_digest(value) for value in observed
        }:
            raise LabError("Docker image does not match the trusted immutable digest")


def authenticated_probes(root: Path, fixture: bool) -> None:
    mongo = compose_cmd(
        root, fixture, ["exec", "-T", "mongodb", "mongosh", "--norc", "--quiet", "--eval", MONGO_PROBE]
    )
    if mongo != "QIT_MONGO_READY_OK":
        raise LabError("Authenticated MongoDB replica-set health not confirmed")
    redis = compose_cmd(root, fixture, ["exec", "-T", "redis", "sh", "-ec", REDIS_PROBE])
    if redis != "PONG":
        raise LabError("Authenticated Redis health not confirmed")


class RejectRedirects(urllib.request.HTTPRedirectHandler):
    """A redirect to another host must not certify this application."""

    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


def verified_readiness(url: str, commit: str, *, timeout: int) -> None:
    request = urllib.request.Request(url)
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({}), RejectRedirects()).open(
            request, timeout=timeout
        ) as response:
            if not accepted(readiness_summary(response.status, response.read(16384), commit)):
                raise LabError("Readiness requires the exact release and compatible migrations/subsystems")
    except (OSError, ValueError) as exc:
        raise LabError("Certificate/routing/readiness check failed") from exc


def local_ready(port: int, commit: str) -> None:
    verified_readiness(f"http://127.0.0.1:{port}/api/system/ready", commit, timeout=5)


def static_site_review(site: Path, domain: str, port: int, aapanel: bool, fixture: bool) -> None:
    # No nginx -s reload, no writing, and no automatic certificate management.
    prefixes = (["/www/server/panel/vhost/nginx"] if aapanel
                else ["/etc/nginx/sites-enabled", "/etc/nginx/sites-available", "/etc/nginx/conf.d"])
    if fixture:
        root = Path(os.environ["ISMD5_INSTALLER_TEST_ROOT"])
        prefixes = [str(root / p.lstrip("/")) for p in prefixes]
    if (not site.is_absolute() or site.is_symlink() or site.resolve() != site
            or site.suffix != ".conf" or not site.is_file()
            or stat.S_IMODE(site.stat().st_mode) & 0o022):
        raise LabError("Nginx site candidate must be a trusted regular configuration file")
    if not any(site.is_relative_to(Path(prefix)) for prefix in prefixes):
        raise LabError("Nginx site is outside the expected aaPanel/system configuration scope")
    content = site.read_text(encoding="utf-8")
    if (not re.search(r"(?m)^\s*server_name\s+" + re.escape(domain) + r"\s*;\s*(?:#.*)?$", content)
            or not re.search(r"(?m)^\s*proxy_pass\s+http://127\.0\.0\.1:" + str(port) + r"\s*;", content)):
        raise LabError("Nginx site does not contain the expected standalone domain and loopback proxy")
    # Static review is not effective-config verification; nginx -t/T and TLS remain separate.


def remote_https(domain: str, commit: str) -> None:
    verified_readiness("https://" + domain + "/api/system/ready", commit, timeout=6)


def check(args) -> dict:
    root, marker, fixture = paths()
    authorize(marker, fixture)
    safe_tree(root, fixture)
    plan, _ = load_installation(root, args.domain, args.commit)
    report = {"schemaVersion": 1, "phase": "isolated-lab-acceptance", "status": "pass",
              "domain": args.domain, "commit": args.commit, "project": PROJECT,
              "checks": [], "pending": ["backup-restore-drill", "nginx-effective-config-validation", "signed-release-provenance"],
              "hostServicesChanged": False, "productionCertified": False}
    def add(name: str, callback) -> None:
        try:
            callback()
        except LabError as exc:
            report["status"] = "blocked"
            report["checks"].append({"name": name, "status": "blocked", "detail": str(exc)})
        else:
            report["checks"].append({"name": name, "status": "pass"})
    add("compose-inventory", lambda: container_inventory(root, fixture))
    add("image-digests", lambda: image_digests(root, fixture, plan["release"]["imageDigests"]))
    add("mongo-redis-auth", lambda: authenticated_probes(root, fixture))
    port = int(plan["appBinding"].rsplit(":", 1)[1])
    add("local-readiness", lambda: local_ready(port, args.commit))
    if args.nginx_site:
        add("nginx-site-static-review", lambda: static_site_review(args.nginx_site, args.domain, port,
                                                                     plan["host"].get("aaPanel", False), fixture))
    else:
        report["pending"].append("nginx-site-static-review")
    if args.check_https:
        add("public-https", lambda: remote_https(args.domain, args.commit))
    else:
        report["pending"].append("public-https")
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="Application lab-only, read-only acceptance; never production certification")
    parser.add_argument("--domain", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--nginx-site", type=Path, help="Optional existing lab Nginx conf to review without changing")
    parser.add_argument("--check-https", action="store_true", help="Opt in to an external HTTPS readiness GET")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        report = check(args)
    except (LabError, OSError, KeyError, TypeError, ValueError) as exc:
        report = {"schemaVersion": 1, "phase": "isolated-lab-acceptance", "status": "blocked",
                  "checks": [], "error": str(exc), "hostServicesChanged": False,
                  "productionCertified": False}
    if args.json:
        print(json.dumps(report, sort_keys=True))
    else:
        print("Application Standalone lab acceptance:", report["status"].upper())
        for item in report.get("checks", []):
            print("  %s: %s%s" % (item["name"], item["status"],
                                 " — " + item["detail"] if "detail" in item else ""))
        for name in report.get("pending", []):
            print("  PENDING:", name)
        if report.get("error"):
            print("  BLOCKED:", report["error"])
        print("Production certified: NO; no host changes made.")
    return 0 if report["status"] == "pass" else 3


if __name__ == "__main__":
    sys.exit(main())
