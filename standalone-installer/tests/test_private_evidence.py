"""Real archive bytes and fail-closed private draft transport, without network/publication."""

import json
from pathlib import Path
import sys
import tempfile
import unittest
import zipfile

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import private_evidence as evidence


class PrivateEvidenceTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.directory = self.root / "ismd5-image-release"
        self.directory.mkdir(mode=0o700)
        self.commit = "a" * 40
        self.env = {
            "GITHUB_ACTIONS": "true",
            "RUNNER_ENVIRONMENT": "github-hosted",
            "GITHUB_REPOSITORY": evidence.REPO,
            "GITHUB_REPOSITORY_ID": str(evidence.REPO_ID),
            "GITHUB_EVENT_NAME": "workflow_dispatch",
            "GITHUB_REF": "refs/heads/main",
            "GITHUB_SHA": self.commit,
            "RELEASE_SHA": self.commit,
            "PUBLISH_ENABLED": "true",
            "APPROVAL": "PUBLISH-STANDALONE-IMAGE:" + self.commit,
            "GITHUB_RUN_ID": "12345",
            "GITHUB_RUN_ATTEMPT": "1",
            "RUNNER_TEMP": str(self.root),
        }
        for name in evidence.FILES:
            (self.directory / name).write_bytes((name + "\n").encode())
        receipt = {
            "repository": evidence.REPO,
            "commit": self.commit,
            "provenanceProfile": "sigstore-public-v1",
            "imagePublished": True,
            "registryVerified": True,
            "attestationVerified": True,
            "readyToDeploy": False,
            "productionCertified": False,
            **{field: evidence.sha(self.directory / name) for name, field in evidence.CHECKSUMS.items()},
        }
        (self.directory / "image-receipt.json").write_text(json.dumps(receipt))
        self.calls = []
        self.created = None

    def api(self, *args):
        self.calls.append(args)
        if args == ("api", "repos/" + evidence.REPO):
            return {"id": evidence.REPO_ID, "private": True}
        if args == ("api", "repos/" + evidence.REPO + "/git/ref/heads/main"):
            return {"object": {"sha": self.commit}}
        if args[:3] == ("api", "--method", "POST"):
            self.created = {**json.loads(Path(args[-1]).read_text()), "id": 17}
            return self.created
        if args[:2] == ("release", "upload"):
            self.assertNotIn("--clobber", args)
            return {}
        if args == ("api", "repos/" + evidence.REPO + "/releases/17"):
            output = self.root / "standalone-evidence.zip"
            return {
                **self.created,
                "assets": [
                    {
                        "id": 18,
                        "name": output.name,
                        "size": output.stat().st_size,
                        "digest": "sha256:" + evidence.sha(output),
                    }
                ],
            }
        raise AssertionError("Unexpected GitHub operation")

    def test_real_zip_exact_inventory_hashes_and_private_draft_never_published(self):
        before = {p.name: p.read_bytes() for p in self.directory.iterdir()}
        result = evidence.publish(self.directory, self.commit, self.env, api=self.api)
        with zipfile.ZipFile(self.root / "standalone-evidence.zip") as bundle:
            self.assertEqual(set(bundle.namelist()), evidence.FILES)
            self.assertEqual({n: bundle.read(n) for n in bundle.namelist()}, before)
        self.assertTrue(self.created["draft"])
        self.assertEqual(self.created["target_commitish"], self.commit)
        self.assertEqual(result["assetId"], 18)
        self.assertFalse(result["installerChannelActivated"])
        self.assertFalse(result["productionCertified"])
        self.assertFalse(any("edit" in call or "--latest" in call for call in self.calls))

    def test_public_or_wrong_repository_refused_before_archive_or_mutation(self):
        for response in ({"id": evidence.REPO_ID, "private": False}, {"id": 123, "private": True}):
            with self.subTest(response=response), self.assertRaises(evidence.EvidenceError):
                evidence.publish(self.directory, self.commit, self.env, api=lambda *a: response)
            self.assertFalse((self.root / "standalone-evidence.zip").exists())

    def test_wrong_context_or_approval_never_calls_github(self):
        for key, value in (
            ("GITHUB_REF", "refs/heads/feature"),
            ("GITHUB_EVENT_NAME", "push"),
            ("GITHUB_SHA", "b" * 40),
            ("RUNNER_ENVIRONMENT", "self-hosted"),
            ("PUBLISH_ENABLED", "false"),
            ("APPROVAL", "yes"),
            ("GITHUB_RUN_ID", "../1"),
        ):
            with self.subTest(key=key), self.assertRaises(evidence.EvidenceError):
                evidence.publish(self.directory, self.commit, {**self.env, key: value}, api=self.api)
            self.assertEqual(self.calls, [])

    def test_moved_main_stops_before_archive_or_draft(self):
        def api(*args):
            value = self.api(*args)
            return {"object": {"sha": "b" * 40}} if "object" in value else value

        with self.assertRaises(evidence.EvidenceError):
            evidence.publish(self.directory, self.commit, self.env, api=api)
        self.assertFalse((self.root / "standalone-evidence.zip").exists())
        self.assertFalse(any("POST" in c for c in self.calls))

    def test_modified_evidence_checksum_rejected_before_draft(self):
        (self.directory / "app-oci.tar.gz").write_bytes(b"modified")
        with self.assertRaises(evidence.EvidenceError):
            evidence.publish(self.directory, self.commit, self.env, api=self.api)
        self.assertFalse(any("POST" in c for c in self.calls))

    def test_extra_file_symlink_and_existing_archive_are_never_adopted(self):
        extra = self.directory / "unexpected.pem"
        extra.write_text("not evidence")
        with self.assertRaises(evidence.EvidenceError):
            evidence.archive(self.directory, self.root / "one.zip", self.commit)
        extra.unlink()
        original = self.directory / "source-evidence.tar.gz"
        original.unlink()
        original.symlink_to(self.directory / "app-oci.tar.gz")
        with self.assertRaises(evidence.EvidenceError):
            evidence.archive(self.directory, self.root / "two.zip", self.commit)
        original.unlink()
        original.write_bytes(b"source-evidence.tar.gz\n")
        output = self.root / "existing.zip"
        output.write_bytes(b"keep")
        with self.assertRaises(FileExistsError):
            evidence.archive(self.directory, output, self.commit)
        self.assertEqual(output.read_bytes(), b"keep")

    def test_wrong_asset_digest_never_accepted(self):
        def api(*args):
            value = self.api(*args)
            if "assets" in value:
                value["assets"][0]["digest"] = "sha256:" + "0" * 64
            return value

        with self.assertRaises(evidence.EvidenceError):
            evidence.publish(self.directory, self.commit, self.env, api=api)
        self.assertTrue(self.created["draft"])

    def test_non_draft_creation_response_stops_before_asset_upload(self):
        def api(*args):
            value = self.api(*args)
            return {**value, "draft": False} if "tag_name" in value else value

        with self.assertRaises(evidence.EvidenceError):
            evidence.publish(self.directory, self.commit, self.env, api=api)
        self.assertFalse(any(call[:2] == ("release", "upload") for call in self.calls))


if __name__ == "__main__":
    unittest.main()
