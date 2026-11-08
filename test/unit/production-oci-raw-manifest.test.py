#!/usr/bin/env python3
"""Offline deterministic test for OCI index -> amd64 manifest -> config chain."""
from __future__ import annotations

import hashlib
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch

source = Path(__file__).resolve().parents[2] / "scripts/ci/production-oci-image-lock.py"
spec = importlib.util.spec_from_file_location("production_oci_image_lock", source)
assert spec and spec.loader
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)


def digest(blob: bytes) -> str:
    return "sha256:" + hashlib.sha256(blob).hexdigest()


def data(config: str = "sha256:" + "a" * 64) -> tuple[dict, dict[str, bytes]]:
    child = json.dumps({
        "schemaVersion": 2,
        "mediaType": "application/vnd.oci.image.manifest.v1+json",
        "config": {"digest": config, "mediaType": "application/vnd.oci.image.config.v1+json"},
        "layers": [],
    }, separators=(",", ":")).encode()
    child_digest = digest(child)
    index = json.dumps({
        "schemaVersion": 2, "mediaType": "application/vnd.oci.image.index.v1+json",
        "manifests": [
            {"digest": child_digest, "platform": {"os": "linux", "architecture": "amd64"}},
            {"digest": "sha256:" + "f" * 64, "platform": {"os": "unknown", "architecture": "unknown"}},
        ],
    }, separators=(",", ":")).encode()
    ref = "docker.io/library/synthetic@"+digest(index)
    entry = {
        "oci_ref": ref, "docker_image_id": digest(index),
        "oci_config_digest": config, "platform": "linux/amd64",
        "runtime_version": "7.0.45",
    }
    return entry, {
        ref: index,
        "docker.io/library/synthetic@" + child_digest: child,
    }


class ManifestChain(unittest.TestCase):
    def test_correct_oci_index_child_config_and_containerd_id(self):
        entry, blobs = data()
        def fake(*args):
            self.assertEqual(args[:5], ("docker", "buildx", "imagetools", "inspect", "--raw"))
            return blobs[args[5]]
        with patch.object(checker, "run", side_effect=fake):
            checker.verify_index_and_config(entry)

    def test_modified_index_bytes_fail(self):
        entry, blobs = data()
        blobs[entry["oci_ref"]] += b" "
        with patch.object(checker, "run", side_effect=lambda *args: blobs[args[5]]):
            with self.assertRaisesRegex(checker.ImageSafetyError, "index bytes"):
                checker.verify_index_and_config(entry)

    def test_modified_child_bytes_fail(self):
        entry, blobs = data()
        child_ref = next(k for k in blobs if k != entry["oci_ref"])
        blobs[child_ref] += b" "
        with patch.object(checker, "run", side_effect=lambda *args: blobs[args[5]]):
            with self.assertRaisesRegex(checker.ImageSafetyError, "architecture-specific"):
                checker.verify_index_and_config(entry)

    def test_wrong_config_digest_fail(self):
        entry, blobs = data()
        entry["oci_config_digest"] = "sha256:" + "0" * 64
        with patch.object(checker, "run", side_effect=lambda *args: blobs[args[5]]):
            with self.assertRaisesRegex(checker.ImageSafetyError, "config digest"):
                checker.verify_index_and_config(entry)

    def test_wrong_platform_manifest_fail(self):
        entry, blobs = data()
        entry["platform"] = "linux/arm64"
        with patch.object(checker, "run", side_effect=lambda *args: blobs[args[5]]):
            with self.assertRaisesRegex(checker.ImageSafetyError, "platform manifest"):
                checker.verify_index_and_config(entry)


if __name__ == "__main__":
    unittest.main(verbosity=2)
