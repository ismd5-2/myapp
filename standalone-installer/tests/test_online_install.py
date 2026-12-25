"""Real Ed25519, bounded ZIPs and fail-closed public transport; no host apply."""

import argparse
import builtins
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch
import zipfile

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import online_install as client


class OnlineInstallerTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.stage = self.root / "download"
        self.stage.mkdir(mode=0o700)
        self.commit = "a" * 40
        key = self.root / "private.pem"
        subprocess.run(
            ["openssl", "genpkey", "-algorithm", "Ed25519", "-out", str(key)], check=True, capture_output=True
        )
        self.public = subprocess.check_output(["openssl", "pkey", "-in", str(key), "-pubout"])
        public_file = self.root / "public.pem"
        public_file.write_bytes(self.public)
        der = subprocess.check_output(
            ["openssl", "pkey", "-pubin", "-in", str(public_file), "-outform", "DER"]
        )
        self.pin = hashlib.sha256(der).hexdigest()
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as output:
            output.writestr("manifest.json", "{}")
            output.writestr("payload/standalone-installer/install.sh", "#!/bin/bash\n")
        self.archive = archive.getvalue()
        verifier = patch.object(client, "provenance_verifier", return_value="/test/checksummed-gh")
        verifier.start()
        self.addCleanup(verifier.stop)
        self.receipt = b"{}"
        _, app_image = client.issuer_profile(client.REPOSITORY)
        self.statement = {
            "schemaVersion": 2,
            "kind": "ismd5-standalone-publisher-v2",
            "repository": client.REPOSITORY,
            "commit": self.commit,
            "zipSha256": hashlib.sha256(self.archive).hexdigest(),
            "imageReceiptSha256": hashlib.sha256(self.receipt).hexdigest(),
        }
        self.statement["registryImages"] = {
            "app": app_image + "@sha256:" + "a" * 64,
            "mongodb": "docker.io/library/mongo@sha256:" + "b" * 64,
            "redis": "docker.io/library/redis@sha256:" + "c" * 64,
        }
        with zipfile.ZipFile(io.BytesIO(self.archive)) as bundle:
            self.statement["zipManifestSha256"] = hashlib.sha256(bundle.read("manifest.json")).hexdigest()
        self.statement["sourceChecksums"] = {}
        self.app_manifest = (
            b'{"schemaVersion":2,"mediaType":"application/vnd.oci.image.index.v1+json","manifests":[]}'
        )
        self.statement["registryImages"]["app"] = (
            app_image + "@sha256:" + hashlib.sha256(self.app_manifest).hexdigest()
        )
        self.statement.update(
            appManifestSha256=hashlib.sha256(self.app_manifest).hexdigest(),
            attestationBundleSha256=hashlib.sha256(b"fixture-app-bundle").hexdigest(),
            installerAttestationBundleSha256=hashlib.sha256(b"fixture-zip-bundle").hexdigest(),
        )
        statement = self.root / "statement.json"
        statement.write_text(json.dumps(self.statement))
        signature = self.root / "publisher.sig"
        subprocess.run(
            [
                "openssl",
                "pkeyutl",
                "-sign",
                "-inkey",
                str(key),
                "-rawin",
                "-in",
                str(statement),
                "-out",
                str(signature),
            ],
            check=True,
            capture_output=True,
        )
        self.files = {
            "latest.json": json.dumps(
                {"schemaVersion": 1, "status": "ready", "commit": self.commit}
            ).encode(),
            "statement.json": statement.read_bytes(),
            "publisher-public.pem": self.public,
            "publisher.sig": signature.read_bytes(),
            "release.zip": self.archive,
            "image-receipt.json": self.receipt,
            "app-manifest.json": self.app_manifest,
            "attestation.jsonl": b"fixture-app-bundle",
            "installer-attestation.jsonl": b"fixture-zip-bundle",
        }

    def fetch(self, relative, destination, limit):
        value = self.files[relative.rsplit("/", 1)[-1]]
        if len(value) > limit:
            raise client.InstallError("too large")
        destination.write_bytes(value)

    def verify(self, *, expected_commit=None):
        with patch.object(client, "fetch", side_effect=self.fetch), patch.object(
            client, "TRUSTED_PUBLISHER_KEY_SHA256", self.pin
        ), patch.object(client, "verify_portable_provenance"):
            return client.verified_release(self.stage, expected_commit=expected_commit)

    def test_real_signature_and_matching_bundle_before_payload_import(self):
        with patch.object(client.importlib, "import_module") as imported:
            statement, modules = self.verify(expected_commit=self.commit)
            imported.assert_not_called()
        self.assertEqual(statement["commit"], self.commit)
        self.assertTrue((modules / "install.sh").is_file())

    def test_wrong_expected_sha_fetches_only_channel_pointer(self):
        with patch.object(client, "fetch", side_effect=self.fetch) as fetch:
            with self.assertRaisesRegex(client.InstallError, "independently approved SHA"):
                client.verified_release(self.stage, expected_commit="b" * 40)
        self.assertEqual([call.args[0] for call in fetch.call_args_list], ["latest.json"])

    def test_full_services_requires_read_only_action_and_independent_pin(self):
        base = ["--profile", "full-services", "--domain", "lab.example.com"]
        with patch.object(client, "verified_release") as verify, patch.object(client.sys, "stderr", io.StringIO()):
            for options in ([], ["--dry-run"], ["--check", "--expected-commit", self.commit]):
                with self.subTest(options=options), self.assertRaises(SystemExit) as error:
                    client.main(base + options)
                self.assertEqual(error.exception.code, 2)
            verify.assert_not_called()

    def test_unavailable_channel_never_executes_or_changes_host(self):
        self.files["latest.json"] = b'{"schemaVersion":1,"status":"unavailable"}'
        with patch.object(client, "fetch", side_effect=self.fetch), patch.object(
            client, "execute"
        ) as execute:
            self.assertEqual(client.main(["--check"]), 3)
            execute.assert_not_called()

    def test_channel_cannot_supply_its_own_trusted_key(self):
        self.files["latest.json"] = json.dumps(
            {"schemaVersion": 1, "status": "ready", "commit": self.commit, "trustedKeySha256": self.pin}
        ).encode()
        with patch.object(client, "fetch", side_effect=self.fetch), patch.object(
            client, "TRUSTED_PUBLISHER_KEY_SHA256", ""
        ):
            with self.assertRaises(client.InstallError):
                client.verified_release(self.stage)
        self.assertFalse((self.stage / "release.zip").exists())

    def test_wrong_pin_stops_before_archive(self):
        self.pin = "f" * 64
        with self.assertRaises(client.InstallError):
            self.verify()
        self.assertFalse((self.stage / "release.zip").exists())

    def test_changed_signed_statement_rejected_before_archive(self):
        self.files["statement.json"] += b" "
        with self.assertRaises(client.InstallError):
            self.verify()
        self.assertFalse((self.stage / "release.zip").exists())

    def test_changed_zip_rejected_before_extraction(self):
        self.files["release.zip"] += b"changed"
        with self.assertRaises(client.InstallError):
            self.verify()
        self.assertFalse((self.stage / "verified-code").exists())

    def test_unsafe_signed_zip_entry_is_still_rejected(self):
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as output:
            output.writestr("payload/standalone-installer/../../escaped", "bad")
        self.files["release.zip"] = archive.getvalue()
        # Re-sign the new checksum using this isolated fixture's key.
        self.statement["zipSha256"] = hashlib.sha256(archive.getvalue()).hexdigest()
        p = self.root / "statement.json"
        p.write_text(json.dumps(self.statement))
        self.files["statement.json"] = p.read_bytes()
        self.files["publisher.sig"] = subprocess.check_output(
            ["openssl", "pkeyutl", "-sign", "-inkey", str(self.root / "private.pem"), "-rawin", "-in", str(p)]
        )
        with self.assertRaises(client.InstallError):
            self.verify()
        self.assertFalse((self.stage / "escaped").exists())

    def test_duplicate_metadata_fields_rejected(self):
        self.files["latest.json"] = b'{"schemaVersion":1,"status":"ready","status":"unavailable"}'
        with self.assertRaises(client.InstallError):
            self.verify()

    def test_url_path_cannot_be_overridden_or_traverse(self):
        for value in ["http://evil.example/a", "../private", "releases/" + self.commit + "/../../auth.json"]:
            with self.assertRaises(client.InstallError):
                client.fetch(value, self.stage / "bad", 1024)

    def test_redirects_are_not_followed(self):
        self.assertIsNone(
            client.NoRedirect().redirect_request(None, None, 302, "", {}, "https://other.example")
        )

    def test_session_lock_rejects_concurrent_runs_and_releases_after_failure(self):
        lock = self.root / "session.lock"
        with self.assertRaisesRegex(RuntimeError, "injected failure"):
            with client.installation_lock(lock):
                with self.assertRaises(client.InstallError):
                    with client.installation_lock(lock):
                        self.fail("concurrent run acquired the lock")
                raise RuntimeError("injected failure")
        with client.installation_lock(lock):
            self.assertEqual(lock.stat().st_mode & 0o777, 0o600)

    def test_session_lock_never_follows_foreign_symlink(self):
        foreign = self.root / "foreign-lock"
        foreign.write_text("unchanged")
        link = self.root / "session-link"
        link.symlink_to(foreign)
        with self.assertRaises(client.InstallError):
            with client.installation_lock(link):
                self.fail("symlink accepted")
        self.assertEqual(foreign.read_text(), "unchanged")

    def test_tampered_offline_bundle_is_rejected_before_payload_import(self):
        self.files["installer-attestation.jsonl"] += b"tampered"
        with self.assertRaises(client.InstallError):
            self.verify()
        self.assertFalse((self.stage / "verified-code").exists())

    def test_both_image_and_zip_provenance_are_checked_before_code_runs(self):
        statement, _ = self.verify()
        completed = subprocess.CompletedProcess([], 0, b'[{"verificationResult":{}}]', b"")
        with patch.object(client.subprocess, "run", return_value=completed) as run:
            client.verify_portable_provenance(statement, self.stage)
        self.assertEqual(run.call_count, 2)
        targets = [Path(call.args[0][3]).name for call in run.call_args_list]
        self.assertEqual(targets, ["app-manifest.json", "release.zip"])
        for call in run.call_args_list:
            argv = call.args[0]
            self.assertIn("--no-public-good", argv)
            self.assertIn("--deny-self-hosted-runners", argv)
            self.assertEqual(argv[argv.index("--source-digest") + 1], self.commit)
            self.assertEqual(argv[argv.index("--source-ref") + 1], "refs/heads/main")

    def test_failed_github_provenance_stops_before_extracting_zip(self):
        with patch.object(client, "fetch", side_effect=self.fetch), patch.object(
            client, "TRUSTED_PUBLISHER_KEY_SHA256", self.pin
        ), patch.object(
            client, "verify_portable_provenance", side_effect=client.InstallError("bad provenance")
        ):
            with self.assertRaises(client.InstallError):
                client.verified_release(self.stage)
        self.assertFalse((self.stage / "verified-code").exists())

    def test_candidate_mode_keeps_all_signature_and_provenance_checks(self):
        reads = []

        def fetch(relative, destination, limit):
            reads.append(relative)
            return self.fetch(relative, destination, limit)

        with patch.object(client, "fetch", side_effect=fetch), patch.object(
            client, "TRUSTED_PUBLISHER_KEY_SHA256", self.pin
        ), patch.object(client, "verify_portable_provenance") as verify:
            statement, modules = client.verified_release(self.stage, self.commit)
        self.assertNotIn("latest.json", reads)
        verify.assert_called_once()
        self.assertEqual(statement["commit"], self.commit)
        self.assertTrue((modules / "install.sh").is_file())

    def test_candidate_mode_cannot_auto_authorize_a_host(self):
        marker = self.root / "lab.marker"
        marker.write_text("WRONG_OWNER\n")
        marker.chmod(0o600)
        with patch.object(client.os, "geteuid", return_value=0), self.assertRaises(client.InstallError):
            client.candidate_authorization(marker)
        self.assertEqual(marker.read_text(), "WRONG_OWNER\n")
        with patch.object(client.os, "geteuid", return_value=1000), self.assertRaises(client.InstallError):
            client.candidate_authorization(marker)

    def execution(self, *, action="check", lab=False):
        statement, modules = self.verify()
        imported = {
            name: MagicMock()
            for name in (
                "distribution",
                "release_publisher",
                "publication_audit",
                "workflow",
                "apply_engine",
                "install_session",
            )
        }
        imported["distribution"].verify_bundle.return_value = {
            "commit": self.commit,
            "registryImages": statement["registryImages"],
        }
        imported["distribution"].runtime_images.return_value = statement["registryImages"]
        imported["publication_audit"].validate_images.return_value = statement["registryImages"]
        imported["workflow"].build_workflow.return_value = {"changesApplied": False}
        imported["apply_engine"].lab_paths.return_value = (
            self.root / "installed",
            None,
            self.root / "marker",
            False,
        )
        args = argparse.Namespace(
            check=action == "check",
            dry_run=action == "dry-run",
            domain="lab.example.com",
            experimental_lab=lab,
        )
        return statement, modules, args, imported

    def test_check_reverifies_real_oci_boundary_and_never_calls_apply(self):
        statement, modules, args, imported = self.execution()
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__):
            result = client.execute(statement, modules, self.stage / "release.zip", args)
        self.assertFalse(result["changesApplied"])
        self.assertEqual(result["zipSha256"], statement["zipSha256"])
        self.assertEqual(result["runtimeImages"], statement["registryImages"])
        imported["release_publisher"].validated_receipt.assert_called_once()
        imported["release_publisher"].verify_oci.assert_called_once_with(
            statement, evidence=self.stage, gh_binary="/test/checksummed-gh"
        )
        imported["workflow"].build_workflow.assert_not_called()
        imported["apply_engine"].apply.assert_not_called()

    def test_failed_oci_stops_before_host_planning_or_apply(self):
        statement, modules, args, imported = self.execution(action="install", lab=True)
        imported["release_publisher"].verify_oci.side_effect = RuntimeError("attestation denied")
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__):
            with self.assertRaises(RuntimeError):
                client.execute(statement, modules, self.stage / "release.zip", args)
        imported["workflow"].build_workflow.assert_not_called()
        imported["apply_engine"].apply.assert_not_called()

    def test_check_update_compares_verified_channel_to_healthy_owned_installation(self):
        statement, modules, args, imported = self.execution()
        args.check, args.check_update = False, True
        installed_commit = "c" * 40
        imported["distribution"].verify_bundle.return_value["version"] = "1.102.0"
        imported["install_recovery"] = MagicMock()
        imported["install_recovery"].identity.return_value = (
            {"commit": installed_commit},
            {"state": "ready-local"},
            {"appBinding": "127.0.0.1:39080", "release": {"version": "1.72.3"}},
        )
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__), patch.object(
            client.os, "geteuid", return_value=0
        ):
            result = client.execute(statement, modules, self.stage / "release.zip", args)
            self.assertEqual(result["status"], "update-available")
            self.assertEqual(result["installed"], {"version": "1.72.3", "commit": installed_commit})
            self.assertEqual(result["available"], {"version": "1.102.0", "commit": self.commit})
            self.assertFalse(result["changesApplied"])
            imported["apply_engine"].ready.assert_called_once_with(39080, installed_commit)
            imported["apply_engine"].ready.return_value = False
            with self.assertRaisesRegex(client.InstallError, "did not pass readiness"):
                client.execute(statement, modules, self.stage / "release.zip", args)
        imported["apply_engine"].apply.assert_not_called()

    def test_signed_issuer_scopes_payload_validation_and_restores_ambient_repository(self):
        statement, modules, args, imported = self.execution()

        def load_payload_module(name):
            self.assertEqual(os.environ["GITHUB_REPOSITORY"], statement["repository"])
            return imported[name]

        with patch.dict(os.environ, {"GITHUB_REPOSITORY": "fork/widget"}), patch.object(
            client.importlib, "import_module", side_effect=load_payload_module,
        ):
            result = client.execute(statement, modules, self.stage / "release.zip", args)
            self.assertEqual(result["status"], "signed-release-verified")
            self.assertEqual(os.environ["GITHUB_REPOSITORY"], "fork/widget")
            imported["release_publisher"].verify_oci.side_effect = client.InstallError("fixture failure")
            with self.assertRaises(client.InstallError):
                client.execute(statement, modules, self.stage / "release.zip", args)
            self.assertEqual(os.environ["GITHUB_REPOSITORY"], "fork/widget")
            with self.assertRaisesRegex(client.InstallError, "Unsupported signed release repository"):
                client.execute({**statement, "repository": "bad/../repo"}, modules, self.stage / "release.zip", args)

    def test_dry_run_never_applies(self):
        statement, modules, args, imported = self.execution(action="dry-run")
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__):
            client.execute(statement, modules, self.stage / "release.zip", args)
        imported["workflow"].build_workflow.assert_called_once()
        imported["apply_engine"].apply.assert_not_called()

    def test_full_services_preview_keeps_worker_enrollment_and_apply_disabled(self):
        statement, modules, args, imported = self.execution(action="dry-run")
        args.profile = "full-services"
        imported["workflow"].build_workflow.return_value = {"applyAllowed": False, "containersStarted": False}
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__):
            result = client.execute(statement, modules, self.stage / "release.zip", args)
        self.assertEqual(result["phase"], "full-services-review-no-apply")
        self.assertFalse(result["applyAllowed"])
        self.assertFalse(result["containersStarted"])
        worker = result["components"]["vpsManager"]
        self.assertEqual(worker["image"], statement["registryImages"]["app"])
        self.assertFalse(worker["enabled"])
        self.assertEqual(worker["publishedPorts"], [])
        self.assertFalse(result["components"]["fleet"]["enrollmentEnabled"])
        self.assertFalse(result["components"]["fleet"]["productionControllerAllowed"])
        imported["install_session"].install.assert_not_called()
        imported["apply_engine"].apply.assert_not_called()

    def test_normal_install_uses_interactive_session_instead_of_silent_local_apply(self):
        statement, modules, args, imported = self.execution(action="install")
        imported["install_session"].install.return_value = {"status": "ready-https"}
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__), patch.object(
            client.sys.stdin, "isatty", return_value=True
        ):
            result = client.execute(statement, modules, self.stage / "release.zip", args)
        self.assertEqual(result["status"], "ready-https")
        imported["install_session"].install.assert_called_once()
        imported["apply_engine"].apply.assert_not_called()

    def test_completed_install_default_output_is_plain_url_and_browser_setup(self):
        output = io.StringIO()
        result = {
            "status": "ready-https",
            "url": "https://app.example.com",
            "setupUrl": "https://app.example.com/setup",
        }
        with patch.object(client, "verified_release", return_value=(
            {"repository": client.CHANNEL_REPOSITORY, "repositoryId": client.CHANNEL_ID,
             "provenanceProfile": client.SIGSTORE_PROFILE}, self.root)), patch.object(
            client, "execute", return_value=result
        ), patch.object(client, "installation_lock"), patch.object(client.sys, "stdout", output):
            self.assertEqual(client.main([]), 0)
        self.assertIn("https://app.example.com/setup", output.getvalue())
        self.assertNotIn("{", output.getvalue())
        self.assertNotIn("INSTALL-STANDALONE", output.getvalue())
        self.assertNotIn("ISMD5", output.getvalue())

    def test_json_output_requires_explicit_option(self):
        output = io.StringIO()
        result = {"status": "signed-release-verified", "changesApplied": False}
        with patch.object(client, "verified_release", return_value=(
            {"repository": client.CHANNEL_REPOSITORY, "repositoryId": client.CHANNEL_ID,
             "provenanceProfile": client.SIGSTORE_PROFILE}, self.root)), patch.object(
            client, "execute", return_value=result
        ), patch.object(client.sys, "stdout", output):
            self.assertEqual(client.main(["--check", "--json"]), 0)
        self.assertEqual(json.loads(output.getvalue()), result)

    def test_existing_install_uses_authenticated_original_release_not_new_channel(self):
        statement, modules, args, imported = self.execution(action="install")
        original = "b" * 40
        root = self.root / "installed"
        root.mkdir()
        recovery = MagicMock()
        recovery.identity.return_value = ({"commit": original}, {}, {})
        recovery.resume.return_value = {"status": "ready-https", "commit": original}
        imported["install_recovery"] = recovery
        original_manifest = {"commit": original}
        imported["distribution"].verify_bundle.side_effect = [
            {"commit": self.commit, "registryImages": statement["registryImages"]},
            original_manifest,
        ]
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__), patch.object(
            client.sys.stdin, "isatty", return_value=True
        ), patch.object(client, "verified_release", return_value=({"commit": original}, self.root)) as verify:
            result = client.execute(statement, modules, self.stage / "release.zip", args)
        self.assertEqual(verify.call_args.args[1], original)
        recovery.resume.assert_called_once_with({"commit": original}, original_manifest, args.domain)
        self.assertEqual(result["commit"], original)
        imported["install_session"].install.assert_not_called()
        imported["apply_engine"].apply.assert_not_called()

    def test_missing_local_marker_never_auto_authorizes_host(self):
        statement, modules, args, imported = self.execution(action="install", lab=True)
        imported["apply_engine"].check_lab_marker.side_effect = client.InstallError("missing lab marker")
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__), patch.object(
            client.os, "geteuid", return_value=0
        ):
            with self.assertRaises(client.InstallError):
                client.execute(statement, modules, self.stage / "release.zip", args)
        self.assertFalse((self.root / "marker").exists())
        imported["apply_engine"].apply.assert_not_called()

    def test_confirmed_lab_install_hands_off_to_existing_guarded_executor(self):
        statement, modules, args, imported = self.execution(action="install", lab=True)
        states = []
        imported["workflow"].build_workflow.side_effect = lambda options: states.append(options.prepare) or {
            "changesApplied": False
        }
        imported["apply_engine"].apply.return_value = {"status": "ready-local", "ingress": "not-configured"}
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__), patch.object(
            client.os, "geteuid", return_value=0
        ), patch.object(client.sys.stdin, "isatty", return_value=True), patch.object(
            builtins, "input", return_value="y"
        ):
            result = client.execute(statement, modules, self.stage / "release.zip", args)
        self.assertEqual(states, [False, True])
        self.assertEqual(result["status"], "ready-local")
        imported["apply_engine"].check_lab_marker.assert_called_once()
        imported["apply_engine"].apply.assert_called_once()


if __name__ == "__main__":
    unittest.main()
