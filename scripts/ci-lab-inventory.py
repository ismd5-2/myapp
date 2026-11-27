#!/usr/bin/env python3
"""Read-only CI lab inventory; no source contents, credentials, logs or exports."""
import argparse
import json
import os
from pathlib import Path
import pwd
import subprocess

ROOTS = ("/srv", "/opt", "/home/quangit-runner")
KNOWN = {
    "/opt/quangit-ci": ("B", "rebuild pinned toolchains"),
    "/srv/quangit-ci": ("UNCLASSIFIED", "review fixture/evidence/patch owners before backup"),
    "/var/lib/quangit-ci-admission": ("B/D/E", "rebuild base; discard transient state; exclude credentials"),
    "/home/quangit-runner/browsers": ("B/D", "rebuild pinned browser; optional cache"),
}
SKIP = {".git", "node_modules", ".cache", ".gradle", ".npm", ".local", "browsers", "_work"}

def command(args, timeout=10):
    try:
        p = subprocess.run(args, capture_output=True, timeout=timeout, check=False,
                           env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C",
                                "GIT_OPTIONAL_LOCKS": "0", "GIT_TERMINAL_PROMPT": "0"})
        return p.stdout if p.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired):
        return None

def worktrees(roots):
    seen = set()
    for root in roots:
        if not Path(root).is_dir():
            continue
        for base, dirs, files in os.walk(root, followlinks=False):
            depth = len(Path(base).relative_to(root).parts)
            if ".git" in dirs or ".git" in files:
                if base not in seen:
                    seen.add(base)
                    yield Path(base)
                dirs[:] = []
                continue
            dirs[:] = [name for name in dirs if name not in SKIP and depth < 3
                       and not (Path(base) / name).is_symlink()]

def inspect_worktree(path):
    owner = path.stat().st_uid
    try:
        account = pwd.getpwuid(owner).pw_name
    except KeyError:
        return {"path": str(path), "state": "unknown-owner", "classification": "UNCLASSIFIED"}
    prefix = []
    if owner != os.geteuid():
        if os.geteuid() != 0:
            return {"path": str(path), "state": "permission-blocked", "classification": "UNCLASSIFIED"}
        prefix = ["runuser", "-u", account, "--"]
    base = prefix + ["git", "-c", "core.fsmonitor=false", "-C", str(path)]
    sha = command(base + ["rev-parse", "--verify", "HEAD"])
    status = command(base + ["status", "--porcelain=v1", "-z", "--untracked-files=normal", "--ignore-submodules=all"])
    # Local remote-tracking refs are only cached evidence: do not contact remotes
    # or infer that a clean local commit exists on GitHub.
    remote_refs = command(base + ["for-each-ref", "--contains", sha.decode("ascii").strip(),
                                  "--format=%(refname)", "refs/remotes/"]) if sha else None
    entries = status.split(b"\0") if status is not None else []
    return {"path": str(path), "owner": account,
            "head": sha.decode("ascii", errors="replace").strip() if sha else None,
            "state": "unknown" if status is None else ("dirty" if status else "clean"),
            "untracked_present": None if status is None else any(x.startswith(b"?? ") for x in entries),
            "untracked_entry_count": None if status is None else sum(x.startswith(b"?? ") for x in entries),
            "cached_remote_contains_head": None if remote_refs is None else bool(remote_refs.strip()),
            "classification": "UNCLASSIFIED",
            "restore_action": "verify commit on canonical remote; owner review local changes; never bulk upload"}

def inventory(detail=False):
    repos = [inspect_worktree(path) for path in worktrees(ROOTS)]
    services = command(["systemctl", "list-unit-files", "--no-pager", "--no-legend"])
    units = [] if services is None else [
        line.split()[0].decode(errors="replace") for line in services.splitlines()
        if line.split() and line.split()[0].endswith((b".service", b".timer"))
        and any(word in line.split()[0] for word in (b"quangit", b"actions.runner", b"docker", b"desktop-commander"))
    ]
    containers = command(["docker", "ps", "-a", "--format", "{{.Status}}"])
    volumes = command(["docker", "volume", "ls", "-q"])
    result = {
        "status": "inventory-only-not-recovery-proof",
        "scope": list(ROOTS), "max_depth": 3,
        "worktrees": len(repos),
        "dirty": sum(r["state"] == "dirty" for r in repos),
        "unknown_state": sum(r["state"] not in ("dirty", "clean") for r in repos),
        "no_verified_local_head": sum(not r.get("head") for r in repos),
        "untracked_present": sum(r.get("untracked_present") is True for r in repos),
        "cached_remote_contains_head": sum(r.get("cached_remote_contains_head") is True for r in repos),
        "cached_remote_does_not_contain_head": sum(r.get("cached_remote_contains_head") is False for r in repos),
        "cached_remote_unknown": sum(r.get("cached_remote_contains_head") is None for r in repos),
        "remote_verified": False,
        "service_count": None if services is None else len(units),
        "docker_containers": None if containers is None else len(containers.splitlines()),
        "docker_volumes": None if volumes is None else len(volumes.splitlines()),
        "known_assets": [{"path": path, "present": Path(path).exists(), "classification": category,
                          "restore_action": action} for path, (category, action) in KNOWN.items()],
        "owner_review_required": True,
    }
    if detail:
        result["worktree_details"] = repos
        result["service_names"] = units
    return result

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--local-detail", action="store_true",
                        help="local operator only; includes paths, account and service names")
    args = parser.parse_args()
    print(json.dumps(inventory(args.local_detail), indent=2))
