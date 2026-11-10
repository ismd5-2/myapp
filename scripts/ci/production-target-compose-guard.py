#!/usr/bin/env python3
"""Fail-closed, read-only check before any source production deployment.

Live mode derives the *actual* Compose file from healthy Docker containers.
A mismatch between the repository's default Compose contract and the live
one blocks a deployment. Neither this script nor its fixture mode changes
Docker, data, configuration, DNS, Git, or credentials.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

REQUIRED = ("app", "vps-manager", "mongodb", "redis")
EXPECTED_PROJECT = "quangitpro"
MIN_MONGO_NOFILE = 65536
COMPARE_TOP_LEVEL = ("services", "volumes", "networks", "configs", "secrets")


class UnsafeTarget(Exception):
    pass


def command(*args: str, cwd: str | None = None) -> str:
    try:
        return subprocess.check_output(
            args, cwd=cwd, text=True, stderr=subprocess.DEVNULL,
            timeout=25,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise UnsafeTarget("required read-only inspection failed: " + args[0]) from exc


def parse_json(source: str) -> dict:
    try:
        result = json.loads(source)
    except (ValueError, TypeError) as exc:
        raise UnsafeTarget("invalid Compose JSON") from exc
    if not isinstance(result, dict):
        raise UnsafeTarget("Compose JSON must be an object")
    return result


def nofile_limit(compose: dict) -> None:
    mongo = compose["services"]["mongodb"]
    value = (mongo.get("ulimits") or {}).get("nofile")
    if not isinstance(value, dict):
        raise UnsafeTarget("MongoDB nofile safety limit is missing")
    try:
        soft, hard = int(value["soft"]), int(value["hard"])
    except (ValueError, KeyError, TypeError) as exc:
        raise UnsafeTarget("MongoDB nofile safety limit is invalid") from exc
    if soft < MIN_MONGO_NOFILE or hard < MIN_MONGO_NOFILE or soft > hard:
        raise UnsafeTarget("MongoDB nofile safety limit below 65536")


def compare(candidate: dict, runtime: dict) -> None:
    if candidate.get("name") != EXPECTED_PROJECT or runtime.get("name") != EXPECTED_PROJECT:
        raise UnsafeTarget("unexpected Compose project identity")
    for side, document in (("candidate", candidate), ("runtime", runtime)):
        services = document.get("services")
        if not isinstance(services, dict) or any(name not in services for name in REQUIRED):
            raise UnsafeTarget(side + " is missing a required production service")
        nofile_limit(document)
    for key in COMPARE_TOP_LEVEL:
        left, right = candidate.get(key) or {}, runtime.get(key) or {}
        if key == "services" and isinstance(left, dict) and isinstance(right, dict):
            if set(left) != set(right):
                raise UnsafeTarget("production service inventory drift")
            for name in sorted(left):
                if left[name] != right[name]:
                    fields = sorted(set(left[name]) | set(right[name]))
                    changed = [field for field in fields if left[name].get(field) != right[name].get(field)]
                    # Only field *names* are output. Env values and secrets never leave memory.
                    raise UnsafeTarget("service " + name + " drift in fields: " + ",".join(changed))
        elif left != right:
            raise UnsafeTarget("top-level Compose " + key + " drift")
    for name in ("mongodb", "redis"):
        service = candidate["services"][name]
        if service.get("build") or not isinstance(service.get("image"), str):
            raise UnsafeTarget(name + " must use the current explicit immutable/runtime image")


def inspect(name: str) -> dict:
    j = json.loads(command("docker", "inspect", name))
    if not isinstance(j, list) or len(j) != 1:
        raise UnsafeTarget("unrecognized Docker inspect response for " + name)
    return j[0]


def docker_json(*args: str, cwd: str | None = None) -> dict:
    return parse_json(command("docker", *args, cwd=cwd))


def inspect_running_project() -> tuple[str, dict[str, dict]]:
    result = {}
    compose_files = set()
    for service in REQUIRED:
        container = "quangitpro-" + service + "-1"
        state = inspect(container)
        if (state.get("State") or {}).get("Health", {}).get("Status") != "healthy":
            raise UnsafeTarget("live container not healthy: " + service)
        labels = (state.get("Config") or {}).get("Labels") or {}
        if labels.get("com.docker.compose.project") != EXPECTED_PROJECT:
            raise UnsafeTarget("Docker project label differs for " + service)
        if labels.get("com.docker.compose.service") != service:
            raise UnsafeTarget("Docker service label differs for " + service)
        path = labels.get("com.docker.compose.project.config_files", "")
        if not path or "," in path or not os.path.isabs(path):
            raise UnsafeTarget("Docker live Compose path not uniquely identified")
        compose_files.add(os.path.realpath(path))
        result[service] = state
    if len(compose_files) != 1:
        raise UnsafeTarget("live services reference different Compose files")
    path = next(iter(compose_files))
    if not Path(path).is_file():
        raise UnsafeTarget("live Compose file no longer exists")
    return path, result


def verify_actual(runtime: dict, containers: dict[str, dict]) -> None:
    nofile = (containers["mongodb"].get("HostConfig") or {}).get("Ulimits") or []
    live = next((item for item in nofile if item.get("Name") == "nofile"), None)
    if not live or int(live.get("Soft", 0)) < MIN_MONGO_NOFILE or int(live.get("Hard", 0)) < MIN_MONGO_NOFILE:
        raise UnsafeTarget("actual MongoDB container nofile safety limit missing")
    volume_definitions = runtime.get("volumes") or {}
    for name in REQUIRED:
        container = containers[name]
        config = container.get("Config") or {}
        image_ref = runtime["services"][name].get("image")
        if not image_ref or config.get("Image") != image_ref:
            raise UnsafeTarget("running image reference differs for " + name)
        images = json.loads(command("docker", "image", "inspect", image_ref))
        if not isinstance(images, list) or len(images) != 1 or images[0].get("Id") != container.get("Image"):
            raise UnsafeTarget("running image digest differs for " + name)
        expected = runtime["services"][name].get("volumes") or []
        actual = container.get("Mounts") or []
        if len(expected) != len(actual):
            raise UnsafeTarget("running volume count differs for " + name)
        by_target = {str(item.get("Destination")): item for item in actual}
        if len(by_target) != len(actual):
            raise UnsafeTarget("running mount destinations are not unique")
        for mount in expected:
            if not isinstance(mount, dict):
                raise UnsafeTarget("unrecognized resolved Compose mount for " + name)
            target = mount.get("target")
            active = by_target.get(target)
            if not active or active.get("Type") != mount.get("type"):
                raise UnsafeTarget("running mount type or destination differs for " + name)
            if active.get("RW") == bool(mount.get("read_only", False)):
                raise UnsafeTarget("running mount access mode differs for " + name)
            if mount.get("type") == "bind":
                if os.path.realpath(str(active.get("Source", ""))) != os.path.realpath(str(mount.get("source", ""))):
                    raise UnsafeTarget("running bind source differs for " + name)
            elif mount.get("type") == "volume":
                logical = mount.get("source")
                if logical not in volume_definitions:
                    raise UnsafeTarget("undeclared persistent volume for " + name)
                vol_name = volume_definitions[logical].get("name", EXPECTED_PROJECT + "_" + logical)
                if active.get("Name") != vol_name:
                    raise UnsafeTarget("running named volume differs for " + name)
            else:
                raise UnsafeTarget("unsupported production volume type for " + name)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app-dir", help="Live production checkout; inspect only")
    parser.add_argument("--fixture-candidate", help="Offline test Compose JSON, no Docker")
    parser.add_argument("--fixture-runtime", help="Offline test Compose JSON, no Docker")
    args = parser.parse_args()
    try:
        if args.fixture_candidate or args.fixture_runtime:
            if not args.fixture_candidate or not args.fixture_runtime or args.app_dir:
                raise UnsafeTarget("fixture inputs must be provided together")
            a = parse_json(Path(args.fixture_candidate).read_text())
            b = parse_json(Path(args.fixture_runtime).read_text())
            compare(a, b)
            print("PASS: fixture production Compose safety contract")
        else:
            if not args.app_dir:
                raise UnsafeTarget("--app-dir is required")
            path = Path(args.app_dir)
            if not path.is_absolute() or not (path / ".git").exists():
                raise UnsafeTarget("invalid absolute production checkout")
            live_path, containers = inspect_running_project()
            candidate = docker_json("compose", "--profile", "cutover", "--profile", "worker", "config", "--format", "json", cwd=str(path))
            runtime = docker_json("compose", "-f", live_path, "--profile", "cutover", "--profile", "worker", "config", "--format", "json")
            compare(candidate, runtime)
            verify_actual(runtime, containers)
            print("PASS: live target Compose, container images, mounts and MongoDB limits match")
        return 0
    except (UnsafeTarget, OSError, ValueError, KeyError, TypeError) as exc:
        print("BLOCKED: production Compose target preflight: " + str(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
