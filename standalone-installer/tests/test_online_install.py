"""Real Ed25519, bounded ZIPs and fail-closed public transport; no host apply."""
import argparse
import builtins
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch
import zipfile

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
        subprocess.run(["openssl", "genpkey", "-algorithm", "Ed25519", "-out", str(key)], check=True, capture_output=True)
        self.public = subprocess.check_output(["openssl", "pkey", "-in", str(key), "-pubout"])
        public_file = self.root / "public.pem"
        public_file.write_bytes(self.public)
        der = subprocess.check_output(["openssl", "pkey", "-pubin", "-in", str(public_file), "-outform", "DER"])
        self.pin = hashlib.sha256(der).hexdigest()
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as output:
            output.writestr("manifest.json", "{}")
            output.writestr("payload/standalone-installer/install.sh", "#!/bin/bash\n")
        self.archive = archive.getvalue()
        self.receipt = b'{}'
        self.statement = {"schemaVersion": 2, "kind": "quangit-standalone-publisher-v2",
            "repository": "issha-1/myapp", "commit": self.commit,
            "zipSha256": hashlib.sha256(self.archive).hexdigest(),
            "imageReceiptSha256": hashlib.sha256(self.receipt).hexdigest()}
        self.statement["registryImages"] = {"app": "ghcr.io/issha-1/quangit-standalone@sha256:" + "a" * 64,
            "mongodb": "docker.io/library/mongo@sha256:" + "b" * 64, "redis": "docker.io/library/redis@sha256:" + "c" * 64}
        with zipfile.ZipFile(io.BytesIO(self.archive)) as bundle:
            self.statement["zipManifestSha256"] = hashlib.sha256(bundle.read("manifest.json")).hexdigest()
        self.statement["sourceChecksums"] = {}
        statement = self.root / "statement.json"
        statement.write_text(json.dumps(self.statement))
        signature = self.root / "publisher.sig"
        subprocess.run(["openssl", "pkeyutl", "-sign", "-inkey", str(key), "-rawin", "-in", str(statement), "-out", str(signature)], check=True, capture_output=True)
        self.files = {"latest.json": json.dumps({"schemaVersion": 1, "status": "ready", "commit": self.commit}).encode(),
                      "statement.json": statement.read_bytes(), "publisher-public.pem": self.public,
                      "publisher.sig": signature.read_bytes(), "release.zip": self.archive,
                      "image-receipt.json": self.receipt}

    def fetch(self, relative, destination, limit):
        value = self.files[relative.rsplit("/", 1)[-1]]
        if len(value) > limit:
            raise client.InstallError("too large")
        destination.write_bytes(value)

    def verify(self):
        with patch.object(client, "fetch", side_effect=self.fetch), patch.object(client, "TRUSTED_PUBLISHER_KEY_SHA256", self.pin):
            return client.verified_release(self.stage)

    def test_real_signature_and_matching_bundle_before_payload_import(self):
        with patch.object(client.importlib, "import_module") as imported:
            statement, modules = self.verify()
            imported.assert_not_called()
        self.assertEqual(statement["commit"], self.commit)
        self.assertTrue((modules / "install.sh").is_file())

    def test_unavailable_channel_never_executes_or_changes_host(self):
        self.files["latest.json"] = b'{"schemaVersion":1,"status":"unavailable"}'
        with patch.object(client, "fetch", side_effect=self.fetch), patch.object(client, "execute") as execute:
            self.assertEqual(client.main(["--check"]), 3)
            execute.assert_not_called()

    def test_channel_cannot_supply_its_own_trusted_key(self):
        self.files["latest.json"] = json.dumps({"schemaVersion": 1, "status": "ready", "commit": self.commit,
                                                "trustedKeySha256": self.pin}).encode()
        with patch.object(client, "fetch", side_effect=self.fetch), patch.object(client, "TRUSTED_PUBLISHER_KEY_SHA256", ""):
            with self.assertRaises(client.InstallError):
                client.verified_release(self.stage)
        self.assertFalse((self.stage / "release.zip").exists())

    def test_wrong_pin_stops_before_archive(self):
        self.pin = "f" * 64
        with self.assertRaises(client.InstallError):
            self.verify()
        self.assertFalse((self.stage / "release.zip").exists())

    def test_changed_signed_statement_rejected_before_archive(self):
        self.files["statement.json"] += b' '
        with self.assertRaises(client.InstallError):
            self.verify()
        self.assertFalse((self.stage / "release.zip").exists())

    def test_changed_zip_rejected_before_extraction(self):
        self.files["release.zip"] += b'changed'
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
        self.files["publisher.sig"] = subprocess.check_output(["openssl", "pkeyutl", "-sign", "-inkey", str(self.root / "private.pem"), "-rawin", "-in", str(p)])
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
        self.assertIsNone(client.NoRedirect().redirect_request(None, None, 302, "", {}, "https://other.example"))

    def execution(self, *, action="check", lab=False):
        statement, modules = self.verify()
        imported = {name: MagicMock() for name in ("distribution", "release_publisher", "publication_audit", "workflow", "apply_engine")}
        imported["distribution"].verify_bundle.return_value = {"commit": self.commit, "registryImages": statement["registryImages"]}
        imported["publication_audit"].validate_images.return_value = statement["registryImages"]
        imported["workflow"].build_workflow.return_value = {"changesApplied": False}
        imported["apply_engine"].lab_paths.return_value = (None, None, self.root / "marker", False)
        args = argparse.Namespace(check=action == "check", dry_run=action == "dry-run", domain="lab.example.com", experimental_lab=lab)
        return statement, modules, args, imported

    def test_check_reverifies_real_oci_boundary_and_never_calls_apply(self):
        statement, modules, args, imported = self.execution()
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__):
            result = client.execute(statement, modules, self.stage / "release.zip", args)
        self.assertFalse(result["changesApplied"])
        imported["release_publisher"].validated_receipt.assert_called_once()
        imported["release_publisher"].verify_oci.assert_called_once_with(statement)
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

    def test_dry_run_never_applies(self):
        statement, modules, args, imported = self.execution(action="dry-run")
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__):
            client.execute(statement, modules, self.stage / "release.zip", args)
        imported["workflow"].build_workflow.assert_called_once()
        imported["apply_engine"].apply.assert_not_called()

    def test_install_without_explicit_lab_opt_in_stops(self):
        statement, modules, args, imported = self.execution(action="install")
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__):
            with self.assertRaises(client.InstallError):
                client.execute(statement, modules, self.stage / "release.zip", args)
        imported["apply_engine"].apply.assert_not_called()

    def test_missing_local_marker_never_auto_authorizes_host(self):
        statement, modules, args, imported = self.execution(action="install", lab=True)
        imported["apply_engine"].check_lab_marker.side_effect = client.InstallError("missing lab marker")
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__), patch.object(client.os, "geteuid", return_value=0):
            with self.assertRaises(client.InstallError):
                client.execute(statement, modules, self.stage / "release.zip", args)
        self.assertFalse((self.root / "marker").exists())
        imported["apply_engine"].apply.assert_not_called()

    def test_confirmed_lab_install_hands_off_to_existing_guarded_executor(self):
        statement, modules, args, imported = self.execution(action="install", lab=True)
        states = []
        imported["workflow"].build_workflow.side_effect = lambda options: states.append(options.prepare) or {"changesApplied": False}
        imported["apply_engine"].apply.return_value = {"status": "ready-local", "ingress": "not-configured"}
        with patch.object(client.importlib, "import_module", side_effect=imported.__getitem__), patch.object(client.os, "geteuid", return_value=0), patch.object(client.sys.stdin, "isatty", return_value=True), patch.object(builtins, "input", return_value="INSTALL-STANDALONE:lab.example.com:" + self.commit):
            result = client.execute(statement, modules, self.stage / "release.zip", args)
        self.assertEqual(states, [False, True])
        self.assertEqual(result["status"], "ready-local")
        imported["apply_engine"].check_lab_marker.assert_called_once()
        imported["apply_engine"].apply.assert_called_once()


if __name__ == "__main__":
    unittest.main()
