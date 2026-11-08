#!/usr/bin/env python3
"""Fail-closed OCI manifest + Docker runtime identity verifier.

Docker's `.Id` is NOT always an image config digest: with the containerd
image store it can equal an OCI index digest. Verify the remote index and
architecture-specific manifest bytes, then separately compare their config
digest to the lock. No deployment, pull, mutation or credentials in output.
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
KEYS = {"oci_ref", "docker_image_id", "oci_config_digest", "platform", "runtime_version"}


class ImageSafetyError(Exception):
    pass


def parse_object(text: str) -> dict:
    value = json.loads(text)
    if not isinstance(value, dict):
        raise ImageSafetyError("expected a JSON object")
    return value


def run(*args: str) -> bytes:
    try:
        return subprocess.check_output(args, stderr=subprocess.DEVNULL, timeout=35)
    except (OSError, subprocess.SubprocessError) as exc:
        raise ImageSafetyError("required read-only OCI/Docker inspection failed: " + args[0]) from exc


def digest_bytes(blob: bytes) -> str:
    return "sha256:" + hashlib.sha256(blob).hexdigest()


def check_lock(lock: dict) -> None:
    if set(lock) != {"schema_version", "release_sha", "images"}:
        raise ImageSafetyError("unexpected image-lock fields")
    if lock["schema_version"] != 2 or not isinstance(lock["release_sha"], str) or not SHA.fullmatch(lock["release_sha"]):
        raise ImageSafetyError("invalid lock schema/release SHA")
    images = lock.get("images")
    if not isinstance(images, dict) or set(images) != set(SERVICES):
        raise ImageSafetyError("missing or unexpected image entries")
    for name in SERVICES:
        entry = images[name]
        if not isinstance(entry, dict) or set(entry) != KEYS:
            raise ImageSafetyError("invalid image-lock fields for " + name)
        ref = entry["oci_ref"]
        if not isinstance(ref, str) or not REGISTRY_REF.fullmatch(ref):
            raise ImageSafetyError("immutable repository OCI digest required: " + name)
        for key in ("docker_image_id", "oci_config_digest"):
            if not isinstance(entry[key], str) or not DIGEST.fullmatch(entry[key]):
                raise ImageSafetyError("invalid " + key + ": " + name)
        # Deliberately permit docker_image_id == OCI index digest on containerd.
        # OCI config_digest must be a separate *verified* descriptor.
        if entry["oci_config_digest"] == ref.rsplit("@", 1)[1]:
            raise ImageSafetyError("image config digest cannot equal OCI manifest/index digest")
        if entry["platform"] not in ("linux/amd64", "linux/arm64"):
            raise ImageSafetyError("unsupported platform: " + name)
        version = entry["runtime_version"]
        if not isinstance(version, str):
            raise ImageSafetyError("invalid runtime version: " + name)
        if name == "mongodb" and re.fullmatch(r"(7\.0|8\.0)\.\d+", version) is None:
            raise ImageSafetyError("MongoDB requires explicit 7.0.x or 8.0.x version")
        if name == "redis" and re.fullmatch(r"8\.\d+\.\d+", version) is None:
            raise ImageSafetyError("Redis requires explicit 8.x.y version")
        if name in ("app", "vps-manager") and version != lock["release_sha"]:
            raise ImageSafetyError("App/worker require exact audited release SHA")
    if images["app"] != images["vps-manager"]:
        raise ImageSafetyError("App and worker must have identical OCI/image identity")
    if images["mongodb"]["docker_image_id"] == images["redis"]["docker_image_id"]:
        raise ImageSafetyError("database images cannot share Docker image identity")


def verify_index_and_config(entry: dict) -> None:
    ref = entry["oci_ref"]
    repo, manifest_digest = ref.rsplit("@", 1)
    raw = run("docker", "buildx", "imagetools", "inspect", "--raw", ref)
    if digest_bytes(raw) != manifest_digest:
        raise ImageSafetyError("remote OCI manifest/index bytes do not match pin")
    obj = parse_object(raw.decode("utf-8"))
    if obj.get("schemaVersion") != 2:
        raise ImageSafetyError("remote OCI schemaVersion mismatch")
    if "manifests" in obj:
        platform = entry["platform"].split("/")
        matches = [
            item for item in obj["manifests"]
            if item.get("platform", {}).get("os") == platform[0]
            and item.get("platform", {}).get("architecture") == platform[1]
        ]
        if len(matches) != 1 or not isinstance(matches[0].get("digest"), str) or DIGEST.fullmatch(matches[0]["digest"]) is None:
            raise ImageSafetyError("required platform manifest not unique/present")
        child_digest = matches[0]["digest"]
        child = run("docker", "buildx", "imagetools", "inspect", "--raw", repo + "@" + child_digest)
        if digest_bytes(child) != child_digest:
            raise ImageSafetyError("architecture-specific OCI manifest digest mismatch")
        obj = parse_object(child.decode("utf-8"))
    config = (obj.get("config") or {}).get("digest")
    if config != entry["oci_config_digest"]:
        raise ImageSafetyError("remote OCI image config digest differs from audited lock")


def verify_registry(lock: dict) -> None:
    seen: set[tuple[str, str, str]] = set()
    for entry in lock["images"].values():
        identity = (entry["oci_ref"], entry["platform"], entry["oci_config_digest"])
        if identity not in seen:
            verify_index_and_config(entry)
            seen.add(identity)


def validate_inventory(lock: dict, inventory: dict) -> None:
    if not isinstance(inventory, dict) or set(inventory) != set(SERVICES):
        raise ImageSafetyError("runtime inventory missing/extra services")
    for name in SERVICES:
        item = inventory[name]
        required = {"image_id", "descriptor_digest", "health", "runtime_version", "platform"}
        if not isinstance(item, dict) or set(item) != required:
            raise ImageSafetyError("invalid runtime inventory: " + name)
        expected = lock["images"][name]
        if item["health"] != "healthy":
            raise ImageSafetyError("unhealthy runtime: " + name)
        if item["platform"] != expected["platform"]:
            raise ImageSafetyError("runtime platform mismatch: " + name)
        if item["runtime_version"] != expected["runtime_version"]:
            raise ImageSafetyError("runtime component version mismatch: " + name)
        if item["image_id"] != expected["docker_image_id"]:
            raise ImageSafetyError("Docker image ID mismatch: " + name)
        desc = item["descriptor_digest"]
        pinned = expected["oci_ref"].rsplit("@", 1)[1]
        if desc is None:
            # Legacy Docker's image ID is the config digest, not the OCI index.
            if item["image_id"] != expected["oci_config_digest"]:
                raise ImageSafetyError("legacy Docker has no image descriptor and ID is not verified OCI config digest")
        elif desc != pinned:
            raise ImageSafetyError("containerd descriptor is not the pinned OCI index/manifest digest")


def read_live_inventory(lock: dict) -> dict:
    inventory = {}
    for name in SERVICES:
        container = json.loads(run("docker", "inspect", CONTAINERS[name]))
        if not isinstance(container, list) or len(container) != 1:
            raise ImageSafetyError("invalid Docker container inspect")
        state = container[0]
        image_id = state.get("Image")
        image = json.loads(run("docker", "image", "inspect", image_id))
        if not isinstance(image, list) or len(image) != 1:
            raise ImageSafetyError("invalid Docker image inspect")
        meta = image[0]
        if meta.get("Id") != image_id:
            raise ImageSafetyError("container/image ID disagreement")
        descriptor = meta.get("Descriptor") or {}
        desc_digest = descriptor.get("digest")
        if name == "mongodb":
            raw = run("docker", "exec", CONTAINERS[name], "mongod", "--version").decode("utf-8")
            match = re.search(r"db version v(\d+\.\d+\.\d+)", raw)
            version = match.group(1) if match else "unknown"
        elif name == "redis":
            raw = run("docker", "exec", CONTAINERS[name], "redis-server", "--version").decode("utf-8")
            match = re.search(r"Redis server v=(\d+\.\d+\.\d+)", raw)
            version = match.group(1) if match else "unknown"
        else:
            values = [
                s.split("=", 1)[1] for s in (state.get("Config") or {}).get("Env", [])
                if s.startswith("RELEASE_SHA=")
            ]
            version = values[0] if len(values) == 1 else "unknown"
        inventory[name] = {
            "image_id": image_id,
            "descriptor_digest": desc_digest,
            "platform": str(meta.get("Os", "")) + "/" + str(meta.get("Architecture", "")),
            "runtime_version": version,
            "health": ((state.get("State") or {}).get("Health") or {}).get("Status"),
        }
    return inventory


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lock", required=True)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--validate-only", action="store_true")
    modes.add_argument("--fixture-inventory")
    modes.add_argument("--verify-live", action="store_true")
    args = parser.parse_args()
    try:
        lock = parse_object(Path(args.lock).read_text())
        check_lock(lock)
        if args.fixture_inventory:
            validate_inventory(lock, parse_object(Path(args.fixture_inventory).read_text()))
            print("PASS: offline runtime identity fixture; registry NOT checked")
        elif args.verify_live:
            verify_registry(lock)
            validate_inventory(lock, read_live_inventory(lock))
            print("PASS: registry OCI and running Docker identities match exact lock")
        else:
            print("PASS: schema check only; registry NOT verified; no deployment authorized")
        return 0
    except (OSError, ValueError, TypeError, KeyError, ImageSafetyError, UnicodeError) as exc:
        print("BLOCKED: OCI registry/runtime identity: " + str(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
