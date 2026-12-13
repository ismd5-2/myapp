import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import apply_engine
import distribution
import install_session
import online_install
import offline_bundle


class DistributionChannelsTest(unittest.TestCase):
    def setUp(self):
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.work = Path(workspace.name)
        self.commit = "a" * 40

    def test_missing_cloud_asset_falls_back_to_same_commit_without_partial_file(self):
        path = f"releases/{self.commit}/release.zip"
        calls = []

        def download(url, destination, limit, **kwargs):
            calls.append(url)
            if len(calls) == 1:
                destination.write_bytes(b"partial")
                raise online_install.SourceUnavailable("interrupted")
            self.assertFalse(destination.exists())
            destination.write_bytes(b"signed release")

        cloud = f"https://{online_install.CLOUD_HOST}/ismd5-installer"
        vps = f"https://{online_install.VPS_HOSTS[0]}/ismd5-installer"
        with (
            patch.object(online_install, "BASE_URL", cloud),
            patch.object(online_install, "FALLBACK_URLS", (vps,)),
            patch.object(online_install, "download_file", side_effect=download),
        ):
            online_install.fetch(path, self.work / "release.zip", 500)
        self.assertIn(f"/standalone-{self.commit}/release.zip", calls[0])
        self.assertEqual(calls[1], f"{vps}/{path}")
        self.assertEqual((self.work / "release.zip").read_bytes(), b"signed release")

    def test_only_immutable_releases_can_use_the_previous_vps_route(self):
        calls = []
        def download(url, destination, limit, **kwargs):
            calls.append(url)
            if "/ismd5-installer/" in url:
                raise online_install.SourceUnavailable("unavailable")
            destination.write_bytes(b"publisher-confirmed release")
        with (
            patch.object(online_install, "BASE_URL", f"https://{online_install.VPS_HOSTS[0]}/ismd5-installer"),
            patch.object(online_install, "FALLBACK_URLS", ()),
            patch.object(online_install, "download_file", side_effect=download),
        ):
            with self.assertRaises(online_install.SourceUnavailable):
                online_install.fetch("latest.json", self.work / "latest.json", 512)
            self.assertEqual(len(calls), 1)
            relative = f"releases/{self.commit}/release.zip"
            online_install.fetch(relative, self.work / "release.zip", 512)
            self.assertEqual(len(calls), 3)
            self.assertTrue(calls[-1].endswith("/quangit-installer/" + relative))

    def test_transport_integrity_error_does_not_try_another_source(self):
        with (
            patch.object(online_install, "FALLBACK_URLS", ("https://lab.quangit.pro/ismd5-installer",)),
            patch.object(online_install, "download_file", side_effect=online_install.InstallError("TLS rejected")) as call,
        ):
            with self.assertRaisesRegex(online_install.InstallError, "TLS rejected"):
                online_install.fetch("latest.json", self.work / "latest.json", 500)
        call.assert_called_once()

    def test_registry_fallback_keeps_the_authentic_digest(self):
        digest = "sha256:" + "a" * 64
        canonical = f"ghcr.io/sample-team/ismd5-standalone@{digest}"
        manifest = {"registryImages": {"app": canonical}}
        mirror = f"unapproved.example/ismd5-standalone@{digest}"
        with patch.object(apply_engine, "docker", side_effect=[apply_engine.ImageUnavailable("unavailable"), ""]) as call:
            selection = install_session.pull_images(manifest, "auto")
        self.assertEqual(call.call_args_list[0].args[0], ["pull", canonical])
        self.assertEqual(selection["app"], f"test.quangit.pro/ismd5-standalone@{digest}")
        self.assertEqual(distribution.selected_images(manifest, selection), selection)
        with self.assertRaises(distribution.DistributionError):
            distribution.selected_images(manifest, {"app": mirror})

    def test_offline_parts_reassemble_before_archive_verification(self):
        private = self.work / "private.pem"
        public = self.work / "publisher-public.pem"
        online_install.openssl("genpkey", "-algorithm", "ED25519", "-out", str(private))
        public.write_bytes(online_install.openssl("pkey", "-in", str(private), "-pubout"))
        pin = hashlib.sha256(online_install.openssl(
            "pkey", "-pubin", "-in", str(public), "-outform", "DER"
        )).hexdigest()
        archive = self.work / "release.zip"
        archive.write_bytes(b"split fixture")
        parts = self.work / "parts"
        with patch.object(online_install, "TRUSTED_PUBLISHER_KEY_SHA256", pin):
            offline_bundle.split_bundle(archive, parts, private, public)
            output = self.work / "joined"
            output.mkdir()
            online_install.join_offline_parts(parts, output / "release.zip")
            self.assertEqual((output / "release.zip").read_bytes(), archive.read_bytes())
            (parts / "part-001").write_bytes(b"split bogus!!")
            with self.assertRaisesRegex(online_install.InstallError, "checksum mismatch"):
                online_install.join_offline_parts(parts, output / "tampered.zip")

    def test_offline_inventory_rejects_modified_file_with_real_signature(self):
        private = self.work / "private.pem"
        public = self.work / "publisher-public.pem"
        online_install.openssl("genpkey", "-algorithm", "ED25519", "-out", str(private))
        public.write_bytes(online_install.openssl("pkey", "-in", str(private), "-pubout"))
        pin = hashlib.sha256(online_install.openssl(
            "pkey", "-pubin", "-in", str(public), "-outform", "DER"
        )).hexdigest()
        files = {name: b"placeholder" for name in (*online_install.RELEASE_FILES, "cosign-verifier", "trusted-root.json")}
        files["publisher-public.pem"] = public.read_bytes()
        signed = self.work / "offline-manifest.json"
        signed.write_text(json.dumps({"schemaVersion": 1, "profile": "ubuntu-24.04-amd64", "commit": self.commit,
                                      "files": {name: hashlib.sha256(value).hexdigest() for name, value in files.items()}}))
        signature = online_install.openssl("pkeyutl", "-sign", "-inkey", str(private), "-rawin", "-in", str(signed))
        bundle = self.work / "package.zip"
        with zipfile.ZipFile(bundle, "w") as archive:
            for name, data in files.items():
                archive.writestr(name, b"tampered" if name == "release.zip" else data)
            archive.write(signed, signed.name)
            archive.writestr("offline.sig", signature)
        staging = self.work / "staging"
        staging.mkdir()
        with patch.object(online_install, "TRUSTED_PUBLISHER_KEY_SHA256", pin):
            with self.assertRaisesRegex(online_install.InstallError, "differs from the signed inventory"):
                online_install.extract_offline_bundle(bundle, staging)


if __name__ == "__main__":
    unittest.main()
