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
import github_channel
import package
import subprocess


class DistributionChannelsTest(unittest.TestCase):
    def setUp(self):
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.work = Path(workspace.name)
        self.commit = "a" * 40

    def test_github_downloads_never_follow_pointer_repository_or_need_a_prior_pointer(self):
        calls = []

        def download(url, destination, limit, *, redirects):
            calls.append((url, redirects))
            if url.endswith("latest.json"):
                destination.write_text(json.dumps({"schemaVersion": 1, "commit": self.commit, "status": "ready",
                    "repository": online_install.CHANNEL_REPOSITORY, "repositoryId": online_install.CHANNEL_ID}))
            else:
                destination.write_bytes(b"asset")

        repo = online_install.CHANNEL_REPOSITORY
        with patch.object(online_install, "download_file", side_effect=download):
            online_install.fetch(f"releases/{self.commit}/release.zip", self.work / self.commit, 512)
            self.assertEqual(calls[-1], (f"https://github.com/{repo}/releases/download/standalone-{self.commit}/release.zip",
                                        online_install.ReleaseRedirect))
            online_install.fetch("latest.json", self.work / "latest.json", 512)
            self.assertEqual(calls[-1], (f"https://raw.githubusercontent.com/{repo}/gh-pages/ismd5-installer/latest.json",
                                        online_install.NoRedirect))

    def test_channel_cannot_redirect_or_reactivate_the_archive(self):
        for repo, sha in (("other/project", self.commit), (online_install.CHANNEL_REPOSITORY, online_install.RETIRED_COMMIT)):
            def download(url, destination, limit, **kwargs):
                destination.write_text(json.dumps({"repository": repo, "repositoryId": online_install.CHANNEL_ID,
                                                   "commit": sha, "status": "ready"}))
            with patch.object(online_install, "download_file", side_effect=download):
                with self.assertRaisesRegex(online_install.InstallError, "identity"):
                    online_install.fetch("latest.json", self.work / "latest.json", 512)
            self.assertFalse((self.work / "latest.json").exists())

    def test_retired_release_stops_before_network_or_execution(self):
        sha = online_install.RETIRED_COMMIT
        with patch.object(online_install, "download_file") as download:
            with self.assertRaisesRegex(online_install.InstallError, "1.72.3"):
                online_install.fetch(f"releases/{sha}/release.zip", self.work / "release.zip", 512)
            for offline in (False, True):
                with self.assertRaisesRegex(online_install.InstallError, "1.72.3"):
                    online_install.verified_release(self.work, sha, offline=offline)
            download.assert_not_called()

    def test_no_fallback_on_tls_failure_or_missing_asset(self):
        for error in (online_install.InstallError("TLS rejected"), online_install.SourceUnavailable("404")):
            with patch.object(online_install, "download_file", side_effect=error) as call:
                with self.assertRaises(type(error)):
                    online_install.fetch(f"releases/{self.commit}/release.zip", self.work / "release.zip", 500)
            call.assert_called_once()
            self.assertFalse((self.work / "release.zip").exists())

    def test_registry_selection_never_contacts_a_mirror(self):
        digest = "sha256:" + "a" * 64
        canonical = f"ghcr.io/sample-team/widget-standalone@{digest}"
        manifest = {"registryImages": {"app": canonical},
                    "registryMirrors": {"app": f"test.quangit.pro/ismd5-standalone@{digest}"}}
        for channel in ("auto", "github"):
            with patch.object(apply_engine, "docker", side_effect=apply_engine.ImageUnavailable("missing")) as call:
                with self.assertRaises(install_session.SessionError):
                    install_session.pull_images(manifest, channel)
            call.assert_called_once_with(["pull", canonical], timeout=900)
            with patch.object(apply_engine, "docker"):
                self.assertEqual(install_session.pull_images(manifest, channel), manifest["registryImages"])
        with self.assertRaises(distribution.DistributionError):
            distribution.selected_images(manifest, {"app": f"unapproved.example/ismd5-standalone@{digest}"})

    def test_package_binds_bootstrap_and_timer_without_environment(self):
        source = Path(__file__).resolve().parents[2]
        archive = self.work / "release.zip"
        subprocess.run([sys.executable, str(source / "standalone-installer/package.py"), "--root", str(source),
                        "--github-channel", "--commit", self.commit, "--version", "1.0.0", "--output", str(archive)],
                       capture_output=True, check=True)
        self.assertNotIn("registryMirrors", distribution.verify_bundle(archive))
        files = github_channel.client_files(archive, source)
        client = files["online_install.py"]
        bootstrap = files["bootstrap.sh"]
        self.assertIn(hashlib.sha256(client).hexdigest().encode(), bootstrap)
        self.assertIn(f"channel_repository='{github_channel.REPO}'".encode(), bootstrap)
        path = self.work / "client.py"
        path.write_bytes(client)
        result = subprocess.check_output([sys.executable, "-I", "-c",
            "import runpy,sys; c=runpy.run_path(sys.argv[1]); print(c['CHANNEL_REPOSITORY'], c['CHANNEL_ID'])",
            str(path)], env={})
        self.assertEqual(result.decode().strip(), github_channel.REPO + " " + github_channel.REPOSITORY_ID)
        with self.assertRaises(distribution.DistributionError):
            package.github_client(bootstrap, client, "owner/../bad", "12")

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
