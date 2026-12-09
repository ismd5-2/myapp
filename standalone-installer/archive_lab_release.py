#!/usr/bin/env python3
"""Preserve the active public Lab release and its verified OCI image."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tarfile
import tempfile
import urllib.request

import oci_mirror
import online_install


LAB_HOST = "https://lab.quangit.pro"
MAX_RELEASE_ASSET_BYTES = 2 * 1024**3 - 1
RELEASE_FILES = (
    "latest.json",
    "statement.json",
    "publisher-public.pem",
    "publisher.sig",
    "release.zip",
    "image-receipt.json",
    "attestation.jsonl",
    "app-manifest.json",
    "installer-attestation.jsonl",
)


class LabRegistry:
    def download(self, kind, digest, destination, expected=None):
        if kind not in ("manifests", "blobs") or not oci_mirror.DIGEST.fullmatch(digest):
            raise oci_mirror.MirrorError("Invalid Lab registry read")
        limit = 4 * 1024**2 if kind == "manifests" else MAX_RELEASE_ASSET_BYTES
        if expected is not None:
            limit = min(limit, expected)
        request = urllib.request.Request(
            f"{LAB_HOST}/v2/quangit-standalone/{kind}/{digest}",
            headers={"Accept": ", ".join(sorted(oci_mirror.MANIFEST_TYPES))},
        )
        opener = urllib.request.build_opener(oci_mirror.NoRedirect())
        content_digest = hashlib.sha256()
        size = 0
        with opener.open(request, timeout=90) as response, destination.open("xb") as output:
            if response.status != 200:
                raise oci_mirror.MirrorError("Lab registry did not return HTTP 200")
            while chunk := response.read(1024 * 1024):
                size += len(chunk)
                if size > limit:
                    raise oci_mirror.MirrorError("Lab registry content exceeds expected size")
                content_digest.update(chunk)
                output.write(chunk)
        if content_digest.hexdigest() != digest.split(":")[1] or (expected is not None and size != expected):
            raise oci_mirror.MirrorError("Lab registry content differs from the signed OCI descriptor")


class LocalLabRegistry:
    def __init__(self, layout, digest):
        self.blobs = layout / "blobs/sha256"
        oci_mirror.inspect_layout(layout, digest)

    def download(self, kind, digest, destination, expected=None):
        shutil.copyfile(self.blobs / digest.split(":", 1)[1], destination)


def verify_release(directory, download):
    """Use the shipped verifier with a scoped alternate transport."""
    previous_fetch = online_install.fetch
    online_install.fetch = download
    try:
        return online_install.verified_release(directory)
    finally:
        online_install.fetch = previous_fetch


def archive_release(output: Path, expected_commit: str, source_layout: Path | None = None) -> None:
    online_install.BASE_URL = LAB_HOST + "/quangit-installer"
    output.mkdir(mode=0o700)
    with tempfile.TemporaryDirectory(prefix="quangit-standalone-archive-") as directory:
        work = Path(directory).resolve()
        fetch = online_install.fetch

        def download(relative, destination, limit):
            print(f"Reading signed release file {destination.name}", flush=True)
            fetch(relative, destination, limit)

        statement, _ = verify_release(work, download)
        if statement["commit"] != expected_commit:
            raise online_install.InstallError("Active Lab release differs from the requested signed commit")
        app_digest = statement["registryImages"]["app"].rsplit("@", 1)[1]
        layout = work / "oci"
        registry = LocalLabRegistry(source_layout, app_digest) if source_layout else LabRegistry()
        graph = oci_mirror.export(registry, app_digest, layout)
        if graph["totalBytes"] > MAX_RELEASE_ASSET_BYTES:
            raise oci_mirror.MirrorError("OCI graph exceeds GitHub Release asset limit")
        bundle = output / "app-oci.tar.gz"
        oci_mirror.write_archive(layout, bundle)
        if bundle.stat().st_size > MAX_RELEASE_ASSET_BYTES:
            raise oci_mirror.MirrorError("OCI archive exceeds GitHub Release asset limit")
        for name in RELEASE_FILES:
            (output / name).write_bytes((work / name).read_bytes())
    write_checksums(output)
    print(json.dumps({"sourceCommit": expected_commit, "appDigest": app_digest, "imageBytes": graph["totalBytes"]}))


def write_checksums(output: Path) -> None:
    assets = (*RELEASE_FILES, "app-oci.tar.gz")
    (output / "SHA256SUMS").write_text(
        "".join(f"{oci_mirror.sha_file(output / name)}  {name}\n" for name in sorted(assets))
    )


def verify_archive(directory: Path, commit: str) -> None:
    expected = {*RELEASE_FILES, "app-oci.tar.gz", "SHA256SUMS"}
    if {file.name for file in directory.iterdir()} != expected or any(
        file.is_symlink() or not file.is_file() for file in directory.iterdir()
    ):
        raise online_install.InstallError("Unexpected archive inventory")
    bundle = directory / "app-oci.tar.gz"
    if bundle.stat().st_size > MAX_RELEASE_ASSET_BYTES:
        raise oci_mirror.MirrorError("OCI archive exceeds GitHub Release asset limit")
    with tempfile.TemporaryDirectory(prefix="quangit-standalone-verify-") as temporary:
        work = Path(temporary).resolve()

        def read_archived(relative, destination, limit):
            source = directory / relative.rsplit("/", 1)[-1]
            if source.stat().st_size > limit:
                raise online_install.InstallError("Archived release asset exceeds size limit")
            shutil.copyfile(source, destination)

        statement, _ = verify_release(work, read_archived)
        if statement["commit"] != commit:
            raise online_install.InstallError("Archived signed commit differs from the requested source")
        digest = statement["registryImages"]["app"].rsplit("@", 1)[1]
        layout = work / "oci"
        (layout / "blobs/sha256").mkdir(parents=True)
        seen = set()
        size = 0
        with tarfile.open(bundle, "r|gz") as archive:
            for member in archive:
                name = member.name
                size += member.size
                if (
                    not member.isfile() or name in seen or len(seen) >= 514
                    or size > MAX_RELEASE_ASSET_BYTES
                    or (name not in ("index.json", "oci-layout") and not re.fullmatch(r"blobs/sha256/[a-f0-9]{64}", name))
                    or (name in ("index.json", "oci-layout") and member.size > 8192)
                ):
                    raise oci_mirror.MirrorError("Unexpected file in archived OCI layout")
                seen.add(name)
                with archive.extractfile(member) as source, (layout / name).open("xb") as target:
                    shutil.copyfileobj(source, target)
        graph = oci_mirror.inspect_layout(layout, digest)
        inventory = {
            "schemaVersion": 2,
            "manifests": [{
                "mediaType": graph["manifests"][digest],
                "digest": digest,
                "size": graph["blobs"][digest]["size"],
            }],
        }
        if (
            seen != {"index.json", "oci-layout", *(f"blobs/sha256/{key.split(':')[1]}" for key in graph["blobs"])}
            or online_install.load_json(layout / "index.json") != inventory
            or online_install.load_json(layout / "oci-layout") != {"imageLayoutVersion": "1.0.0"}
        ):
            raise oci_mirror.MirrorError("Archived OCI inventory differs from the signed graph")
    write_checksums(directory)
    print(json.dumps({"verifiedSourceCommit": commit, "verifiedAppDigest": digest}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--output", type=Path)
    action.add_argument("--verify-archive", type=Path)
    parser.add_argument("--source-layout", type=Path, help="Local copy of the existing public OCI mirror")
    args = parser.parse_args()
    if not online_install.COMMIT.fullmatch(args.commit):
        parser.error("Archive requires a full source commit SHA")
    if args.source_layout and not args.output:
        parser.error("A local source layout requires --output")
    os.umask(0o077)
    try:
        if args.output:
            archive_release(args.output, args.commit, args.source_layout)
        else:
            verify_archive(args.verify_archive, args.commit)
    except (oci_mirror.MirrorError, online_install.InstallError) as error:
        cause = error.__cause__
        reason = f" ({type(cause).__name__})" if cause else ""
        print(f"Archive verification failed{reason}: {error}", file=sys.stderr)
        raise SystemExit(1)
    except (OSError, ValueError, KeyError, tarfile.TarError) as error:
        print(f"Archive verification failed ({type(error).__name__})", file=sys.stderr)
        raise SystemExit(1)
