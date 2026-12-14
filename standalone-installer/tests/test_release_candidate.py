"""Real Ed25519 cryptographic fixtures, and ZIP/source mismatch fail-closed checks.

No Docker, registry access, network, GitHub, VPS or production actions occur.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
import release_candidate as rc  # noqa: E402


def command(*argv, cwd=None):
    proc = subprocess.run(argv, cwd=cwd, capture_output=True, check=False)
    if proc.returncode:
        raise AssertionError(f"Command {argv[0]} failed: {proc.stderr.decode(errors='replace')}")
    return proc.stdout


class ReleaseCandidateTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="qit-release-candidate-")
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.source = self.base / "source"
        self.source.mkdir()
        (self.source / "Dockerfile").write_text("FROM node:22-alpine\n", encoding="utf-8")
        (self.source / "package-lock.json").write_text('{"lockfileVersion":3}\n', encoding="utf-8")
        command("git", "init", "-q", str(self.source))
        command(
            "git", "-C", str(self.source), "remote", "add", "origin", "https://github.com/example-dev/widget.git"
        )
        command("git", "-C", str(self.source), "add", ".")
        command("git", "-C", str(self.source), "-c", "user.name=Fixture",
                "-c", "user.email=fixture@example.test", "commit", "-qm", "Original checkout")
        self.commit = command("git", "-C", str(self.source), "rev-parse", "HEAD").decode().strip()
        self.images = {
            "app": "ghcr.io/example/ismd5@sha256:" + "a" * 64,
            "mongodb": "docker.io/library/mongo@sha256:" + "b" * 64,
            "redis": "docker.io/library/redis@sha256:" + "c" * 64
        }
        self.zip = self.base / "release.zip"
        self.payload = b"ismd5 installer fixture, no executable code\n"
        self.create_zip()
        self.private = self.base / "private.pem"
        self.public = self.base / "public.pem"
        self.signature = self.base / "statement.sig"
        command("openssl", "genpkey", "-algorithm", "Ed25519", "-out", str(self.private))
        command("openssl", "pkey", "-in", str(self.private), "-pubout", "-out", str(self.public))
        self.key_hash = rc.sha_bytes(rc.public_key_der(self.public))

    def create_zip(self, *, images=None, payload=None, manifest_extra=None):
        payload = self.payload if payload is None else payload
        images = self.images if images is None else images
        manifest = {"schemaVersion": 1, "version": "1.69.7", "commit": self.commit,
                    "files": {"payload/standalone-installer/install.sh": {
                        "sha256": hashlib.sha256(payload).hexdigest(), "bytes": len(payload)}},
                    "images": {}, "registryImages": images}
        if manifest_extra:
            manifest.update(manifest_extra)
        with zipfile.ZipFile(self.zip, "w") as archive:
            archive.writestr("manifest.json", json.dumps(manifest))
            archive.writestr("payload/standalone-installer/install.sh", payload)

    def prepare(self):
        target = self.base / "candidate"
        report = rc.prepare(self.zip, self.source, "example-dev/widget", self.commit, target)
        self.assertTrue(report["prepared"])
        self.assertFalse(report["readyToDeploy"])
        return target

    def sign(self, statement):
        command("openssl", "pkeyutl", "-sign", "-inkey", str(self.private), "-rawin",
                "-in", str(statement), "-out", str(self.signature))

    def verify(self, statement):
        return rc.verify(
            self.zip,
            self.source,
            "example-dev/widget",
            self.commit,
            statement,
            self.signature,
            self.public,
            self.key_hash,
        )

    def test_01_prepare_is_unsigned_and_never_deployable(self):
        folder = self.prepare()
        self.assertEqual((folder / "statement.json").stat().st_mode & 0o777, 0o600)
        statement = json.loads((folder / "statement.json").read_text())
        self.assertFalse(statement["claims"]["ciBuildVerified"])
        self.assertEqual(statement["commit"], self.commit)
        self.assertEqual(set(statement["registryImages"]), set(rc.IMAGES))
        self.assertEqual(set(statement["sourceChecksums"]), set(rc.SOURCES))
        self.assertFalse((folder / "statement.sig").exists())

    def test_02_real_ed25519_signature_verifies_but_not_production(self):
        statement = self.prepare() / "statement.json"
        self.sign(statement)
        result = self.verify(statement)
        self.assertTrue(result["publisherSignatureVerified"])
        self.assertTrue(result["trustedPublisherKeyMatched"])
        self.assertFalse(result["ciImageBuildProvenanceVerified"])
        self.assertFalse(result["registryAvailabilityVerified"])
        self.assertFalse(result["readyToDeploy"])
        self.assertFalse(result["hostServicesChanged"])

    def test_03_tampered_signature_is_rejected(self):
        statement = self.prepare() / "statement.json"
        self.sign(statement)
        raw = bytearray(self.signature.read_bytes())
        raw[12] ^= 0xFF
        self.signature.write_bytes(raw)
        with self.assertRaises(rc.ReleaseError):
            self.verify(statement)

    def test_04_wrong_independent_public_key_pin_fails(self):
        statement = self.prepare() / "statement.json"
        self.sign(statement)
        with self.assertRaisesRegex(rc.ReleaseError, "does not match trust pin"):
            rc.verify(
                self.zip,
                self.source,
                "example-dev/widget",
                self.commit,
                statement,
                self.signature,
                self.public,
                "0" * 64,
            )

    def test_05_wrong_publisher_key_fails(self):
        statement = self.prepare() / "statement.json"
        self.sign(statement)
        foreign = self.base / "foreign.pem"
        pub = self.base / "foreign-public.pem"
        command("openssl", "genpkey", "-algorithm", "Ed25519", "-out", str(foreign))
        command("openssl", "pkey", "-in", str(foreign), "-pubout", "-out", str(pub))
        with self.assertRaises(rc.ReleaseError):
            rc.verify(
                self.zip,
                self.source,
                "example-dev/widget",
                self.commit,
                statement,
                self.signature,
                pub,
                rc.sha_bytes(rc.public_key_der(pub)),
            )

    def test_06_tampered_statement_cannot_be_accepted_even_with_old_signature(self):
        statement = self.prepare() / "statement.json"
        self.sign(statement)
        raw = statement.read_bytes().replace(b'"version":"1.69.7"', b'"version":"1.69.8"')
        statement.write_bytes(raw)
        with self.assertRaisesRegex(rc.ReleaseError, "differs"):
            self.verify(statement)

    def test_07_zip_changed_after_signature_is_rejected(self):
        statement = self.prepare() / "statement.json"
        self.sign(statement)
        self.create_zip(payload=b"modified but self-consistent fixture\n")
        with self.assertRaisesRegex(rc.ReleaseError, "differs"):
            self.verify(statement)

    def test_08_git_dirty_source_rejected_before_signing(self):
        (self.source / "Dockerfile").write_text("FROM changed:latest\n")
        with self.assertRaisesRegex(rc.ReleaseError, "dirty"):
            self.prepare()

    def test_09_wrong_commit_rejected(self):
        with self.assertRaises(rc.ReleaseError):
            rc.prepare(self.zip, self.source, "example-dev/widget", "f" * 40, self.base / "candidate")

    def test_10_mutable_registry_ref_rejected(self):
        images = {**self.images, "app": "ghcr.io/example/ismd5:latest"}
        self.create_zip(images=images)
        with self.assertRaisesRegex(rc.ReleaseError, "immutable"):
            self.prepare()

    def test_11_missing_registry_image_rejected(self):
        images = {**self.images}
        del images["redis"]
        self.create_zip(images=images)
        with self.assertRaisesRegex(rc.ReleaseError, "Three registry"):
            self.prepare()

    def test_12_corrupt_zip_payload_rejected(self):
        manifest = {"schemaVersion": 1, "version": "1.69.7", "commit": self.commit,
                    "files": {"payload/standalone-installer/install.sh": {
                        "sha256": "a" * 64, "bytes": len(self.payload)}},
                    "registryImages": self.images, "images": {}}
        with zipfile.ZipFile(self.zip, "w") as archive:
            archive.writestr("manifest.json", json.dumps(manifest))
            archive.writestr("payload/standalone-installer/install.sh", self.payload)
        with self.assertRaisesRegex(rc.ReleaseError, "checksum"):
            self.prepare()

    def test_13_zip_slip_rejected(self):
        with zipfile.ZipFile(self.zip, "w") as archive:
            archive.writestr("manifest.json", "{}")
            archive.writestr("payload/../escape", "hi")
        with self.assertRaises(rc.ReleaseError):
            self.prepare()

    def test_14_output_overwrite_rejected(self):
        self.prepare()
        with self.assertRaisesRegex(rc.ReleaseError, "new non-symlink"):
            self.prepare()

    def test_15_unsupported_key_algorithm_rejected(self):
        rsa = self.base / "rsa-private.pem"
        rsa_pub = self.base / "rsa-pub.pem"
        command("openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", str(rsa))
        command("openssl", "pkey", "-in", str(rsa), "-pubout", "-out", str(rsa_pub))
        with self.assertRaisesRegex(rc.ReleaseError, "Ed25519"):
            rc.public_key_der(rsa_pub)

    def test_16_noncanonical_signed_json_rejected(self):
        statement = self.prepare() / "statement.json"
        data = json.loads(statement.read_text())
        statement.write_text(json.dumps(data, indent=2))
        self.sign(statement)
        with self.assertRaisesRegex(rc.ReleaseError, "differs"):
            self.verify(statement)

    def test_17_unsigned_candidate_cannot_be_verified(self):
        statement = self.prepare() / "statement.json"
        with self.assertRaises((rc.ReleaseError, OSError)):
            self.verify(statement)

    def test_18_cli_rejects_apply_or_publish(self):
        result = subprocess.run([sys.executable, str(HERE / "release_candidate.py"), "--apply"],
                                capture_output=True, timeout=10)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.base / "candidate").exists())

    def test_19_spoofed_repository_identity_rejected(self):
        with self.assertRaisesRegex(rc.ReleaseError, "OWNER/REPO"):
            rc.prepare(self.zip, self.source, "../../evil", self.commit, self.base / "candidate")

    def test_21_wrong_git_origin_rejected(self):
        command("git", "-C", str(self.source), "remote", "set-url", "origin", "https://github.com/evil/fake.git")
        with self.assertRaisesRegex(rc.ReleaseError, "origin"):
            self.prepare()

    def test_20_symlinked_input_rejected(self):
        indirect = self.base / "link.zip"
        indirect.symlink_to(self.zip)
        with self.assertRaisesRegex(rc.ReleaseError, "non-symlink"):
            rc.prepare(indirect, self.source, "example-dev/widget", self.commit, self.base / "candidate")


if __name__ == "__main__":
    unittest.main()
