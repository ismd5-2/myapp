#!/usr/bin/env python3
"""Review-only host package plan for approved Ubuntu, Debian and AlmaLinux profiles.

No shell execution, privilege escalation, key import, package install or host mutation.
The separate, lab-gated apply_engine.py may use an EXISTING verified Docker engine.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

DOCKER_PACKAGES = ["docker-ce", "docker-ce-cli", "containerd.io",
                   "docker-buildx-plugin", "docker-compose-plugin"]
SUPPORTED = {
    ("ubuntu", "22.04"): ("debian", "apt", "ubuntu", "jammy"),
    ("ubuntu", "24.04"): ("debian", "apt", "ubuntu", "noble"),
    ("ubuntu", "26.04"): ("debian", "apt", "ubuntu", "resolute"),
    ("debian", "12"): ("debian", "apt", "debian", "bookworm"),
    ("debian", "13"): ("debian", "apt", "debian", "trixie")
}


def validated_host(host: dict) -> tuple[str, str, str, str]:
    os_id, version = host.get("os"), host.get("version")
    profile = SUPPORTED.get((os_id, version))
    if profile is None and os_id == "almalinux":
        parts = str(version).split(".")
        if len(parts) in (1, 2) and parts[0] == "9" and all(x.isdigit() for x in parts):
            profile = ("rhel", "dnf", "centos", "el9")
    if (profile is None or host.get("osSupported") is not True or
            (host.get("packageManager"), host.get("dockerRepo"), host.get("codename")) != profile[1:] or
            host.get("arch") != "x86_64"):
        raise ValueError("Unsupported or inconsistent OS profile")
    return profile


def review_steps(family: str, manager: str, repository: str, codename: str) -> tuple[list[dict], str]:
    """Structured instructions only. No command is ever run by this module."""
    if manager == "apt":
        base = "https://download.docker.com/linux/" + repository
        commands = [
            {"argv": ["apt-get", "update"], "purpose": "Refresh existing package metadata"},
            {"argv": ["apt-get", "install", "-y", "ca-certificates", "curl", "gnupg"],
             "purpose": "Install prerequisite trusted tools"},
            {"argv": ["install", "-m", "0755", "-d", "/etc/apt/keyrings"], "purpose": "Dedicated apt key directory"},
            {"argv": ["curl", "--fail", "--silent", "--show-error", "--location", base + "/gpg",
                       "--output", "/etc/apt/keyrings/docker.asc"],
             "purpose": "Download Docker repo signing key; verify GPG fingerprint independently BEFORE trusting"},
            {"argv": ["apt-get", "update"], "purpose": "Refresh after reviewing and adding docker.sources"},
            {"argv": ["apt-get", "install", "-y", *DOCKER_PACKAGES],
             "purpose": "Install Docker packages from verified official repository"}
        ]
        sources = ("Types: deb\nURIs: " + base + "\nSuites: " + codename +
                   "\nComponents: stable\nArchitectures: amd64\nSigned-By: /etc/apt/keyrings/docker.asc\n")
        return commands, sources
    if manager == "dnf":
        commands = [
            {"argv": ["dnf", "install", "-y", "dnf-plugins-core"],
             "purpose": "Install repository tooling"},
            {"argv": ["dnf", "config-manager", "--add-repo",
                       "https://download.docker.com/linux/centos/docker-ce.repo"],
             "purpose": "Review official Docker CentOS-compatible RPM repository and its GPG key"},
            {"argv": ["dnf", "install", "-y", *DOCKER_PACKAGES],
             "purpose": "Install after independently verifying Docker RPM GPG fingerprint"}
        ]
        return commands, ""
    raise ValueError("Unknown package manager")


def build_report(domain: str) -> dict:
    script = Path(__file__).resolve().with_name("install.sh")
    res = subprocess.run(["bash", str(script), "--dry-run", "--mode", "docker", "--domain",
                          domain, "--json", "--non-interactive"], capture_output=True,
                         text=True, timeout=50, check=False)
    if res.returncode not in (0, 3):
        raise ValueError("Host preflight failed to run")
    try:
        p = json.loads(res.stdout)
    except (ValueError, TypeError) as exc:
        raise ValueError("Invalid host inspection response") from exc
    if p.get("changesApplied") is not False or p.get("domain") != domain:
        raise ValueError("Unexpected preflight response")
    host = p.get("host", {})
    base = {"schemaVersion": 1, "phase": "os-dependencies-plan-no-apply",
            "status": p.get("status"), "blockers": p.get("blockers", []),
            "domain": domain, "installationPerformed": False,
            "packageOperationsPerformed": False, "nginxChanged": False,
            "fleetUsed": False, "productionCertified": False}
    if res.returncode or p.get("status") != "pass" or p.get("blockers"):
        return {**base, "status": "blocked"}
    family, manager, repo, codename = validated_host(host)
    docker = host.get("docker", "unknown")
    compose = host.get("compose", "not-installed")
    commands = []
    repository_content = ""
    if docker == "installed" and compose == "installed":
        action = "reuse-existing"
    elif docker == "installed":
        action = "manual-compose-plugin-review"
    elif docker == "not-installed":
        action = "install-after-approval"
        commands, repository_content = review_steps(family, manager, repo, codename)
    else:
        raise ValueError("Docker presence unknown")
    if host.get("aaPanel"):
        ingress = "reuse-existing-aapanel-nginx"
    elif host.get("nginx") != "none":
        ingress = "reuse-existing-system-nginx"
    else:
        ingress = "review-new-nginx-install"
    return {
        **base,
        # Preserve the independently validated host profile for Phase 7's
        # os_provision.profile_plan -> validated_host contract. The old
        # shortened host object discarded these values and broke real dry-runs.
        "host": {"os": host["os"], "version": host["version"], "arch": host["arch"],
                 "osFamily": family, "selinux": host["selinux"],
                 "osSupported": host["osSupported"], "packageManager": manager,
                 "dockerRepo": repo, "codename": codename},
        "docker": {"action": action, "packageManager": manager, "repository": repo,
                   "codename": codename, "commandsForReview": commands,
                   "aptSourceContentForReview": repository_content,
                   "gpgKeyMustBeVerified": action == "install-after-approval"},
        "nginx": {"action": ingress, "writesExistingSites": False},
        "notes": ["These commands are a manual REVIEW PLAN; none are executed.",
                  "Reject existing package conflicts; never remove/reinstall an existing Docker engine automatically.",
                  "Do not disable SELinux or modify firewalld/ufw without an explicit separate ingress plan.",
                  "No repo GPG key may be trusted before independent fingerprint verification.",
                  "Never run on VPS Fleet/Load Balance managed hosts."]
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Ubuntu/Debian/AlmaLinux standalone dependencies (review-only)")
    parser.add_argument("--domain", required=True)
    parser.add_argument("--dry-run", action="store_true", required=True)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        # Domain character policy is enforced by the canonical Bash preflight.
        report = build_report(args.domain)
        if args.json:
            print(json.dumps(report, sort_keys=True))
        else:
            print(json.dumps(report, indent=2, sort_keys=True))
        return 0 if report["status"] == "pass" else 3
    except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
        print("ERROR: " + str(exc), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())