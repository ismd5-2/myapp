"""Isolated Phase 11: real Ed25519 signatures, local ZIPs, no cloud, no VPS."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import release_publisher as pub
import release_candidate as rc


def cli(*argv, cwd=None) -> bytes:
    result = subprocess.run(argv, cwd=cwd, capture_output=True, check=False)
    if result.returncode:
        raise AssertionError(result.stderr.decode(errors="replace"))
    return result.stdout


class ReleasePublisherTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="qit-release-publisher-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.repo = self.root / "source"
        self.repo.mkdir()
        for name, body in {
            "Dockerfile": "FROM node:22-alpine\n",
            "standalone-installer/Dockerfile.release": "ARG BASE_IMAGE\nFROM ${BASE_IMAGE}\n",
            "package.json": '{"name":"fixture","version":"1.0.0"}\n',
            "package-lock.json": '{"lockfileVersion":3}\n',
            ".dockerignore": "node_modules\n",
        }.items():
            f = self.repo / name
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(body)
        cli("git", "init", "-q", str(self.repo))
        cli("git", "-C", str(self.repo), "remote", "add", "origin", f"https://github.com/{pub.REPO}.git")
        cli("git", "-C", str(self.repo), "add", ".")
        cli(
            "git",
            "-C",
            str(self.repo),
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            "commit",
            "-qm",
            "approved",
        )
        self.commit = cli("git", "-C", str(self.repo), "rev-parse", "HEAD").decode().strip()
        self.images = {
            "app": pub.oci.IMAGE_NAME + "@sha256:" + "a" * 64,
            "mongodb": "docker.io/library/mongo@sha256:" + "b" * 64,
            "redis": "docker.io/library/redis@sha256:" + "c" * 64,
        }
        manifest = {
            "schemaVersion": 1,
            "version": "1.69.7",
            "commit": self.commit,
            "registryImages": self.images,
            "images": {},
            "files": {
                "payload/standalone-installer/install.sh": {
                    "sha256": hashlib.sha256(b"#!/bin/bash\n").hexdigest(),
                    "bytes": 12,
                }
            },
        }
        self.zip = self.root / "release.zip"
        with zipfile.ZipFile(self.zip, "w") as z:
            z.writestr("manifest.json", json.dumps(manifest))
            z.writestr("payload/standalone-installer/install.sh", b"#!/bin/bash\n")
        self.receipt = self.root / "oci-receipt.json"
        self.receipt_data = {
            "schemaVersion": 1,
            "phase": "ghcr-app-provenance-verified",
            "status": "app-attestation-verified",
            "repository": pub.REPO,
            "commit": self.commit,
            "imageName": pub.oci.IMAGE_NAME,
            "appImage": self.images["app"],
            "appDigest": "sha256:" + "a" * 64,
            "mongodb": self.images["mongodb"],
            "redis": self.images["redis"],
            "sourceChecksums": {name: rc.sha_file(self.repo / name) for name in pub.oci.REQUIRED_SOURCES},
            "imagePublished": True,
            "registryVerified": True,
            "attestationVerified": True,
            "verifiedAttestationCount": 1,
            "readyToDeploy": False,
            "productionCertified": False,
        }
        self.save_receipt()
        self.key = self.root / "key.pem"
        self.pubkey = self.root / "public.pem"
        self.signature = self.root / "signature.sig"
        cli("openssl", "genpkey", "-algorithm", "Ed25519", "-out", str(self.key))
        cli("openssl", "pkey", "-in", str(self.key), "-pubout", "-out", str(self.pubkey))
        self.pin = hashlib.sha256(
            pub.public_key_der(self.pubkey)
            if hasattr(pub, "public_key_der")
            else rc.public_key_der(self.pubkey)
        ).hexdigest()
        self.candidate = self.root / "candidate"
        self.sealed = self.root / "sealed"

    def save_receipt(self):
        self.receipt.write_text(json.dumps(self.receipt_data, sort_keys=True) + "\n")

    def prepare(self):
        return pub.prepare(self.zip, self.receipt, self.repo, self.commit, self.candidate)

    def sign(self):
        cli(
            "openssl",
            "pkeyutl",
            "-sign",
            "-inkey",
            str(self.key),
            "-rawin",
            "-in",
            str(self.candidate / "statement.json"),
            "-out",
            str(self.signature),
        )

    def sealed_ok(self):
        self.prepare()
        self.sign()
        return pub.seal(
            self.candidate, self.repo, self.commit, self.signature, self.pubkey, self.pin, self.sealed
        )

    def test_prepare_only_unsigned_and_private(self):
        result = self.prepare()
        self.assertEqual(result["status"], "unsigned-release-candidate")
        self.assertFalse(result["readyForPublicRelease"])
        self.assertEqual({p.name for p in self.candidate.iterdir()}, pub.CANDIDATE_FILES)
        self.assertEqual((self.candidate / "statement.json").stat().st_mode & 0o777, 0o600)
        self.assertFalse(
            json.loads((self.candidate / "statement.json").read_text())["claims"]["readyForPublicRelease"]
        )

    def test_signed_seal_and_independent_offline_verify(self):
        result = self.sealed_ok()
        self.assertTrue(result["signatureVerified"])
        checked = pub.verify(self.sealed, self.repo, self.commit, self.pin, require_oci=False)
        self.assertTrue(checked["publisherSignatureVerified"])
        self.assertFalse(checked["registryAttestationReverified"])
        self.assertFalse(checked["readyForPublicRelease"])

    def test_only_one_release_folder_is_created(self):
        self.prepare()
        with self.assertRaises(pub.rc.ReleaseError):
            self.prepare()

    def test_refuse_overwrite_at_seal(self):
        self.sealed_ok()
        with self.assertRaises(pub.rc.ReleaseError):
            pub.seal(
                self.candidate, self.repo, self.commit, self.signature, self.pubkey, self.pin, self.sealed
            )

    def test_refuse_mismatched_commit(self):
        with self.assertRaises(pub.rc.ReleaseError):
            pub.prepare(self.zip, self.receipt, self.repo, "a" * 40, self.candidate)

    def test_refuse_dirty_checkout(self):
        (self.repo / "package.json").write_text("changed")
        with self.assertRaises(pub.rc.ReleaseError):
            self.prepare()

    def test_refuse_unknown_git_origin(self):
        cli("git", "-C", str(self.repo), "remote", "set-url", "origin", "https://github.com/other/repo")
        with self.assertRaises(pub.rc.ReleaseError):
            self.prepare()

    def test_refuse_bad_receipt_source_hash(self):
        self.receipt_data["sourceChecksums"]["standalone-installer/Dockerfile.release"] = "f" * 64
        self.save_receipt()
        with self.assertRaises(pub.PublisherError):
            self.prepare()

    def test_refuse_fabricated_unverified_receipt(self):
        self.receipt_data["attestationVerified"] = False
        self.save_receipt()
        with self.assertRaises(pub.PublisherError):
            self.prepare()

    def test_refuse_wrong_receipt_commit(self):
        self.receipt_data["commit"] = "f" * 40
        self.save_receipt()
        with self.assertRaises(pub.PublisherError):
            self.prepare()

    def test_refuse_nonofficial_mongodb(self):
        self.images["mongodb"] = "ghcr.io/other/mongo@sha256:" + "b" * 64
        with zipfile.ZipFile(self.zip, "w") as z:
            z.writestr(
                "manifest.json",
                json.dumps(
                    {
                        "schemaVersion": 1,
                        "version": "1.69.7",
                        "commit": self.commit,
                        "registryImages": self.images,
                        "files": {"payload/x": {"sha256": hashlib.sha256(b"x").hexdigest(), "bytes": 1}},
                        "images": {},
                    }
                ),
            )
            z.writestr("payload/x", b"x")
        with self.assertRaises(pub.PublisherError):
            self.prepare()

    def test_zip_bytes_changed_after_sealing(self):
        self.sealed_ok()
        with (self.sealed / "release.zip").open("ab") as f:
            f.write(b"TAMPER")
        with self.assertRaises(pub.PublisherError):
            pub.verify(self.sealed, self.repo, self.commit, self.pin, require_oci=False)

    def test_receipt_changed_after_sealing(self):
        self.sealed_ok()
        with (self.sealed / "image-receipt.json").open("ab") as f:
            f.write(b"TAMPER")
        with self.assertRaises(pub.PublisherError):
            pub.verify(self.sealed, self.repo, self.commit, self.pin, require_oci=False)

    def test_statement_changed_after_sealing(self):
        self.sealed_ok()
        with (self.sealed / "statement.json").open("ab") as f:
            f.write(b"TAMPER")
        with self.assertRaises(pub.PublisherError):
            pub.verify(self.sealed, self.repo, self.commit, self.pin, require_oci=False)

    def test_signature_changed_after_sealing(self):
        self.sealed_ok()
        (self.sealed / "publisher.sig").write_bytes(b"0" * 64)
        with self.assertRaises(pub.PublisherError):
            pub.verify(self.sealed, self.repo, self.commit, self.pin, require_oci=False)

    def test_wrong_independent_public_key_pin(self):
        self.sealed_ok()
        with self.assertRaises(pub.rc.ReleaseError):
            pub.verify(self.sealed, self.repo, self.commit, "d" * 64, require_oci=False)

    def test_extra_file_in_sealed_directory(self):
        self.sealed_ok()
        (self.sealed / "surprise").write_text("abc")
        with self.assertRaises(pub.PublisherError):
            pub.verify(self.sealed, self.repo, self.commit, self.pin, require_oci=False)

    def test_missing_signature(self):
        self.sealed_ok()
        (self.sealed / "publisher.sig").unlink()
        with self.assertRaises(pub.PublisherError):
            pub.verify(self.sealed, self.repo, self.commit, self.pin, require_oci=False)

    def test_symlinked_input_refused(self):
        linked = self.root / "linked.zip"
        linked.symlink_to(self.zip)
        with self.assertRaises(pub.rc.ReleaseError):
            pub.prepare(linked, self.receipt, self.repo, self.commit, self.candidate)

    def test_missing_git_cli_attestation_fails_closed(self):
        self.sealed_ok()
        with patch.object(pub.oci, "cli", side_effect=pub.oci.ReleaseGateError("no gh available")):
            with self.assertRaises(pub.oci.ReleaseGateError):
                pub.verify(self.sealed, self.repo, self.commit, self.pin, require_oci=True)

    def test_empty_attestation_fails_closed(self):
        self.sealed_ok()
        with patch.object(pub.oci, "cli", return_value=b"[]"):
            with self.assertRaises(pub.PublisherError):
                pub.verify(self.sealed, self.repo, self.commit, self.pin, require_oci=True)

    def test_valid_mocked_oci_call_is_strictly_scoped(self):
        self.sealed_ok()
        with patch.object(pub.oci, "cli", return_value=b'[{"verified":true}]') as mock:
            result = pub.verify(self.sealed, self.repo, self.commit, self.pin, require_oci=True)
        args = mock.call_args.args[0]
        self.assertEqual(args[:3], ["gh", "attestation", "verify"])
        self.assertIn("--signer-workflow", args)
        self.assertIn("--source-digest", args)
        self.assertIn("--source-ref", args)
        self.assertIn(self.commit, args)
        self.assertTrue(result["registryAttestationReverified"])
        self.assertFalse(result["readyForPublicRelease"])

    def test_invalid_signature_without_checksums_cannot_be_sealed(self):
        self.prepare()
        self.signature.write_bytes(b"z" * 64)
        with self.assertRaises(pub.rc.ReleaseError):
            pub.seal(
                self.candidate, self.repo, self.commit, self.signature, self.pubkey, self.pin, self.sealed
            )
        self.assertFalse(self.sealed.exists())

    def portable_evidence(self):
        manifest_bytes = (
            b'{"schemaVersion":2,"mediaType":"application/vnd.oci.image.index.v1+json","manifests":[]}'
        )
        digest = hashlib.sha256(manifest_bytes).hexdigest()
        self.images["app"] = pub.oci.IMAGE_NAME + "@sha256:" + digest
        self.receipt_data["appImage"] = self.images["app"]
        self.receipt_data["appDigest"] = "sha256:" + digest
        with zipfile.ZipFile(self.zip) as source:
            manifest = json.loads(source.read("manifest.json"))
            payload = source.read("payload/standalone-installer/install.sh")
        manifest["registryImages"] = self.images
        with zipfile.ZipFile(self.zip, "w") as output:
            output.writestr("manifest.json", json.dumps(manifest))
            output.writestr("payload/standalone-installer/install.sh", payload)
        for name, body in {
            "app-manifest.json": manifest_bytes,
            "attestation.jsonl": b"fixture-app-attestation",
            "installer-attestation.jsonl": b"fixture-installer-attestation",
        }.items():
            (self.root / name).write_bytes(body)
            self.receipt_data[pub.OFFLINE_EVIDENCE[name]] = hashlib.sha256(body).hexdigest()
        self.save_receipt()

    def test_portable_evidence_is_signed_and_independently_verified(self):
        self.portable_evidence()
        self.sealed_ok()
        statement = json.loads((self.sealed / "statement.json").read_bytes())
        self.assertEqual(
            set(p.name for p in self.sealed.iterdir()), pub.SEALED_FILES | set(pub.OFFLINE_EVIDENCE)
        )
        with patch.object(pub.oci, "cli", return_value=b'[{"verificationResult":{}}]') as cli:
            self.assertTrue(pub.verify_oci(statement, evidence=self.sealed, gh_binary="/test/pinned-gh"))
        args = cli.call_args.args[0]
        self.assertEqual(
            args[:4], ["/test/pinned-gh", "attestation", "verify", str(self.sealed / "app-manifest.json")]
        )
        self.assertIn("--bundle", args)
        self.assertIn("--deny-self-hosted-runners", args)
        self.assertIn("--no-public-good", args)
        (self.sealed / "installer-attestation.jsonl").write_bytes(b"tampered")
        with self.assertRaises(pub.PublisherError):
            pub.validate_signed_release(self.sealed, self.repo, self.commit, self.pin)

    def test_partial_or_wrong_digest_evidence_cannot_be_packaged(self):
        with self.assertRaises(pub.PublisherError):
            pub.evidence_files({"appManifestSha256": "a" * 64})
        self.portable_evidence()
        self.receipt_data["appManifestSha256"] = "0" * 64
        self.save_receipt()
        with self.assertRaises(pub.PublisherError):
            self.prepare()

    def test_cli_refuses_apply_and_publish(self):
        script = Path(pub.__file__).resolve()
        for flag in ("--apply", "--publish", "--delete"):
            res = subprocess.run(
                [sys.executable, str(script), "--source-root", str(self.repo), "--commit", self.commit, flag],
                capture_output=True,
            )
            self.assertNotEqual(res.returncode, 0)

    def test_sigstore_profile_is_bound_by_the_real_publisher_signature(self):
        self.portable_evidence()
        self.receipt_data["provenanceProfile"] = "sigstore-public-v1"
        self.save_receipt()
        self.sealed_ok()
        statement = pub.validate_signed_release(self.sealed, self.repo, self.commit, self.pin)
        self.assertEqual(statement["provenanceProfile"], "sigstore-public-v1")
        statement["provenanceProfile"] = "unverified"
        (self.sealed / "statement.json").write_bytes(rc.canonical(statement))
        with self.assertRaises((pub.PublisherError, rc.ReleaseError)):
            pub.validate_signed_release(self.sealed, self.repo, self.commit, self.pin)

    def test_sigstore_reverification_preserves_the_sealed_folder(self):
        self.portable_evidence()
        self.receipt_data["provenanceProfile"] = "sigstore-public-v1"
        self.save_receipt()
        self.sealed_ok()
        statement = json.loads((self.sealed / "statement.json").read_bytes())
        before = {p.name: rc.sha_file(p) for p in self.sealed.iterdir()}
        import online_install

        with patch.object(online_install, "verify_portable_provenance") as verify, patch.object(
            pub.oci, "cli"
        ) as legacy:
            self.assertTrue(pub.verify_oci(statement, evidence=self.sealed, gh_binary="/test/pinned-cosign"))
        verify.assert_called_once_with(statement, self.sealed, verifier="/test/pinned-cosign")
        legacy.assert_not_called()
        self.assertEqual(before, {p.name: rc.sha_file(p) for p in self.sealed.iterdir()})
        with self.assertRaises(pub.PublisherError):
            pub.verify_oci(statement)

    def test_sigstore_profile_cannot_omit_evidence_or_select_unknown_crypto(self):
        self.receipt_data["provenanceProfile"] = "sigstore-public-v1"
        self.save_receipt()
        with self.assertRaises(pub.PublisherError):
            self.prepare()
        self.portable_evidence()
        self.receipt_data["provenanceProfile"] = "unverified"
        self.save_receipt()
        with self.assertRaises(pub.PublisherError):
            self.prepare()


if __name__ == "__main__":
    unittest.main()
