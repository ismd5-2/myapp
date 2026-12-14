import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import urllib.error

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import oci_mirror as mirror
from distribution import runtime_images, DistributionError


class MirrorTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="qit-mirror-test-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.content = {}

        def blob(data, kind):
            digest = "sha256:" + hashlib.sha256(data).hexdigest()
            self.content[digest] = data
            return {"digest": digest, "size": len(data), "mediaType": kind}

        self.config = blob(
            b'{"architecture":"amd64","os":"linux"}', "application/vnd.oci.image.config.v1+json"
        )
        self.layer = blob(b"fixture-layer-content", "application/vnd.oci.image.layer.v1.tar+gzip")
        manifest = {
            "schemaVersion": 2,
            "mediaType": "application/vnd.oci.image.manifest.v1+json",
            "config": self.config,
            "layers": [self.layer],
        }
        self.manifest = blob(json.dumps(manifest).encode(), manifest["mediaType"])
        index = {
            "schemaVersion": 2,
            "mediaType": "application/vnd.oci.image.index.v1+json",
            "manifests": [self.manifest],
        }
        self.index = blob(json.dumps(index).encode(), index["mediaType"])
        self.digest = self.index["digest"]
        self.layout = self.root / "oci"
        owner = self

        class FakeRegistry:
            def download(self, kind, digest, file, expected=None):
                file.write_bytes(owner.content[digest])

        self.registry = FakeRegistry()

    def test_export_and_graph_are_bound_to_actual_digests(self):
        graph = mirror.export(self.registry, self.digest, self.layout)
        self.assertEqual(len(graph["blobs"]), 4)
        self.assertEqual(graph["rootDigest"], self.digest)
        self.assertEqual(mirror.inspect_layout(self.layout, self.digest), graph)

    def test_export_can_verify_graph_without_creating_an_archive(self):
        out = io.StringIO()
        argv = ["oci_mirror.py", "--image", mirror.IMAGE + "@" + self.digest, "--output", str(self.layout)]
        with patch.object(mirror, "Registry", return_value=self.registry), patch.object(
            mirror.sys, "argv", argv
        ), patch.object(mirror.sys, "stdout", out), patch.object(mirror.os, "umask"):
            mirror.main()
        self.assertEqual(mirror.inspect_layout(self.layout, self.digest)["rootDigest"], self.digest)
        self.assertEqual(json.loads(out.getvalue())["rootDigest"], self.digest)
        self.assertNotIn("archiveSha256", json.loads(out.getvalue()))
        self.assertEqual(list(self.root.iterdir()), [self.layout])

    def test_modified_or_missing_blob_is_rejected(self):
        mirror.export(self.registry, self.digest, self.layout)
        file = self.layout / "blobs/sha256" / self.layer["digest"].split(":")[1]
        file.write_bytes(b"tampered")
        with self.assertRaises(mirror.MirrorError):
            mirror.inspect_layout(self.layout, self.digest)

    def test_blob_symlink_is_not_followed(self):
        mirror.export(self.registry, self.digest, self.layout)
        file = self.layout / "blobs/sha256" / self.config["digest"].split(":")[1]
        body = file.read_bytes()
        file.unlink()
        outside = self.root / "outside"
        outside.write_bytes(body)
        file.symlink_to(outside)
        with self.assertRaises(mirror.MirrorError):
            mirror.inspect_layout(self.layout, self.digest)

    def test_stage_registers_only_validated_bytes_and_keeps_channel_unavailable(self):
        mirror.export(self.registry, self.digest, self.layout)
        public = self.root / "public"
        commit = "a" * 40
        (public / "releases" / commit).mkdir(parents=True)
        report = mirror.stage_mirror(self.layout, self.digest, commit, public)
        self.assertFalse(report["installerChannelActivated"])
        self.assertFalse((public / "latest.json").exists())
        inventory = json.loads((public / "registry.json").read_bytes())
        self.assertEqual(set(inventory["blobs"]), set(self.content))
        self.assertEqual(inventory["blobs"][self.digest]["commit"], commit)

    def test_mirror_may_not_change_image_digest_or_host(self):
        images = {"app": "ghcr.io/example-dev/ismd5-standalone@" + self.digest}
        good = "test.quangit.pro/ismd5-standalone@" + self.digest
        self.assertEqual(runtime_images(images, {"app": good})["app"], good)
        lab = good.replace("test.quangit.pro", "lab.quangit.pro")
        self.assertEqual(runtime_images(images, {"app": lab})["app"], lab)
        for bad in [
            good.replace("test.quangit.pro", "evil.example"),
            good[:-1] + "0",
            good.replace("@sha256:", ":latest@sha256:"),
        ]:
            with self.assertRaises(DistributionError):
                runtime_images(images, {"app": bad})
        with self.assertRaises(DistributionError):
            runtime_images(images, {"redis": good})

    def test_registry_redirect_drops_credentials(self):
        registry = mirror.Registry.__new__(mirror.Registry)
        registry.token = "fixture-private-token"
        data = b"fixture-layer"
        digest = "sha256:" + hashlib.sha256(data).hexdigest()
        requests = []

        class Response:
            status = 200

            def __init__(self):
                self.read_once = False

            def __enter__(self):
                return self

            def __exit__(self, *a):
                pass

            def read(self, n):
                if self.read_once:
                    return b""
                self.read_once = True
                return data

        class Opener:
            def open(self, request, **kwargs):
                requests.append(request)
                if len(requests) == 1:
                    raise urllib.error.HTTPError(
                        request.full_url,
                        307,
                        "redirect",
                        {"Location": "https://cdn.example/blob?scoped=fixture"},
                        None,
                    )
                return Response()

        with patch.object(mirror.urllib.request, "build_opener", return_value=Opener()):
            registry.download("blobs", digest, self.root / "blob", len(data))
        self.assertIn("Authorization", requests[0].headers)
        self.assertNotIn("Authorization", requests[1].headers)

    def test_invalid_export_digest_cannot_escape_namespace(self):
        with self.assertRaises(mirror.MirrorError):
            mirror.export(self.registry, "../../escape", self.layout)
        self.assertFalse(self.layout.exists())


if __name__ == "__main__":
    unittest.main()
