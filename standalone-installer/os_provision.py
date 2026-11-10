#!/usr/bin/env python3
"""Lab-gated Docker first-install for Ubuntu, Debian, AlmaLinux. Never alters Fleet/aaPanel.

Dry-run is always read-only. Real apply requires independent key hash, explicit
package version, exact plan digest, root-owned lab marker and a disposable host.
No automatic uninstall, prune or migration; failed installs retain an audit journal.
"""
from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys

from apply_engine import ApplyError, check_lab_marker, lab_paths
from os_dependencies import build_report, validated_host

DEB_FPR = "9DC858229FC7DD38854AE2D88D81803C0EBFCD88"
RPM_FPR = "060A61C51B558A7F742B77AAC52FEB6B621E9F35"
HEX64 = re.compile(r"[a-f0-9]{64}\Z")
VERSION = re.compile(r"[0-9]{1,2}:[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}-[A-Za-z0-9.+_~:-]{1,100}\Z")
CONFLICT_PKGS = ("docker.io", "docker-compose", "docker-doc", "podman-docker",
                 "containerd", "runc", "moby-engine", "docker", "docker-engine")
RECEIPT = "/var/lib/quangit-standalone-provision"
LOCK_NAME = "/run/lock/quangit-standalone-provision.lock"
GUARD_PATHS = (
    "/var/lib/docker", "/var/lib/containerd", "/etc/docker", "/etc/containerd",
    "/var/lib/quangit-fleet",
    "/etc/apt/sources.list.d/docker.sources", "/etc/apt/keyrings/docker.asc",
    "/etc/apt/sources.list.d/quangit-docker.sources", "/etc/apt/keyrings/quangit-docker.asc",
    "/etc/yum.repos.d/docker-ce.repo", "/etc/yum.repos.d/quangit-docker.repo",
    "/etc/pki/rpm-gpg/QUANGIT-DOCKER-KEY", RECEIPT,
)


class ProvisionError(Exception):
    pass


def at(root: Path | None, filename: str) -> Path:
    return root / filename.lstrip("/") if root is not None else Path(filename)


def profile_plan(
    report: dict, engine_version: str | None, key_sha: str | None, cli_version: str | None = None
) -> dict:
    if report.get("status") != "pass":
        return {"status": "blocked", "blockers": report.get("blockers", []), "changesApplied": False}
    host = report["host"]
    family, manager, repo, codename = validated_host(host)
    if engine_version and not VERSION.fullmatch(engine_version):
        raise ProvisionError("Docker version must be an exact epoch:version-release package pin")
    if cli_version and not VERSION.fullmatch(cli_version):
        raise ProvisionError("Docker CLI version must be an exact epoch:version-release package pin")
    if manager == "apt" and cli_version is None:
        cli_version = engine_version
    if engine_version and cli_version and engine_version.split(":", 1)[1] != cli_version.split(":", 1)[1]:
        raise ProvisionError("Docker CE and CLI must use the same version-release")
    if key_sha and not HEX64.fullmatch(key_sha):
        raise ProvisionError("Trusted Docker key requires an independent 64-hex SHA-256 pin")
    action = report["docker"]["action"]
    if action not in ("install-after-approval", "reuse-existing", "manual-compose-plugin-review"):
        raise ProvisionError("Unrecognized Docker provisioning action")
    plan = {
        "schemaVersion": 1,
        "phase": "os-provision-lab",
        "status": "pass",
        "domain": report["domain"],
        "os": host["os"],
        "version": host["version"],
        "arch": host["arch"],
        "selinux": host["selinux"],
        "osFamily": family,
        "manager": manager,
        "dockerRepo": repo,
        "codename": codename,
        "action": action,
        "dockerCEVersion": engine_version,
        "dockerCLIVersion": cli_version,
        "keySha256": key_sha,
        "expectedDockerKeyFingerprint": DEB_FPR if manager == "apt" else RPM_FPR,
        "steps": (
            ["Reuse installed Docker Engine/Compose; no packages changed"]
            if action == "reuse-existing"
            else (
                ["Existing Docker requires manual Compose inspection; do not reinstall"]
                if action == "manual-compose-plugin-review"
                else [
                    "Check for existing Docker data and conflicting packages",
                    "Validate an independently pinned Docker GPG key before repository trust",
                    "Create only owned repository/key paths without replacing existing files",
                    "Install exact Docker CE/CLI release using signed official packages",
                    "Start Docker and inspect Engine/Compose; preserve all existing data",
                ]
            )
        ),
        "packageOperationsPerformed": False,
        "changesApplied": False,
        "productionCertified": False,
    }
    raw = json.dumps(plan, sort_keys=True, separators=(",", ":")).encode()
    plan["approvalDigest"] = hashlib.sha256(raw).hexdigest()
    return plan


def repo_files(manager: str, repo: str, codename: str) -> tuple[str, str, str]:
    if manager == "apt":
        key = "/etc/apt/keyrings/quangit-docker.asc"
        config = "/etc/apt/sources.list.d/quangit-docker.sources"
        content = ("Types: deb\nURIs: https://download.docker.com/linux/" + repo
                   + "\nSuites: " + codename + "\nComponents: stable\nArchitectures: amd64\n"
                   + "Signed-By: " + key + "\n")
    elif manager == "dnf":
        key = "/etc/pki/rpm-gpg/QUANGIT-DOCKER-KEY"
        config = "/etc/yum.repos.d/quangit-docker.repo"
        content = ("[quangit-docker-ce-stable]\nname=Docker CE Stable - x86_64\n"
                   "baseurl=https://download.docker.com/linux/centos/9/$basearch/stable\n"
                   "enabled=1\ngpgcheck=1\ngpgkey=file://" + key + "\n")
    else:
        raise ProvisionError("Unknown package manager")
    return key, config, content


def verify_trusted_key(path: Path, digest: str, manager: str, fixture: bool) -> bytes:
    if not path.is_absolute() or path.resolve() != path or path.is_symlink():
        raise ProvisionError("Trusted key path must be absolute and symlink-free")
    meta = path.lstat()
    if not stat.S_ISREG(meta.st_mode) or (meta.st_mode & 0o077):
        raise ProvisionError("Trusted signing-key file must be a private regular file")
    if not fixture and meta.st_uid != 0:
        raise ProvisionError("Trusted key must be owned by root")
    data = path.read_bytes()
    if not (400 <= len(data) <= 65536) or hashlib.sha256(data).hexdigest() != digest:
        raise ProvisionError("Trusted key size or independently supplied SHA-256 mismatch")
    if fixture:
        return data  # Never import keys in fixture; use parser unit tests.
    gpg = shutil.which("gpg")
    if not gpg:
        raise ProvisionError("GnuPG must already be installed to verify Docker signing key")
    result = subprocess.run([gpg, "--batch", "--no-default-keyring", "--with-colons",
                             "--show-keys", str(path)], capture_output=True, text=True, timeout=20)
    if result.returncode:
        raise ProvisionError("GPG could not read the signed repository public key")
    primary = primary_fingerprint(result.stdout)
    expected = DEB_FPR if manager == "apt" else RPM_FPR
    if primary != expected:
        raise ProvisionError("Docker primary GPG fingerprint differs from verified official key")
    return data


def primary_fingerprint(text: str) -> str:
    primary = None
    after_pub = False
    for row in text.splitlines():
        parts = row.split(":")
        if parts[0] == "pub":
            if primary is not None or after_pub:
                raise ProvisionError("GPG data has multiple primary keys")
            after_pub = True
        elif parts[0] == "fpr" and after_pub and len(parts) > 9:
            primary = parts[9].upper()
            after_pub = False
    if not primary or after_pub:
        raise ProvisionError("Primary GPG fingerprint missing")
    return primary


def reject_existing_state(root: Path | None) -> None:
    for filename in GUARD_PATHS:
        p = at(root, filename)
        if p.exists() or p.is_symlink():
            raise ProvisionError("Existing data/repo must not be adopted: " + filename)
    for dirname in ("/etc/apt/sources.list.d", "/etc/yum.repos.d"):
        folder = at(root, dirname)
        if not folder.exists():
            continue
        if not folder.is_dir() or folder.is_symlink():
            raise ProvisionError("Untrusted package source directory")
        for file in folder.iterdir():
            if file.is_symlink():
                raise ProvisionError("Unexpected package repository symlink")
            if file.is_file() and file.suffix in (".list", ".sources", ".repo"):
                if "download.docker.com" in file.read_text(errors="replace"):
                    raise ProvisionError("Existing Docker package repository detected")


def installed_package_conflict(manager: str, fixture: bool) -> None:
    if fixture:
        return
    for pkg in CONFLICT_PKGS:
        if manager == "apt":
            args = ["/usr/bin/dpkg-query", "-W", "-f=${Status}", pkg]
        else:
            args = ["/usr/bin/rpm", "-q", pkg]
        try:
            r = subprocess.run(args, capture_output=True, text=True, timeout=15)
        except (FileNotFoundError, subprocess.TimeoutExpired) as exc:
            raise ProvisionError("Cannot audit installed packages") from exc
        if manager == "apt" and r.returncode == 0 and "install ok installed" in r.stdout:
            raise ProvisionError("Conflicting package found: " + pkg)
        if manager == "dnf" and r.returncode == 0:
            raise ProvisionError("Conflicting RPM package found: " + pkg)
        if r.returncode not in (0, 1):
            raise ProvisionError("Installed package inventory failed")


def exclusive_write(path: Path, data: bytes, mode: int) -> None:
    if path.exists() or path.is_symlink() or not path.parent.is_dir() or path.parent.is_symlink():
        raise ProvisionError("Package key/repo path is occupied or unsafe")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), mode)
    try:
        os.fchmod(fd, mode)
        with os.fdopen(fd, "wb", closefd=False) as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
    finally:
        os.close(fd)


def record(root: Path | None, plan: dict, state: str, count: int) -> None:
    base = at(root, RECEIPT)
    data = {"schemaVersion": 1, "owner": "quangit-standalone-os-provisioner",
            "planDigest": plan["approvalDigest"], "state": state,
            "os": plan["os"], "version": plan["version"],
            "commandsAttempted": count, "automatedPackageRollback": False}
    temp = base / "state.tmp"
    with temp.open("x", encoding="utf-8") as f:
        json.dump(data, f, sort_keys=True)
        f.write("\n")
        f.flush()
        os.fsync(f.fileno())
    temp.chmod(0o600)
    temp.replace(base / "state.json")


def commands_for(plan: dict) -> list[list[str]]:
    v = plan["dockerCEVersion"]
    if not v or not VERSION.fullmatch(v):
        raise ProvisionError("Exact Docker Engine/CLI package version is mandatory")
    cli = plan.get("dockerCLIVersion")
    if not cli or not VERSION.fullmatch(cli) or v.split(":", 1)[1] != cli.split(":", 1)[1]:
        raise ProvisionError("Exact matching Docker CLI package version is mandatory")
    if plan["manager"] == "apt":
        return [
            ["/usr/bin/apt-get", "update"],
            [
                "/usr/bin/apt-get",
                "install",
                "-y",
                "--no-remove",
                "--no-install-recommends",
                "docker-ce=" + v,
                "docker-ce-cli=" + cli,
                "containerd.io",
                "docker-buildx-plugin",
                "docker-compose-plugin",
            ],
        ]
    return [
        ["/usr/bin/rpm", "--import", "/etc/pki/rpm-gpg/QUANGIT-DOCKER-KEY"],
        [
            "/usr/bin/dnf",
            "install",
            "-y",
            "--setopt=install_weak_deps=False",
            "docker-ce-" + v,
            "docker-ce-cli-" + cli,
            "containerd.io",
            "docker-buildx-plugin",
            "docker-compose-plugin",
        ],
    ]


def run_command(args: list[str], fixture: bool, executed: list[list[str]]) -> None:
    if not args or not args[0].startswith("/usr/bin/"):
        raise ProvisionError("Only explicit trusted executable paths are allowed")
    executed.append(args)
    if fixture:
        return
    try:
        r = subprocess.run(args, capture_output=True, timeout=1200, shell=False)
    except (FileNotFoundError, subprocess.TimeoutExpired) as exc:
        raise ProvisionError("Host package operation unavailable/timed out") from exc
    if r.returncode:
        raise ProvisionError("Host package command failed: " + Path(args[0]).name)


def apply(args: argparse.Namespace, plan: dict) -> dict:
    if plan["action"] != "install-after-approval":
        raise ProvisionError("Existing Docker/Compose may not be replaced or silently modified")
    if not args.experimental_lab or not args.engine_version or not args.key_sha256 or not args.trusted_key:
        raise ProvisionError("Lab-only marker, exact package version and independent key pin required")
    if args.approve_plan != plan["approvalDigest"]:
        raise ProvisionError("Approved plan digest does not match fresh preflight")
    if args.confirm != "INSTALL-DOCKER-LAB:" + plan["os"] + ":" + plan["version"] + ":" + plan["domain"]:
        raise ProvisionError("Exact lab confirmation phrase required")
    _, _, marker, fixture = lab_paths()
    root = Path(os.environ["QUANGIT_INSTALLER_TEST_ROOT"]) if fixture else None
    check_lab_marker(marker, fixture)
    if not fixture and os.geteuid() != 0:
        raise ProvisionError("Root is required to provision packages")
    lockfile = at(root, "/run/lock/quangit-standalone-provision.lock")
    if not lockfile.parent.is_dir() or lockfile.is_symlink():
        raise ProvisionError("Trusted lock directory missing")
    fd = os.open(lockfile, os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0), 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        package_commands = commands_for(plan)
        reject_existing_state(root)
        installed_package_conflict(plan["manager"], fixture)
        key = verify_trusted_key(args.trusted_key, args.key_sha256, plan["manager"], fixture)
        fresh = profile_plan(
            build_report(plan["domain"]),
            args.engine_version,
            args.key_sha256,
            getattr(args, "cli_version", None),
        )
        if fresh.get("approvalDigest") != plan["approvalDigest"]:
            raise ProvisionError("Host profile changed after approval")
        reject_existing_state(root)
        keyfile, repofile, repodata = repo_files(plan["manager"], plan["dockerRepo"], plan["codename"])
        keydir = at(root, keyfile).parent
        if not keydir.exists():
            if not keydir.parent.is_dir() or keydir.parent.is_symlink():
                raise ProvisionError("Untrusted key parent")
            keydir.mkdir(mode=0o755)
        audit = at(root, RECEIPT)
        audit.mkdir(mode=0o700)
        commands: list[list[str]] = []
        record(root, plan, "started", 0)
        try:
            exclusive_write(at(root, keyfile), key, 0o644)
            exclusive_write(at(root, repofile), repodata.encode(), 0o644)
            record(root, plan, "repository-ready", 0)
            for command in package_commands:
                run_command(command, fixture, commands)
            for command in (["/usr/bin/systemctl", "start", "docker"],
                            ["/usr/bin/docker", "info", "--format", "{{.ServerVersion}}"],
                            ["/usr/bin/docker", "compose", "version"]):
                run_command(command, fixture, commands)
            record(root, plan, "docker-ready" if not fixture else "fixture-simulated", len(commands))
            return {"status": "fixture-simulated" if fixture else "docker-ready",
                    "packageOperationsPerformed": not fixture, "commandsPlanned": len(commands),
                    "productionCertified": False, "fleetUsed": False}
        except (ProvisionError, OSError):
            record(root, plan, "manual-recovery-required", len(commands))
            raise
    finally:
        os.close(fd)


def main() -> int:
    parser = argparse.ArgumentParser(description="Application guarded first-install Docker OS provisioner")
    parser.add_argument("--domain", required=True)
    g = parser.add_mutually_exclusive_group(required=True)
    g.add_argument("--dry-run", action="store_true")
    g.add_argument("--apply", action="store_true")
    parser.add_argument("--engine-version")
    parser.add_argument("--cli-version", help="Exact CLI epoch:version-release; required for DNF")
    parser.add_argument("--key-sha256")
    parser.add_argument("--trusted-key", type=Path)
    parser.add_argument("--approve-plan", default="")
    parser.add_argument("--confirm", default="")
    parser.add_argument("--experimental-lab", action="store_true")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        result = profile_plan(
            build_report(args.domain), args.engine_version, args.key_sha256, args.cli_version
        )
        if result.get("status") == "blocked":
            code = 3
        elif args.apply:
            result = apply(args, result)
            code = 0
        else:
            code = 0
        print(json.dumps(result, sort_keys=True, indent=None if args.json else 2))
        return code
    except (ProvisionError, ApplyError, ValueError, OSError, subprocess.TimeoutExpired, BlockingIOError) as exc:
        print("ERROR: " + str(exc), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
