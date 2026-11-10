#!/usr/bin/env python3
"""Preview App/VPS Manager-only OCI rollout while freezing MongoDB and Redis.

This is NOT an executable production deployment script. It generates a
secret-free review candidate from the audited AWS data-plane blueprint.
Any change to MongoDB, Redis, data volumes, mounts, commands, profiles,
security options, env keys or App/Worker fields other than 'image' fails.
"""
from __future__ import annotations

import argparse
import copy
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys

IMAGE = "ghcr.io/ismd5/myapp@sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9"
APP_ONLY = {"app", "vps-manager"}
DATA_SERVICES = {"mongodb", "redis"}
SOURCE_SHA = "6a204aa0a300935c694afb286788cbf0982087e5"


class ScopeError(Exception):
    pass


def module(name: str, filename: str):
    script = Path(__file__).with_name(filename)
    spec = importlib.util.spec_from_file_location(name, script)
    if spec is None or spec.loader is None:
        raise ScopeError("required read-only guard module missing")
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


def read(path: str) -> dict:
    v = json.loads(Path(path).read_text())
    if not isinstance(v, dict):
        raise ScopeError("Compose review content is not a JSON object")
    return v


def make(base: dict) -> dict:
    # Reuse the exact audited blueprint fingerprint and secret-safe shape.
    immutable = module("qit356e3_immutable", "production-immutable-compose-plan.py")
    try:
        immutable.validate_source(base)
    except immutable.GuardError as exc:
        raise ScopeError("source audited blueprint rejected: " + str(exc)) from exc
    candidate = copy.deepcopy(base)
    for name in APP_ONLY:
        candidate["services"][name]["image"] = IMAGE
    check(base, candidate)
    return candidate


def check(base: dict, candidate: dict) -> None:
    if set(candidate) != set(base) or base.get("name") != "quangitpro":
        raise ScopeError("project configuration changed")
    if candidate.get("name") != base["name"] or candidate.get("volumes") != base["volumes"]:
        raise ScopeError("production volume or project identity changed")
    if set(candidate.get("services", {})) != set(base["services"]) or set(base["services"]) != APP_ONLY | DATA_SERVICES:
        raise ScopeError("unexpected service added/removed")
    for svc in sorted(DATA_SERVICES):
        if candidate["services"][svc] != base["services"][svc]:
            raise ScopeError("database/data-plane must remain byte-for-byte unchanged: " + svc)
    for svc in sorted(APP_ONLY):
        original = base["services"][svc]
        proposed = candidate["services"][svc]
        if not isinstance(proposed, dict) or set(proposed) != set(original):
            raise ScopeError("app/worker service field inventory changed: " + svc)
        if proposed.get("image") != IMAGE:
            raise ScopeError("App and VPS Manager must use same tested immutable OCI digest")
        for key in original:
            if key != "image" and proposed[key] != original[key]:
                raise ScopeError("unreviewed App/Worker field changed: " + svc + "." + key)
    if IMAGE == base["services"]["app"].get("image"):
        raise ScopeError("source already on expected app-only OCI digest")


def write_exclusive(path: str, value: dict) -> None:
    dest = Path(path)
    if dest.exists() or dest.is_symlink():
        raise ScopeError("review candidate exists: refusing overwrite")
    dest.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(value, indent=2, sort_keys=True) + "\n"
    if any(word in payload for word in ("-----BEGIN", "Bearer ", "103.173.226.136", "54.251.95.15")):
        raise ScopeError("unexpected credential/host value in candidate")
    fd = os.open(dest, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    with os.fdopen(fd, "w") as out:
        out.write(payload)


def aws_readonly_review(base: dict, candidate: dict) -> None:
    if subprocess.check_output(["hostname"], text=True, timeout=6).strip() != "ip-172-31-31-107":
        raise ScopeError("only the audited AWS host may inspect production state")
    deployed = subprocess.check_output(
        ["git", "-C", "/www/wwwroot/quangit.pro", "rev-parse", "HEAD"],
        text=True, timeout=7
    ).strip()
    if deployed != SOURCE_SHA:
        raise ScopeError("active production SHA changed since candidate review")
    reviewer = module("qit356e3_awsreview", "production-aws-compose-review.py")
    try:
        live, _resolved, containers = reviewer.inspect_live()
        reviewer.check_contract(live, base)
    except reviewer.ContractError as exc:
        raise ScopeError("running AWS data-plane contract rejected") from exc
    # Reject a live container state that may be unexpected after another deploy.
    for name in APP_ONLY | DATA_SERVICES:
        container = containers[name]
        if container.get("State", {}).get("Health", {}).get("Status") != "healthy":
            raise ScopeError("unexpected unhealthy production service: " + name)
    for name in DATA_SERVICES:
        if not containers[name]["Image"].startswith("sha256:"):
            raise ScopeError("data plane has no stable image ID")
    check(base, candidate)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--blueprint", required=True)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--create-review")
    modes.add_argument("--verify-review")
    modes.add_argument("--aws-readonly-review", action="store_true")
    modes.add_argument("--production-admission", action="store_true")
    args = parser.parse_args()
    try:
        base = read(args.blueprint)
        candidate = make(base)
        if args.create_review:
            write_exclusive(args.create_review, candidate)
            print("PASS: App/Worker OCI-only candidate created with protected DB unchanged")
        elif args.verify_review:
            check(base, read(args.verify_review))
            print("PASS: App/Worker-only OCI candidate; data plane preserved; REVIEW ONLY")
        else:
            aws_readonly_review(base, candidate)
            if args.production_admission:
                raise ScopeError("production App-only activation not certified: signed provenance, GitHub SSH identity and rollback preflight pending")
            print("PASS: live AWS four-service runtime and protected database contract match audited App-only preview")
            print("REVIEW_ONLY: no SSH, Docker pull, up/recreate, DB mutation or production admission")
        return 0
    except (ScopeError, OSError, ValueError, TypeError, KeyError, AttributeError, subprocess.SubprocessError) as exc:
        print("BLOCKED: app-only production rollout scope: " + str(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
