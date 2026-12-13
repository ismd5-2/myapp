"""Phase 13: real ephemeral Ed25519 signatures, synthetic lab evidence, no host access."""
from __future__ import annotations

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
import certification_matrix as matrix  # noqa: E402


def cmd(*argv):
    proc = subprocess.run(argv, capture_output=True, timeout=10, check=False)
    if proc.returncode:
        raise AssertionError(proc.stderr.decode(errors="replace"))
    return proc.stdout


class MatrixEvidenceTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="qit-phase13-matrix-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.packet = self.root / "packet"
        self.packet.mkdir(mode=0o700)
        self.key = self.root / "private-key.pem"
        cmd("openssl", "genpkey", "-algorithm", "Ed25519", "-out", str(self.key))
        cmd("openssl", "pkey", "-in", str(self.key), "-pubout", "-out", str(self.packet / "reviewer-public.pem"))
        self.pin = hashlib.sha256(matrix.run_openssl([
            "pkey", "-pubin", "-in", str(self.packet / "reviewer-public.pem"), "-outform", "DER"])).hexdigest()
        self.commit = "a" * 40
        self.manifest = {
            "schemaVersion": 1, "kind": "ismd5-phase13-lab-evidence-v1",
            "repository": matrix.REPO, "project": matrix.PROJECT,
            "commit": self.commit, "synthetic": False,
            "productionCertified": False, "readyToDeploy": False,
            "cases": [],
        }
        for i, slug in enumerate(matrix.required_cases()):
            prefix, ingress = slug.rsplit("-", 1)
            os_id, version = prefix.split("-", 1)
            if os_id == "almalinux":
                version = "9.8"
            domain = f"lab{i}.example.org"
            report = {"schemaVersion": 1, "phase": "isolated-lab-acceptance",
                      "status": "pass", "domain": domain, "commit": self.commit,
                      "project": matrix.PROJECT, "hostServicesChanged": False,
                      "productionCertified": False,
                      "checks": [{"name": key, "status": "pass"} for key in sorted(matrix.SERVICES)],
                      "pending": ["backup-restore-drill", "nginx-effective-config-validation", "signed-release-provenance"]}
            folder = self.packet / "logs" / slug
            folder.mkdir(parents=True)
            sample = (json.dumps(report, sort_keys=True) + "\n").encode()
            (folder / "phase5.json").write_bytes(sample)
            gates = {}
            for check in matrix.CHECKS:
                data = f"REVIEWER-ASSERTION: {slug} {check} pass; read-only fixture evidence\n".encode()
                (folder / (check + ".txt")).write_bytes(data)
                gates[check] = {"status": "pass", "sha256": hashlib.sha256(data).hexdigest()}
            self.manifest["cases"].append({
                "case": slug, "os": os_id, "version": version,
                "ingress": ingress, "selinux": "Enforcing" if os_id == "almalinux" else "not-installed",
                "arch": "x86_64", "hostFingerprint": f"{i+1:064x}",
                "domain": domain, "labMarkerVerified": True,
                "fleetResourcesDetected": False, "checks": gates,
                "phase5": {"sha256": hashlib.sha256(sample).hexdigest()},
            })
        self.sign()

    def sign(self):
        (self.packet / "attestation.json").write_bytes(matrix.canonical(self.manifest))
        cmd("openssl", "pkeyutl", "-sign", "-inkey", str(self.key), "-rawin",
            "-in", str(self.packet / "attestation.json"), "-out", str(self.packet / "attestation.sig"))

    def audit(self):
        return matrix.verify_evidence(self.packet, self.commit, self.pin)

    def assert_rejected(self):
        with self.assertRaises(matrix.MatrixError):
            self.audit()

    def test_matrix_plan_describes_twelve_cases_and_never_deploys(self):
        plan = matrix.matrix_plan(self.commit)
        self.assertEqual(len(plan["requiredCases"]), 12)
        self.assertFalse(plan["readyToDeploy"])
        self.assertFalse(plan["productionCertified"])
        self.assertEqual(plan["almalinuxSelinux"], "Enforcing")

    def test_valid_signed_case_matrix_only_permits_independent_review(self):
        audit = self.audit()
        self.assertTrue(audit["publisherSignatureVerified"])
        self.assertEqual(audit["scenarios"], 12)
        self.assertFalse(audit["realHostExecutionPerformed"])
        self.assertFalse(audit["productionCertified"])
        self.assertTrue(audit["manualAcceptanceRequired"])

    def test_missing_case(self):
        self.manifest["cases"].pop()
        self.sign()
        self.assert_rejected()

    def test_extra_duplicate_case(self):
        self.manifest["cases"][1]["case"] = self.manifest["cases"][0]["case"]
        self.sign()
        self.assert_rejected()

    def test_unsupported_version(self):
        self.manifest["cases"][0]["version"] = "20.04"
        self.sign()
        self.assert_rejected()

    def test_almalinux_must_keep_selinux_enforcing(self):
        self.manifest["cases"][-1]["selinux"] = "Permissive"
        self.sign()
        self.assert_rejected()

    def test_x86_64_only(self):
        self.manifest["cases"][0]["arch"] = "aarch64"
        self.sign()
        self.assert_rejected()

    def test_fleet_resources_must_not_be_present(self):
        self.manifest["cases"][0]["fleetResourcesDetected"] = True
        self.sign()
        self.assert_rejected()

    def test_distinct_lab_host_per_case(self):
        self.manifest["cases"][1]["hostFingerprint"] = self.manifest["cases"][0]["hostFingerprint"]
        self.sign()
        self.assert_rejected()

    def test_prod_host_or_mock_flag_cannot_be_proven(self):
        self.manifest["synthetic"] = True
        self.sign()
        self.assert_rejected()

    def test_no_unconditional_deploy_eligibility(self):
        self.manifest["readyToDeploy"] = True
        self.sign()
        self.assert_rejected()

    def test_lab_authorization_marker_is_required(self):
        self.manifest["cases"][0]["labMarkerVerified"] = False
        self.sign()
        self.assert_rejected()

    def test_missing_backup_restore_evidence_is_blocked(self):
        self.manifest["cases"][0]["checks"].pop("restore-data-integrity")
        self.sign()
        self.assert_rejected()

    def test_pending_gate_cannot_pass(self):
        self.manifest["cases"][0]["checks"]["nginx-effective"]["status"] = "pending"
        self.sign()
        self.assert_rejected()

    def test_modified_log_is_detected(self):
        slug = self.manifest["cases"][0]["case"]
        (self.packet / "logs" / slug / "tls-verified.txt").write_text("FORGED")
        self.assert_rejected()

    def test_extra_log_is_rejected(self):
        (self.packet / "logs" / self.manifest["cases"][0]["case"] / "extra.log").write_text("unapproved")
        self.assert_rejected()

    def test_symlinked_log_is_rejected(self):
        slug = self.manifest["cases"][0]["case"]
        log = self.packet / "logs" / slug / "readiness.txt"
        text = log.read_bytes()
        log.unlink()
        (self.root / "external.txt").write_bytes(text)
        log.symlink_to(self.root / "external.txt")
        self.assert_rejected()

    def test_incorrect_independent_key_pin_is_blocked(self):
        with self.assertRaises(matrix.MatrixError):
            matrix.verify_evidence(self.packet, self.commit, "0" * 64)

    def test_tampered_signature_is_blocked(self):
        (self.packet / "attestation.sig").write_bytes(b"f" * 64)
        self.assert_rejected()

    def test_changed_commit_is_blocked(self):
        with self.assertRaises(matrix.MatrixError):
            matrix.verify_evidence(self.packet, "f" * 40, self.pin)

    def test_noncanonical_attestation_is_blocked(self):
        (self.packet / "attestation.json").write_text(json.dumps(self.manifest, indent=4))
        self.assert_rejected()

    def test_phase5_missing_https_static_checks_is_blocked(self):
        slug = self.manifest["cases"][0]["case"]
        f = self.packet / "logs" / slug / "phase5.json"
        body = json.loads(f.read_text())
        body["checks"] = [x for x in body["checks"] if x["name"] != "public-https"]
        b = (json.dumps(body, sort_keys=True) + "\n").encode()
        f.write_bytes(b)
        self.manifest["cases"][0]["phase5"]["sha256"] = hashlib.sha256(b).hexdigest()
        self.sign()
        self.assert_rejected()

    def test_phase5_blocked_despite_valid_signature_is_blocked(self):
        slug = self.manifest["cases"][0]["case"]
        f = self.packet / "logs" / slug / "phase5.json"
        body = json.loads(f.read_text())
        body["status"] = "blocked"
        b = (json.dumps(body, sort_keys=True) + "\n").encode()
        f.write_bytes(b)
        self.manifest["cases"][0]["phase5"]["sha256"] = hashlib.sha256(b).hexdigest()
        self.sign()
        self.assert_rejected()

    def test_wrong_signed_case_domain_is_blocked(self):
        self.manifest["cases"][0]["domain"] = "wrong.example.org"
        self.sign()
        self.assert_rejected()

    def test_unapproved_issuer_file_is_rejected(self):
        (self.packet / "private-key.pem").write_text("NO PRIVATE KEY SHOULD BE PACKAGED")
        self.assert_rejected()

    def test_command_line_plan_does_not_change_files(self):
        script = Path(matrix.__file__).resolve()
        proc = subprocess.run([sys.executable, str(script), "--plan", "--commit", self.commit,
                               "--json"], capture_output=True, text=True, timeout=10)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(json.loads(proc.stdout)["requiredCases"], list(matrix.required_cases()))

    def test_cli_rejects_apply_and_production_certificate(self):
        script = Path(matrix.__file__).resolve()
        for option in ("--apply", "--publish", "--certify-production"):
            proc = subprocess.run([sys.executable, str(script), "--plan", "--commit", self.commit,
                                   option], capture_output=True, timeout=10)
            self.assertNotEqual(proc.returncode, 0)

    def test_invalid_root_permissions_is_rejected(self):
        self.packet.chmod(0o777)
        self.addCleanup(lambda: self.packet.chmod(0o700))
        self.assert_rejected()

    def test_signature_without_source_file_is_rejected(self):
        (self.packet / "reviewer-public.pem").unlink()
        self.assert_rejected()


if __name__ == "__main__":
    unittest.main()
