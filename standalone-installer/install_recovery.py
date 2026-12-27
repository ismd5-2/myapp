"""Resume only a private, authenticated installer-owned project; never delete data."""

from __future__ import annotations

import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile

import apply_engine
import deploy_engine
from distribution import selected_images, DistributionError, OFFLINE_REGISTRY, VPS_MIRRORS
from install_session import SessionError


def private_json(path: Path) -> dict:
    info = path.lstat()
    if (
        path.is_symlink()
        or not stat.S_ISREG(info.st_mode)
        or info.st_uid != os.geteuid()
        or info.st_mode & 0o077
        or info.st_size > 1024 * 1024
    ):
        raise SessionError("Recovery metadata must be an owned private regular file")
    value = json.loads(path.read_text())
    if not isinstance(value, dict):
        raise SessionError("Invalid recovery metadata")
    return value


def identity(root: Path, domain: str) -> tuple[dict, dict, dict]:
    deploy_engine.fqdn(domain)
    if root.is_symlink() or root.resolve() != root or not root.is_dir():
        raise SessionError("Recovery path is unsafe")
    info = root.stat()
    if info.st_uid != os.geteuid() or info.st_mode & 0o077:
        raise SessionError("Recovery directory must be owner-private")
    owner, state, plan = (private_json(root / n) for n in ("owner.json", "state.json", "plan.json"))
    if (
        owner.get("project") not in deploy_engine.PROJECTS
        or owner.get("owner") != owner["project"] + "-installer"
        or (owner["project"] == deploy_engine.LEGACY_PROJECT) != (root.name == deploy_engine.LEGACY_PROJECT)
        or not re.fullmatch("[a-f0-9]{32}", str(owner.get("installId", "")))
        or not re.fullmatch("[a-f0-9]{40}", str(owner.get("commit", "")))
        or any(state.get(k) != owner[k] for k in ("owner", "project", "installId", "commit"))
        or state.get("domain") != domain
        or plan.get("domain") != domain
        or plan.get("project") != owner["project"]
        or plan.get("release", {}).get("commit") != owner["commit"]
        or state.get("appBinding") != plan.get("appBinding")
    ):
        raise SessionError("Existing installation ownership, domain or release does not match")
    if state.get("state") not in {"prepared", "installing", "failed", "ready-local"}:
        raise SessionError("Unsupported recovery checkpoint")
    if not re.fullmatch(r"127\.0\.0\.1:390[89][0-9]", str(plan.get("appBinding", ""))):
        raise SessionError("Recovery application port is not an approved loopback binding")
    found = set()
    for p in root.rglob("*"):
        if p.is_symlink() or not (p.is_dir() or p.is_file()):
            raise SessionError("Unsafe file in the installation tree")
        if p.is_file():
            found.add(p.relative_to(root).as_posix())
    if found != apply_engine.EXPECTED_FILES | {"owner.json", "state.json"}:
        raise SessionError("Unknown files in installation; recovery requires review")
    return owner, state, plan


def validate(root: Path, domain: str, statement: dict, manifest: dict) -> tuple[dict, dict]:
    owner, state, plan = identity(root, domain)
    if (
        statement["commit"] != owner["commit"]
        or manifest["commit"] != owner["commit"]
        or manifest["registryImages"] != statement["registryImages"]
    ):
        raise SessionError("Recovery requires the original authenticated release")
    try:
        selected_images(manifest, plan["release"]["imageDigests"])
    except DistributionError as error:
        raise SessionError("Recovery image digests differ from the authenticated release") from error
    recorded_source = plan["release"].get("sourceImageDigests", plan["release"]["imageDigests"])
    if recorded_source != manifest["registryImages"]:
        raise SessionError("Recovery source images differ from the authenticated release")
    # Reuse the complete config/secrets validator without accepting extra state
    # files as prepared input or regenerating any secret.
    with tempfile.TemporaryDirectory(prefix="standalone-recovery-check-") as directory:
        prepared = Path(directory)
        for name in apply_engine.EXPECTED_FILES:
            source = root / name
            if source.is_symlink() or source.resolve() != source or not source.is_file():
                raise SessionError("Unsafe existing recovery configuration")
            info = source.stat()
            if info.st_uid != os.geteuid() or info.st_mode & 0o077 or info.st_size > 1024 * 1024:
                raise SessionError("Recovery configuration permissions changed")
            target = prepared / name
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            shutil.copyfile(source, target)
            target.chmod(0o600)
        apply_engine.check_prepared(prepared, plan)
    expected = deploy_engine.build_compose(plan)
    retained_volumes = set()
    for category, names in (("volume", expected["volumes"]), ("network", expected["networks"])):
        listing = apply_engine.docker([category, "ls", "--format", "{{.Name}}"]).splitlines()
        for name in listing:
            if not name.startswith(plan["project"] + "_"):
                continue
            key = name[len(plan["project"]) + 1 :]
            if key not in names:
                raise SessionError("Unrecognized project resource; recovery refused")
            item = json.loads(apply_engine.docker([category, "inspect", name]))[0]
            labels = item.get("Labels") or {}
            if labels.get("com.docker.compose.project") != plan["project"]:
                raise SessionError("Foreign project resource; recovery refused")
            if category == "volume":
                if labels.get("com.docker.compose.volume") != key:
                    raise SessionError("Volume identity does not match this installation")
                retained_volumes.add(key)
                if state["state"] == "ready-local":
                    try:
                        created = datetime.fromisoformat(item["CreatedAt"].replace("Z", "+00:00")).timestamp()
                    except (KeyError, ValueError, TypeError) as error:
                        raise SessionError("Cannot verify retained volume creation time") from error
                    if not (
                        (root / "owner.json").stat().st_mtime - 1
                        <= created
                        <= (root / "state.json").stat().st_mtime + 1
                    ):
                        raise SessionError("Volume was replaced outside the original installation checkpoint")
    if state["state"] == "ready-local" and retained_volumes != set(expected["volumes"]):
        raise SessionError(
            "An installed data volume is missing; recovery will not create an empty replacement"
        )
    ids = apply_engine.docker(["ps", "-aq", "--filter", "name=^/" + plan["project"] + "-"]).splitlines()
    for cid in ids:
        item = json.loads(apply_engine.docker(["inspect", cid]))[0]
        labels = item["Config"].get("Labels") or {}
        service = labels.get("com.docker.compose.service")
        if (
            labels.get("com.docker.compose.project") != plan["project"]
            or service not in expected["services"]
            or item["Config"]["Image"] != expected["services"][service]["image"]
            or labels.get("com.docker.compose.project.working_dir") != str(root)
        ):
            raise SessionError("Existing container is not owned by this installation")
    return owner, plan


def record_recovered_health(
    root: Path, domain: str, owner: dict, plan: dict, statement: dict, manifest: dict
) -> None:
    actual_owner, state, actual_plan = identity(root, domain)
    if actual_owner != owner or actual_plan != plan:
        raise SessionError("Installation identity changed during recovery")
    if state["state"] == "ready-local":
        return
    # A previous apply may have failed before recording its first successful
    # readiness. Persist that boundary before HTTPS can fail again: subsequent
    # retries must require every original data volume, even if the app stops.
    apply_engine.journal(root, state="ready-local", step="health", install_id=owner["installId"], plan=plan)
    validate(root, domain, statement, manifest)


def resume(statement: dict, manifest: dict, domain: str, *, confirm=input, offline=None) -> dict:
    import https_ingress
    import vpn_host

    root, lock, marker, fixture = apply_engine.lab_paths()
    if (
        os.geteuid() != 0
        or fixture
        or os.environ.get("ISMD5_INSTALLER_TESTING")
        or os.environ.get("ISMD5_INSTALLER_TEST_ROOT")
    ):
        raise SessionError("Recovery requires the real root-owned installation")
    apply_engine.check_lab_marker(marker, False)
    fd = apply_engine.lock_exclusive(lock)
    try:
        owner, plan = validate(root, domain, statement, manifest)
        local = all(ref.startswith(OFFLINE_REGISTRY + "/") for ref in plan["release"]["imageDigests"].values())
        if local and offline is None:
            raise SessionError("Offline recovery requires the original signed bundle and TLS files")
        if offline is not None:
            if not local:
                raise SessionError("Use the online installer to recover an online installation")
            offline.validate_tls(domain)
        if "project" in plan:
            vpn_host.preview()
        if confirm("Bạn xác nhận tiếp tục cài đặt? [y/n]: ").strip().lower() != "y":
            raise SessionError("Recovery cancelled; existing data retained")
        port = int(plan["appBinding"].rsplit(":", 1)[1])
        ingress_owner = https_ingress.STATE / "private/owner.json"
        if ingress_owner.exists():
            private_json(ingress_owner)
            if ingress_owner.stat().st_mtime + 1 < (root / "owner.json").stat().st_mtime:
                raise SessionError("HTTPS state predates this installation; refusing another site takeover")
        if apply_engine.ready(port, owner["commit"]):
            installed = https_ingress.completed(domain, port, owner["commit"], state=https_ingress.STATE)
            if installed:
                record_recovered_health(root, domain, owner, plan, statement, manifest)
                return {
                    "status": "ready-https",
                    "commit": owner["commit"],
                    "url": "https://" + domain,
                    "setupUrl": "https://" + domain + "/setup",
                    "tls": "verified",
                    "alreadyInstalled": True,
                    "pusher": restore_pusher(plan, local),
                    "vpn": restore_vpn(plan),
                    "volumesRetained": True,
                    "ingress": installed,
                }
        # Keep all ordinary OS/Fleet/site visibility gates. Only the verified
        # installation's own existing-resource blocker is expected here.
        script = Path(deploy_engine.__file__).with_name("install.sh")
        local_env = {
            k: v
            for k, v in os.environ.items()
            if k not in {"DOCKER_CONTEXT", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"}
        }
        local_env["DOCKER_HOST"] = "unix:///var/run/docker.sock"
        report = subprocess.run(
            [
                "bash",
                str(script),
                "--dry-run",
                "--mode",
                "docker",
                "--non-interactive",
                "--domain",
                domain,
                "--json",
            ],
            capture_output=True,
            text=True,
            timeout=45,
            env=local_env,
        )
        data = json.loads(report.stdout)
        allowed = {"Existing Application installation or managed resources detected: migration is separate"}
        if (
            report.returncode not in (0, 3)
            or set(data.get("blockers", [])) - allowed
            or data.get("fleetResourcesDetected") is not False
            or data.get("existingInstallation") is not True
            or data.get("domain") != domain
            or data.get("mode") != "docker"
            or data.get("changesApplied") is not False
        ):
            raise SessionError("Recovery host checks blocked; existing data retained")
        if not apply_engine.ready(port, owner["commit"]):
            # Historical plans may name a retired mirror. Only reuse the exact
            # local copies in that case. Never fetch from the old server.
            legacy = any(ref.split("/", 1)[0] in VPS_MIRRORS for ref in plan["release"]["imageDigests"].values())
            pull = ["--pull", "never"] if legacy else []
            if offline is not None:
                from install_session import pull_images

                with offline.registry():
                    pull_images(manifest, OFFLINE_REGISTRY)
                pull = ["--pull", "never"]
            apply_engine.prepare_error_pages(root, plan, resume=True)
            apply_engine.compose(root, ["up", "-d", *pull, "--wait", "--wait-timeout", "240"], timeout=330)
            if not apply_engine.ready(port, owner["commit"]):
                raise SessionError("Application readiness failed; rerun to resume with data retained")
        record_recovered_health(root, domain, owner, plan, statement, manifest)
        print("Tiếp tục cấu hình HTTPS; giữ nguyên dữ liệu và tài khoản...")
        tls_options = {"local_tls": offline.tls} if offline is not None else {}
        if plan.get("staticErrorPages") is True:
            tls_options["static_pages"] = True
        ingress = https_ingress.install(
            domain, port, owner["commit"], state=https_ingress.STATE, recover=True, **tls_options
        )
        return {
            "status": "ready-https",
            "commit": owner["commit"],
            "url": "https://" + domain,
            "setupUrl": "https://" + domain + "/setup",
            "tls": "verified",
            "resumed": True,
            "pusher": restore_pusher(plan, local),
            "vpn": restore_vpn(plan),
            "volumesRetained": True,
            "ingress": ingress,
        }
    finally:
        os.close(fd)


def restore_vpn(plan):
    import vpn_host
    return vpn_host.provision(plan["project"]) if "project" in plan else "disabled"


def restore_pusher(plan, offline):
    if "pusherHost" not in plan:
        return "unmanaged"
    import pusher_host
    return pusher_host.provision(plan["project"], plan["pusherHost"], offline)
