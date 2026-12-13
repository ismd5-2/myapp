"""Claim/CLI boundary fixtures. Live Fulcio/Rekor proof is a release-lane gate."""

import base64
import copy
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import online_install as client
import sigstore_predicate
import oci_release


class SigstoreProvenanceTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.binary = self.root / "cosign"
        self.binary.write_bytes(b"fixture-verifier")
        self.sha = "a" * 40
        self.checksums = {name: "b" * 64 for name in client.BUILD_SOURCES}
        self.artifact = self.root / "artifact"
        self.artifact.write_bytes(b"exact artifact")
        self.bundle = self.root / "bundle.json"
        self.payload = {
            "_type": "https://in-toto.io/Statement/v0.1",
            "predicateType": "https://slsa.dev/provenance/v1",
            "subject": [{"name": "artifact", "digest": {"sha256": client.sha(self.artifact)}}],
            "predicate": sigstore_predicate.predicate(self.sha, "installer-zip", self.checksums),
        }
        self.write()
        self.pin = patch.object(client, "COSIGN_SHA256", client.sha(self.binary))
        self.pin.start()
        self.addCleanup(self.pin.stop)

    def write(self, *, tlog=True):
        self.bundle.write_text(
            json.dumps(
                {
                    "dsseEnvelope": {"payload": base64.b64encode(json.dumps(self.payload).encode()).decode()},
                    "verificationMaterial": {"tlogEntries": [{}] if tlog else []},
                }
            )
        )

    def verify(self):
        return client.verify_sigstore_artifact(
            str(self.binary), self.artifact, self.bundle, self.sha, "installer-zip", self.checksums,
            repository=oci_release.REPO,
        )

    def test_cli_must_enforce_exact_identity_issuer_source_ref_and_trigger(self):
        with patch.object(client.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)) as run:
            self.verify()
        argv = run.call_args.args[0]
        for flag, expected in {
            "--certificate-identity": client.issuer_profile(oci_release.REPO)[0],
            "--certificate-oidc-issuer": "https://token.actions.githubusercontent.com",
            "--certificate-github-workflow-sha": self.sha,
            "--certificate-github-workflow-ref": "refs/heads/main",
            "--certificate-github-workflow-trigger": "workflow_dispatch",
            "--certificate-github-workflow-repository": oci_release.REPO,
            "--type": "slsaprovenance1",
        }.items():
            self.assertEqual(argv[argv.index(flag) + 1], expected)
        self.assertFalse(any(x.startswith("--insecure") or x == "--key" for x in argv))
        self.assertTrue(run.call_args.kwargs["check"])

    def test_failed_crypto_verification_never_trusts_payload_claims(self):
        with patch.object(
            client.subprocess, "run", side_effect=subprocess.CalledProcessError(1, ["cosign"])
        ), self.assertRaises(client.InstallError):
            self.verify()

    def test_cosign_standard_envelope_versions_and_unknown_type_rejection(self):
        # Upstream cosign v3.1.4's slsaprovenance1 fixture uses Statement/v0.1.
        for version in ("v0.1", "v1"):
            self.payload["_type"] = "https://in-toto.io/Statement/" + version
            self.write()
            with self.subTest(version=version), patch.object(
                client.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)
            ):
                self.verify()
        for value in (None, "https://in-toto.io/Statement/v999", "https://example.invalid"):
            self.payload["_type"] = value
            self.write()
            with self.subTest(value=value), patch.object(
                client.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)
            ), self.assertRaisesRegex(client.InstallError, "statement-type"):
                self.verify()

    def test_signed_wrong_source_purpose_runner_or_checksums_are_blocked(self):
        original = copy.deepcopy(self.payload)
        for key, value in [
            ("commit", "f" * 40),
            ("artifactKind", "app-manifest"),
            ("runnerEnvironment", "self-hosted"),
            ("repository", "fork/widget"),
            ("repository", "prior-org/widget"),
            ("repositoryId", "78102346"),
            ("repositoryId", 78102345),
            ("sourceChecksums", {}),
        ]:
            self.payload = copy.deepcopy(original)
            self.payload["predicate"]["buildDefinition"]["externalParameters"][key] = value
            self.write()
            with self.subTest(key=key), patch.object(
                client.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)
            ), self.assertRaises(client.InstallError):
                self.verify()

    def test_missing_transparency_evidence_or_wrong_subject_is_blocked(self):
        for tlog in (False, True):
            if tlog:
                self.payload["subject"][0]["digest"]["sha256"] = "0" * 64
            self.write(tlog=tlog)
            with patch.object(
                client.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)
            ), self.assertRaises(client.InstallError):
                self.verify()

    def test_changed_verifier_is_blocked_before_execution(self):
        self.binary.write_bytes(b"changed")
        with patch.object(client.subprocess, "run") as run, self.assertRaises(client.InstallError):
            self.verify()
        run.assert_not_called()

    def test_unknown_profile_cannot_select_a_weaker_verifier(self):
        statement = {
            "repository": client.REPOSITORY,
            "commit": self.sha,
            "registryImages": {
                "app": client.issuer_profile(client.REPOSITORY)[1] + "@sha256:" + client.sha(self.artifact)
            },
            "provenanceProfile": "unverified",
        }
        (self.root / "app-manifest.json").write_bytes(self.artifact.read_bytes())
        with patch.object(client, "cosign_verifier") as verifier, self.assertRaisesRegex(client.InstallError, "Unsupported signed provenance profile"):
            client.verify_portable_provenance(statement, self.root)
        verifier.assert_not_called()

    def test_build_checksum_contract_matches_the_release_gate(self):
        self.assertEqual(set(client.BUILD_SOURCES), set(oci_release.REQUIRED_SOURCES))

    def test_historical_issuer_is_verified_as_itself_without_relabeling(self):
        repository = "previous-team/widget"
        signer, image = client.issuer_profile(repository)
        definition = self.payload["predicate"]["buildDefinition"]["externalParameters"]
        definition.update(repository=repository, workflow=signer)
        self.payload["predicate"]["runDetails"]["builder"]["id"] = signer
        self.write()
        with patch.object(client.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)) as run:
            client.verify_sigstore_artifact(
                str(self.binary),
                self.artifact,
                self.bundle,
                self.sha,
                "installer-zip",
                self.checksums,
                repository=repository,
            )
        argv = run.call_args.args[0]
        self.assertEqual(argv[argv.index("--certificate-identity") + 1], signer)
        self.assertEqual(argv[argv.index("--certificate-github-workflow-repository") + 1], repository)
        self.assertEqual(image, "ghcr.io/previous-team/widget-standalone")
        # The same legacy payload cannot authorize a new-owner publication.
        with patch.object(
            client.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)
        ), self.assertRaises(client.InstallError):
            self.verify()

    def test_predicate_preserves_current_and_historical_issuer_id(self):
        for repository in (client.REPOSITORY, "previous-team/widget", "example-dev/widget"):
            with self.subTest(repository=repository), patch.object(oci_release, "REPO", repository):
                payload = sigstore_predicate.predicate(self.sha, "installer-zip", self.checksums)
                signer, image = client.issuer_profile(repository)
                claims = payload["buildDefinition"]["externalParameters"]
                self.assertEqual(claims["repository"], repository)
                self.assertEqual(claims["repositoryId"], "78102345")
                self.assertEqual(claims["workflow"], signer)
                self.assertEqual(image, f"ghcr.io/{repository.lower()}-standalone")

    def test_historical_statement_cannot_select_another_owners_image(self):
        (self.root / "app-manifest.json").write_bytes(self.artifact.read_bytes())
        statement = {
            "repository": "previous-team/widget",
            "commit": self.sha,
            "registryImages": {
                "app": "ghcr.io/example-dev/ismd5-standalone@sha256:" + client.sha(self.artifact)
            },
        }
        with patch.object(client, "provenance_verifier") as verifier, self.assertRaises(client.InstallError):
            client.verify_portable_provenance(statement, self.root)
        verifier.assert_not_called()
        for unknown in (None, "fork/../widget", "/widget", "example-dev/widget?ref=other"):
            with self.subTest(repository=unknown), self.assertRaises(client.InstallError):
                client.issuer_profile(unknown)


if __name__ == "__main__":
    unittest.main()
