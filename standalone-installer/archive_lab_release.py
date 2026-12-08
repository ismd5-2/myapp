#!/usr/bin/env python3
"""Preserve the active public Lab release and its verified OCI image."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import sys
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


def archive_release(output: Path, expected_commit: str) -> None:
    online_install.BASE_URL = LAB_HOST + "/quangit-installer"
    output.mkdir(mode=0o700)
    with tempfile.TemporaryDirectory(prefix="quangit-standalone-archive-") as directory:
        work = Path(directory).resolve()
        statement, _ = online_install.verified_release(work)
        if statement["commit"] != expected_commit:
            raise online_install.InstallError("Active Lab release differs from the requested signed commit")
        app_digest = statement["registryImages"]["app"].rsplit("@", 1)[1]
        layout = work / "oci"
        graph = oci_mirror.export(LabRegistry(), app_digest, layout)
        if graph["totalBytes"] > MAX_RELEASE_ASSET_BYTES:
            raise oci_mirror.MirrorError("OCI graph exceeds GitHub Release asset limit")
        bundle = output / "app-oci.tar.gz"
        oci_mirror.write_archive(layout, bundle)
        if bundle.stat().st_size > MAX_RELEASE_ASSET_BYTES:
            raise oci_mirror.MirrorError("OCI archive exceeds GitHub Release asset limit")
        for name in RELEASE_FILES:
            (output / name).write_bytes((work / name).read_bytes())
    (output / "SHA256SUMS").write_text(
        "".join(f"{oci_mirror.sha_file(file)}  {file.name}\n" for file in sorted(output.iterdir()))
    )
    print(json.dumps({"sourceCommit": expected_commit, "appDigest": app_digest, "imageBytes": graph["totalBytes"]}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if not online_install.COMMIT.fullmatch(args.commit):
        parser.error("Archive requires a full source commit SHA")
    os.umask(0o077)
    try:
        archive_release(args.output, args.commit)
    except (OSError, ValueError, oci_mirror.MirrorError, online_install.InstallError) as error:
        print(f"Archive verification failed ({type(error).__name__})", file=sys.stderr)
        raise SystemExit(1)
