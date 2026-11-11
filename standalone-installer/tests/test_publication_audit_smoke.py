"""Isolated Phase 12 guard tests: mock prior-phase crypto and external registry only."""
import json
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
prior = types.ModuleType("release_publisher")
prior.KIND = "quangit-standalone-publisher-v2"
prior.PublisherError = type("PublisherError", (Exception,), {})
prior.rc = types.SimpleNamespace(ReleaseError=type("ReleaseError", (Exception,), {}))
prior.oci = types.SimpleNamespace(ReleaseGateError=type("ReleaseGateError", (Exception,), {}))
prior.verify = lambda *a, **kw: None
with patch.dict(sys.modules, {"release_publisher": prior}):
    import publication_audit as gate

class PublicationAuditSmoke(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="qit-publication-audit-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.sealed = self.root / "sealed"
        self.sealed.mkdir()
        self.commit = "a" * 40
        self.pin = "b" * 64
        self.images = {
            "app": gate.APP_REPO + "@sha256:" + "a" * 64,
            "mongodb": "docker.io/library/mongo@sha256:" + "b" * 64,
            "redis": "docker.io/library/redis@sha256:" + "c" * 64,
        }
        self.stmt = {
            "schemaVersion": 2,
            "kind": prior.KIND,
            "repository": "isbase64/myapp",
            "commit": self.commit,
            "registryImages": self.images,
        }
        self.write_statement()
        (self.sealed / "SHA256SUMS").write_text("a" * 64 + "  release.zip\n")
        self.report = {"publisherSignatureVerified": True, "publisherPublicKeyPinMatched": True,
                       "registryAttestationReverified": False, "readyForPublicRelease": False,
                       "productionCertified": False, "published": False, "commit": self.commit,
                       "zipSha256": "f" * 64, "version": "1.69.7"}
    def write_statement(self):
        (self.sealed / "statement.json").write_text(json.dumps(self.stmt))
    def verified(self, *args, **kw):
        return {**self.report, "registryAttestationReverified": bool(kw.get("require_oci"))}
    def test_offline_never_contacts_registry(self):
        with patch.object(gate.publisher, "verify", side_effect=self.verified) as proof, \
             patch.object(gate, "verify_registry_image") as registry:
            result = gate.audit(self.sealed, self.root, self.commit, self.pin, online=False)
        self.assertTrue(result["publisherSignatureVerified"])
        self.assertFalse(result["readyForPublicRelease"])
        proof.assert_called_once()
        registry.assert_not_called()
    def test_online_rechecks_app_attestation_and_three_images(self):
        with patch.object(gate.publisher, "verify", side_effect=self.verified) as proof, \
             patch.object(gate, "verify_registry_image", return_value={"repositoryDigestMatched": True}) as registry:
            result = gate.audit(self.sealed, self.root, self.commit, self.pin, online=True)
        self.assertEqual(registry.call_count, 3)
        self.assertTrue(proof.call_args.kwargs["require_oci"])
        self.assertTrue(result["registryDigestsVerified"])
        self.assertFalse(result["mongoPublisherProvenanceVerified"])
        self.assertFalse(result["readyToDeploy"])
    def test_missing_attestation_blocks_before_registry(self):
        with patch.object(gate.publisher, "verify", return_value=self.report), \
             patch.object(gate, "verify_registry_image") as registry:
            with self.assertRaises(gate.PublicationAuditError):
                gate.audit(self.sealed, self.root, self.commit, self.pin, online=True)
            registry.assert_not_called()
    def test_forged_publisher_result_blocks(self):
        with patch.object(gate.publisher, "verify", return_value={**self.report, "publisherSignatureVerified": False}):
            with self.assertRaises(gate.PublicationAuditError):
                gate.audit(self.sealed, self.root, self.commit, self.pin, online=False)
    def test_foreign_registry_and_mutable_tag_rejected(self):
        for ref in ("quay.io/mongo@sha256:" + "b" * 64, "docker.io/library/mongo:latest"):
            with self.subTest(ref=ref):
                self.stmt["registryImages"] = dict(self.images, mongodb=ref)
                with self.assertRaises(gate.PublicationAuditError):
                    gate.validate_images(self.stmt, self.commit)
    def test_registry_digest_mismatch_blocks(self):
        with patch.object(gate, "run_readonly", return_value=("sha256:" + "0" * 64).encode()):
            with self.assertRaises(gate.PublicationAuditError):
                gate.verify_registry_image("app", self.images["app"])
    def test_wrong_architecture_blocks(self):
        def verify(argv, timeout=75):
            return ("sha256:" + "a" * 64).encode() if argv[1] == "digest" else b'{"os":"linux","architecture":"arm64"}'
        with patch.object(gate, "run_readonly", side_effect=verify):
            with self.assertRaises(gate.PublicationAuditError):
                gate.verify_registry_image("app", self.images["app"])
    def test_registry_success_uses_read_only_commands(self):
        def verify(argv, timeout=75):
            return ("sha256:" + "a" * 64).encode() if argv[1] == "digest" else b'{"os":"linux","architecture":"amd64"}'
        with patch.object(gate, "run_readonly", side_effect=verify) as check:
            result = gate.verify_registry_image("app", self.images["app"])
        self.assertTrue(result["linuxAmd64Present"])
        self.assertEqual(check.call_args_list[1].args[0][1:3], ["config", "--platform=linux/amd64"])
    def test_private_receipt_never_overwrites(self):
        target = self.root / "audit.json"
        gate.publish_audit_receipt({"status": "review-only"}, target)
        self.assertEqual(target.stat().st_mode & 0o777, 0o600)
        with self.assertRaises(gate.PublicationAuditError):
            gate.publish_audit_receipt({"status": "wrong"}, target)
    def test_untrusted_parent_refused(self):
        parent = self.root / "public"
        parent.mkdir()
        parent.chmod(0o777)
        with self.assertRaises(gate.PublicationAuditError):
            gate.publish_audit_receipt({"x": 1}, parent / "audit.json")

if __name__ == "__main__":
    unittest.main()
