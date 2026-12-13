"""Actual Ed25519 approval signatures; no registry or remote host access."""

import base64
import copy
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import publication_permit as permit


class PublicationPermitTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.key = self.root / "private.pem"
        subprocess.run(
            ["openssl", "genpkey", "-algorithm", "Ed25519", "-out", str(self.key)],
            capture_output=True,
            check=True,
        )
        self.public = subprocess.check_output(["openssl", "pkey", "-in", str(self.key), "-pubout"])
        p = self.root / "public.pem"
        p.write_bytes(self.public)
        self.pin = hashlib.sha256(
            subprocess.check_output(["openssl", "pkey", "-pubin", "-in", str(p), "-outform", "DER"])
        ).hexdigest()
        self.now = 1700000000
        self.inputs = (
            "a" * 40,
            "docker.io/library/node:22-alpine@sha256:" + "b" * 64,
            "docker.io/library/mongo@sha256:" + "c" * 64,
            "docker.io/library/redis@sha256:" + "d" * 64,
        )
        self.expected = permit.expected_inputs(*self.inputs)
        self.statement = permit.prepare(*self.inputs, now=self.now)

    def envelope(self, statement=None):
        statement = copy.deepcopy(self.statement if statement is None else statement)
        path = self.root / "statement.json"
        path.write_bytes(permit.canonical(statement))
        sig = subprocess.check_output(
            ["openssl", "pkeyutl", "-sign", "-inkey", str(self.key), "-rawin", "-in", str(path)]
        )
        return {
            "statement": statement,
            "signature": base64.b64encode(sig).decode(),
            "publicKey": self.public.decode(),
        }

    def verify(self, envelope):
        return permit.verify(envelope, self.expected, now=self.now, pin=self.pin)

    def test_real_pinned_signature_approves_only_exact_inputs(self):
        result = self.verify(self.envelope())
        self.assertTrue(result["publicationPermitVerified"])
        self.assertEqual(result["commit"], self.inputs[0])
        self.assertEqual(set(result), {"publicationPermitVerified", "commit", "expiresAt", "statementSha256"})

    def test_prior_slug_or_different_repository_id_cannot_reuse_a_real_signature(self):
        for key, value in (
            ("repository", "prior-org/widget"),
            ("repositoryId", "78102346"),
            ("repositoryId", 78102345),
        ):
            with self.subTest(key=key, value=value), self.assertRaises(permit.PermitError):
                self.verify(self.envelope({**self.statement, key: value}))

    def test_changed_nonce_invalidates_real_signature(self):
        envelope = self.envelope()
        envelope["statement"]["nonce"] = "f" * 32
        with self.assertRaises(permit.PermitError):
            self.verify(envelope)

    def test_changed_source_or_images_or_workflow_is_rejected_even_when_signed(self):
        for key, value in [
            ("commit", "f" * 40),
            ("baseImage", self.inputs[1][:-1] + "e"),
            ("mongodb", self.inputs[2][:-1] + "e"),
            ("redis", self.inputs[3][:-1] + "e"),
            ("repository", "fork/widget"),
            ("distributionHost", "lab.quangit.pro"),
            ("workflow", permit.WORKFLOW.replace("main", "other")),
        ]:
            statement = {**self.statement, key: value}
            with self.subTest(key=key), self.assertRaises(permit.PermitError):
                self.verify(self.envelope(statement))

    def test_expired_future_and_overlong_permits_are_blocked(self):
        for changed in [
            {"issuedAt": self.now - 3600, "expiresAt": self.now},
            {"issuedAt": self.now + 120, "expiresAt": self.now + 3600},
            {"expiresAt": self.now + permit.MAX_TTL + 1},
        ]:
            with self.subTest(changed=changed), self.assertRaises(permit.PermitError):
                self.verify(self.envelope({**self.statement, **changed}))

    def test_boolean_version_or_timestamps_are_not_integers(self):
        for key in ("schemaVersion", "issuedAt", "expiresAt"):
            with self.subTest(key=key), self.assertRaises(permit.PermitError):
                self.verify(self.envelope({**self.statement, key: True}))

    def test_unpinned_key_never_becomes_a_trust_anchor(self):
        with self.assertRaises(permit.PermitError):
            permit.verify(self.envelope(), self.expected, now=self.now, pin="0" * 64)

    def test_missing_extra_or_malformed_envelope_is_blocked(self):
        good = self.envelope()
        for value in (
            {},
            [],
            {**good, "extra": True},
            {**good, "signature": "not-base64"},
            {**good, "signature": base64.b64encode(b"short").decode()},
            {**good, "statement": {**self.statement, "extra": True}},
        ):
            with self.subTest(value=type(value).__name__), self.assertRaises(permit.PermitError):
                self.verify(value)

    def test_prepare_does_not_sign_and_rejects_mutable_refs(self):
        self.assertNotIn("signature", self.statement)
        self.assertLessEqual(self.statement["expiresAt"] - self.statement["issuedAt"], permit.MAX_TTL)
        with self.assertRaises(permit.PermitError):
            permit.prepare(self.inputs[0], "node:22-alpine", *self.inputs[2:])


if __name__ == "__main__":
    unittest.main()
