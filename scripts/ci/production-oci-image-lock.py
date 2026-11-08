#!/usr/bin/env python3
"""Verify portable OCI image manifest locks (never deploys or changes Docker).

A Docker image *config ID* is not its registry OCI manifest digest. This
checker requires separate values and refuses self-referential pseudo-pins.
For live use, verify the OCI manifest digest at the registry and the locally
running image config IDs. No credentials or environment variables are logged.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

SERVICES = ("app", "vps-manager", "mongodb", "redis")
DIGEST = re.compile(r"^sha256:[0-9a-f]{64}$")
REGISTRY_REF = re.compile(r"^(?P<repo>[a-z0-9][a-z0-9._:/-]+)@(?P<digest>sha256:[0-9a-f]{64})$")
SHA = re.compile(r"^[a-f0-9]{40}$")
CONTAINERS = {name: f"quangitpro-{name}-1" for name in SERVICES}


class ImageSafetyError(Exception):
    pass


def parse_json(text: str) -> dict:
    value = json.loads(text)
    if not isinstance(value, dict):
        raise ImageSafetyError("expected a JSON object")
    return value


def run(*args: str) -> bytes:
    try:
        return subprocess.check_output(args, stderr=subprocess.DEVNULL, timeout=35)
    except (OSError, subprocess.SubprocessError) as exc:
        raise ImageSafetyError("required read-only OCI/Docker inspection failed: " + args[0]) from exc


def check_lock(data: dict) -> None:
    if set(data) != {"schema_version", "release_sha", "images"}:
        raise ImageSafetyError("unexpected image-lock fields")
    if data["schema_version"] != 1 or not isinstance(data["release_sha"], str) or not SHA.fullmatch(data["release_sha"]):
        raise ImageSafetyError("invalid lock schema/release SHA")
    images = data.get("images")
    if not isinstance(images, dict) or set(images) != set(SERVICES):
        raise ImageSafetyError("missing or unexpected required image entries")
    for name in SERVICES:
        x = images[name]
        if not isinstance(x, dict) or set(x) != {"oci_ref", "config_digest", "platform", "runtime_version"}:
            raise ImageSafetyError("invalid image-lock entry structure: " + name)
        ref, image_id = x["oci_ref"], x["config_digest"]
        if not isinstance(ref, str) or not isinstance(image_id, str):
            raise ImageSafetyError("invalid image digest type")
        match = REGISTRY_REF.fullmatch(ref)
        if match is None or DIGEST.fullmatch(image_id) is None:
            raise ImageSafetyError("lock requires complete OCI reference AND config digest")
        if match["digest"] == image_id:
            raise ImageSafetyError("OCI manifest digest duplicates image config ID: independent registry verification required")
        if x["platform"] not in ("linux/amd64", "linux/arm64"):
            raise ImageSafetyError("unsupported platform: " + name)
        v = x["runtime_version"]
        if name == "mongodb":
            if not isinstance(v, str) or not re.fullmatch(r"(7\.0|8\.0)\.\d+", v):
                raise ImageSafetyError("MongoDB version must explicitly name 7.0.x or 8.0.x")
        elif name == "redis":
            if not isinstance(v, str) or not re.fullmatch(r"8\.\d+\.\d+", v):
                raise ImageSafetyError("Redis version must explicitly name 8.x.y")
        else:
            if v != data["release_sha"]:
                raise ImageSafetyError("App/worker version must match audited release SHA")
    if data["images"]["app"] != data["images"]["vps-manager"]:
        raise ImageSafetyError("App and worker must share an identical, verified image lock")
    mongo_id = data["images"]["mongodb"]["config_digest"]
    redis_id = data["images"]["redis"]["config_digest"]
    if mongo_id == redis_id:
        raise ImageSafetyError("MongoDB and Redis cannot share an image config digest")


def validate_inventory(lock: dict, inventory: dict) -> None:
    if not isinstance(inventory, dict) or set(inventory) != set(SERVICES):
        raise ImageSafetyError("inventory must contain exactly four production services")
    for name in SERVICES:
        item = inventory[name]
        if not isinstance(item, dict) or set(item) != {"image_id", "health", "runtime_version", "platform"}:
            raise ImageSafetyError("invalid inventory item: " + name)
        expected = lock["images"][name]
        if item["platform"] != expected["platform"]:
            raise ImageSafetyError("running image platform differs: " + name)
        if item["health"] != "healthy":
            raise ImageSafetyError("container is not healthy: " + name)
        if item["image_id"] != expected["config_digest"]:
            raise ImageSafetyError("running image config digest changed: " + name)
        if item["runtime_version"] != expected["runtime_version"]:
            raise ImageSafetyError("running component version differs: " + name)


def verify_remote(lock: dict) -> None:
    # Do not use tags or Docker .RepoDigests as proof: get the actual OCI bytes.
    seen: set[str] = set()
    for entry in lock["images"].values():
        ref = entry["oci_ref"]
        if ref in seen:
            continue
        seen.add(ref)
        manifest = run("docker", "buildx", "imagetools", "inspect", "--raw", ref)
        computed = "sha256:" + hashlib.sha256(manifest).hexdigest()
        expected = ref.rsplit("@", 1)[1]
        if computed != expected:
            raise ImageSafetyError("remote manifest digest does not match lock (registry or tooling mismatch)")
        parsed = parse_json(manifest.decode("utf-8"))
        if parsed.get("schemaVersion") != 2:
            raise ImageSafetyError("unexpected OCI/Docker manifest schema")


def read_live_inventory(lock: dict) -> dict:
    inventory = {}
    for name in SERVICES:
        out = json.loads(run("docker", "inspect", CONTAINERS[name]).decode("utf-8"))
        if not isinstance(out, list) or len(out) != 1:
            raise ImageSafetyError("Docker returned unexpected container inspection")
        state = out[0]
        health = ((state.get("State") or {}).get("Health") or {}).get("Status")
        img_id = state.get("Image")
        if name == "mongodb":
            raw = run("docker", "exec", CONTAINERS[name], "mongod", "--version").decode("utf-8")
            found = re.search(r"db version v(\d+\.\d+\.\d+)", raw)
            version = found.group(1) if found else "unknown"
        elif name == "redis":
            raw = run("docker", "exec", CONTAINERS[name], "redis-server", "--version").decode("utf-8")
            found = re.search(r"Redis server v=(\d+\.\d+\.\d+)", raw)
            version = found.group(1) if found else "unknown"
        else:
            env = ((state.get("Config") or {}).get("Env") or [])
            versions = [entry.split("=", 1)[1] for entry in env if entry.startswith("RELEASE_SHA=")]
            version = versions[0] if len(versions) == 1 else "unknown"
        img = json.loads(run("docker", "image", "inspect", img_id).decode("utf-8"))
        if not isinstance(img, list) or len(img) != 1:
            raise ImageSafetyError("Docker image metadata missing: " + name)
        platform = str(img[0].get("Os", "")) + "/" + str(img[0].get("Architecture", ""))
        inventory[name] = {"image_id": img_id, "health": health, "runtime_version": version, "platform": platform}
    return inventory


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--lock", required=True)
    mode = p.add_mutually_exclusive_group(required=True)
    mode.add_argument("--validate-only", action="store_true")
    mode.add_argument("--fixture-inventory")
    mode.add_argument("--verify-live", action="store_true")
    args = p.parse_args()
    try:
        lock = parse_json(Path(args.lock).read_text())
        check_lock(lock)
        if args.fixture_inventory:
            validate_inventory(lock, parse_json(Path(args.fixture_inventory).read_text()))
            print("PASS: offline image identity fixture (not a registry check)")
        elif args.verify_live:
            verify_remote(lock)
            validate_inventory(lock, read_live_inventory(lock))
            print("PASS: registry manifest and live image configuration identity verified")
        else:
            print("PASS: image-lock schema valid (NOT registry-verified, NOT deployment authorized)")
        return 0
    except (OSError, ValueError, TypeError, KeyError, ImageSafetyError, UnicodeError) as exc:
        print("BLOCKED: production image-lock safety: " + str(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
