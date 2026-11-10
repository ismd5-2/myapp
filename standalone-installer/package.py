#!/usr/bin/env python3
"""Create a deterministic, hashed Application Standalone transport bundle (not a release signer).

The CI/release operator must independently publish and pin the resulting ZIP SHA-256.
Inclusion of Docker image archives is opt-in; without all three archives, the
bundle is deliberately labelled installer-only and NOT a full offline install.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
import zipfile

from distribution import COMMIT_RE, DistributionError, MAX_BYTES, OCI_REF_RE, validate_relative, runtime_images


def checksum(path: Path) -> tuple[str, int]:
    sha = hashlib.sha256()
    size = 0
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            size += len(chunk)
            sha.update(chunk)
    return sha.hexdigest(), size


def build(args) -> dict:
    if not COMMIT_RE.fullmatch(args.commit):
        raise DistributionError("--commit requires 40-character Git SHA")
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.-]+)?", args.version):
        raise DistributionError("Invalid --version")
    root = args.root.resolve(strict=True)
    if not (root / "standalone-installer/install.sh").is_file():
        raise DistributionError("Input root missing standalone-installer/install.sh")
    if args.output.exists():
        raise DistributionError("Output exists; refusing overwrite")
    if not args.output.parent.is_dir():
        raise DistributionError("Output parent must already exist")

    members: dict[str, Path] = {}
    for source in sorted((root / "standalone-installer").rglob("*")):
        if source.is_symlink():
            raise DistributionError("Symlink not allowed in standalone source")
        if source.is_file():
            if source.name.endswith(".pyc") or "__pycache__" in source.parts:
                continue
            key = "payload/" + str(source.relative_to(root)).replace("\\", "/")
            members[validate_relative(key)] = source
    images = {}
    for name in ("app", "mongodb", "redis"):
        image_path = getattr(args, name)
        if image_path:
            source = image_path.resolve(strict=True)
            if not source.is_file() or source.is_symlink():
                raise DistributionError("Invalid Docker image archive")
            key = f"payload/images/{name}.tar"
            members[key] = source
            images[name] = {"file": key, "format": "docker-save-tar"}
    registry_images = {}
    for name in ("app", "mongodb", "redis"):
        ref = getattr(args, "registry_" + name)
        if ref:
            if not OCI_REF_RE.fullmatch(ref):
                raise DistributionError("Registry references must be pinned by @sha256: digest")
            registry_images[name] = ref
    if registry_images and len(registry_images) != 3:
        raise DistributionError("All three OCI image references must be pinned")
    files = {}
    total = 0
    for name, source in members.items():
        sha, size = checksum(source)
        total += size
        if total > MAX_BYTES:
            raise DistributionError("Package exceeds 12 GiB limit")
        files[name] = {"sha256": sha, "bytes": size}
    manifest = {"schemaVersion": 1, "version": args.version,
                "commit": args.commit, "files": files, "images": images,
                "registryImages": registry_images}
    if getattr(args, "app_mirror", None):
        mirrors = {"app": args.app_mirror}
        runtime_images(registry_images, mirrors)
        manifest["registryMirrors"] = mirrors
    # Stable ZIP member order/times/modes; deterministic SHA for same bytes.
    with zipfile.ZipFile(args.output, "x", allowZip64=True) as archive:
        manifest_bytes = (json.dumps(manifest, separators=(",", ":"), sort_keys=True) + "\n").encode()
        info = zipfile.ZipInfo("manifest.json", (1980, 1, 1, 0, 0, 0))
        info.external_attr = 0o100600 << 16
        archive.writestr(info, manifest_bytes, compress_type=zipfile.ZIP_DEFLATED)
        for name, source in sorted(members.items()):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.external_attr = 0o100600 << 16
            info.compress_type = zipfile.ZIP_STORED if name.endswith(".tar") else zipfile.ZIP_DEFLATED
            with archive.open(info, "w", force_zip64=True) as output, source.open("rb") as src:
                for chunk in iter(lambda: src.read(1024 * 1024), b""):
                    output.write(chunk)
    sha, length = checksum(args.output)
    return {"path": str(args.output), "sha256": sha, "bytes": length,
            "offlinePayloadComplete": len(images) == 3, "imagesPresent": sorted(images),
            "registryImagesPinned": len(registry_images) == 3,
            "signed": False, "releasePublished": False}


def main() -> int:
    parser = argparse.ArgumentParser(description="Build Application Standalone ZIP (no signing/publishing)")
    parser.add_argument("--root", type=Path, required=True, help="App repository checkout")
    parser.add_argument("--version", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--app-mirror", help="Approved HTTPS registry mirror with the identical app digest")
    for name in ("app", "mongodb", "redis"):
        parser.add_argument("--" + name, type=Path, help="Verified docker save tar file")
    for name in ("app", "mongodb", "redis"):
        parser.add_argument("--registry-" + name, help="Immutable OCI image reference pinned to @sha256")
    args = parser.parse_args()
    try:
        print(json.dumps(build(args), sort_keys=True))
        return 0
    except (DistributionError, OSError, ValueError) as exc:
        print("ERROR: " + str(exc), file=sys.stderr)
        return 3


if __name__ == "__main__":
    sys.exit(main())
