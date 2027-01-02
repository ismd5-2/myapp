"""Offline and mocked-CLI tests for Phase 10. Never log in or publish to GHCR."""
import argparse
from pathlib import Path
import json
import os
import subprocess
import sys
import tempfile
import textwrap
import unittest
from unittest import mock

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import oci_release as r

SHA = "a" * 40
BAD_SHA = "b" * 40
BASE = "docker.io/library/node:22-alpine@sha256:" + "1" * 64
MONGO = "docker.io/library/mongo@sha256:" + "2" * 64
REDIS = "docker.io/library/redis@sha256:" + "3" * 64
DIGEST = "sha256:" + "4" * 64


def git(root, *args):
    return subprocess.check_output(["git", "-C", str(root), *args], stderr=subprocess.DEVNULL).decode().strip()


class OCIReleaseTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="qit-ghcr-phase10-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "repo"
        self.root.mkdir()
        git(self.root, "init", "-q")
        git(self.root, "remote", "add", "origin", f"https://github.com/{r.REPO}.git")
        for name in r.REQUIRED_SOURCES:
            file = self.root / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text("fixture for " + name + "\n")
        git(self.root, "add", ".")
        git(self.root, "-c", "user.name=CI Fixture", "-c", "user.email=fixture@example.com", "commit", "-qm", "fixture")
        self.head = git(self.root, "rev-parse", "HEAD")
        self.args = argparse.Namespace(
            action="gate",
            repository=r.REPO,
            github_repository=r.REPO,
            github_repository_id=r.REPOSITORY_ID,
            github_ref="refs/heads/main",
            github_event="workflow_dispatch",
            github_sha=self.head,
            commit=self.head,
            approval="PUBLISH-STANDALONE-IMAGE:" + self.head,
            enabled="true",
            base_image=BASE,
            mongodb=MONGO,
            redis=REDIS,
            source_root=self.root,
            image_digest=None,
            receipt=None,
        )

    def run_gate(self, **kwargs):
        for key, value in kwargs.items():
            setattr(self.args, key, value)
        return r.make_gate(self.args)

    def test_pinned_manual_gate_passes_without_publication(self):
        data = self.run_gate()
        self.assertEqual(data["status"], "eligible-for-protected-build")
        self.assertFalse(data["imagePublished"])
        self.assertFalse(data["readyToDeploy"])
        self.assertFalse(data["productionCertified"])
        self.assertEqual(set(data["sourceChecksums"]), set(r.REQUIRED_SOURCES))

    def test_rejects_automatic_events(self):
        for event in ("push", "pull_request", "workflow_run", "schedule"):
            with self.subTest(event=event), self.assertRaises(r.ReleaseGateError):
                self.run_gate(github_event=event)
        self.args.github_event = "workflow_dispatch"

    def test_rejects_wrong_branch(self):
        with self.assertRaises(r.ReleaseGateError):
            self.run_gate(github_ref="refs/heads/feat")

    def test_rejects_wrong_repository(self):
        with self.assertRaises(r.ReleaseGateError):
            self.run_gate(github_repository="ismd5/other")

    def test_same_name_with_wrong_missing_id_or_prior_slug_is_rejected(self):
        for value in (None, "0", "78102346", 78102345):
            with self.subTest(identifier=value), self.assertRaises(r.ReleaseGateError):
                self.run_gate(github_repository_id=value)
        self.args.github_repository_id = r.REPOSITORY_ID
        with self.assertRaises(r.ReleaseGateError):
            self.run_gate(github_repository="prior-org/widget")
        with self.assertRaises(r.ReleaseGateError):
            self.run_gate(github_repository="previous-team/widget")

    def test_rejects_wrong_requested_sha(self):
        with self.assertRaises(r.ReleaseGateError):
            self.run_gate(commit=BAD_SHA)

    def test_rejects_wrong_approval_phrase(self):
        with self.assertRaises(r.ReleaseGateError):
            self.run_gate(approval="PUBLISH-STANDALONE-IMAGE:" + BAD_SHA)

    def test_rejects_unapproved_admin_gate(self):
        with self.assertRaises(r.ReleaseGateError):
            self.run_gate(enabled="false")

    def test_rejects_mutable_or_non_official_base(self):
        for candidate in ("node:22-alpine", "docker.io/library/node@sha256:" + "1" * 64,
                          "ghcr.io/fake/node:22-alpine@sha256:" + "1" * 64,
                          "docker.io/library/node:latest@sha256:" + "1" * 64):
            with self.subTest(candidate=candidate), self.assertRaises(r.ReleaseGateError):
                self.run_gate(base_image=candidate)
            self.args.base_image = BASE

    def test_rejects_mutable_dependency_tags(self):
        with self.assertRaises(r.ReleaseGateError):
            self.run_gate(mongodb="docker.io/library/mongo:8")

    def test_rejects_unapproved_dependency_repository(self):
        with self.assertRaises(r.ReleaseGateError):
            self.run_gate(redis="ghcr.io/fake/redis@sha256:" + "3" * 64)

    def test_rejects_dirty_source(self):
        (self.root / "Dockerfile").write_text("changed\n")
        with self.assertRaises(r.ReleaseGateError):
            self.run_gate()

    def test_rejects_wrong_git_origin(self):
        git(self.root, "remote", "set-url", "origin", "https://github.com/other/repo")
        with self.assertRaises(r.ReleaseGateError):
            self.run_gate()

    def test_rejects_symlink_source(self):
        (self.root / "Dockerfile").unlink()
        (self.root / "Dockerfile").symlink_to(self.root / "package-lock.json")
        with self.assertRaises(r.ReleaseGateError):
            self.run_gate()

    def test_rejects_digest_without_gh_verification(self):
        self.args.image_digest = DIGEST
        original = r.cli
        def fail_gh(argv, timeout=60):
            if argv[0] == "gh":
                raise r.ReleaseGateError("gh unavailable")
            return original(argv, timeout)
        with mock.patch.object(r, "cli", side_effect=fail_gh):
            with self.assertRaises(r.ReleaseGateError):
                r.check_attestation(self.args)

    def test_rejects_empty_attestation_list(self):
        self.args.image_digest = DIGEST
        original = r.cli
        def fake(argv, timeout=60):
            if argv[0] == "gh":
                self.assertIn("--signer-workflow", argv)
                self.assertIn(r.SIGNER, argv)
                self.assertIn("--source-digest", argv)
                self.assertIn(self.head, argv)
                self.assertIn("--source-ref", argv)
                self.assertIn("oci://" + r.IMAGE_NAME + "@" + DIGEST, argv)
                return b"[]"
            return original(argv, timeout)
        with mock.patch.object(r, "cli", side_effect=fake), self.assertRaises(r.ReleaseGateError):
            r.check_attestation(self.args)

    def test_verified_cli_returns_non_deploy_receipt(self):
        self.args.image_digest = DIGEST
        original = r.cli
        def fake(argv, timeout=60):
            if argv[0] == "gh":
                self.assertEqual(argv[1:3], ["attestation", "verify"])
                return b'[{"verificationResult": "fixture-only"}]'
            return original(argv, timeout)
        with mock.patch.object(r, "cli", side_effect=fake):
            receipt = r.check_attestation(self.args)
        self.assertTrue(receipt["attestationVerified"])
        self.assertFalse(receipt["mongodbVerified"])
        self.assertFalse(receipt["redisVerified"])
        self.assertFalse(receipt["readyToDeploy"])
        self.assertFalse(receipt["productionCertified"])
        destination = Path(self.tmp.name) / "receipt.json"
        r.publish_receipt(destination, receipt)
        self.assertEqual(destination.stat().st_mode & 0o777, 0o600)
        self.assertEqual(json.loads(destination.read_text())["appDigest"], DIGEST)
        with self.assertRaises(r.ReleaseGateError):
            r.publish_receipt(destination, receipt)

    def test_rejects_bad_image_digest(self):
        self.args.image_digest = "sha256:wrong"
        with self.assertRaises(r.ReleaseGateError):
            r.check_attestation(self.args)

    def test_release_dockerfile_requires_pinned_base_and_unprivileged_user(self):
        dockerfile = Path(__file__).resolve().parents[1] / "Dockerfile.release"
        contents = dockerfile.read_text()
        self.assertIn("ARG BASE_IMAGE", contents)
        self.assertIn("FROM ${BASE_IMAGE}", contents)
        self.assertIn("USER node", contents)
        self.assertNotIn("FROM node:22-alpine", contents)
        self.assertIn("COPY package.json package-lock.json ./", contents)

    def test_non_json_or_wrong_shape_attestation_is_not_accepted(self):
        self.args.image_digest = DIGEST
        original = r.cli
        for payload in (b"invalid json", b"{}", b"null", b"[]"):
            def stub(argv, timeout=60):
                if argv[0] == "gh":
                    return payload
                return original(argv, timeout)
            with self.subTest(payload=payload), mock.patch.object(r, "cli", side_effect=stub):
                with self.assertRaises(r.ReleaseGateError):
                    r.check_attestation(self.args)

    def test_manual_workflow_is_not_automatic_or_deploy(self):
        workflow = Path(__file__).resolve().parents[2] / ".github/workflows/standalone-image-release.yml"
        data = workflow.read_text()
        self.assertRegex(data, r"(?m)^on:\s*\n\s+workflow_dispatch:")
        self.assertNotRegex(data, r"(?m)^\s+(?:pull_request|push|schedule|workflow_run):\s*$")
        self.assertNotIn("environment: ismd5-standalone-release", data)
        self.assertIn("(vars.ISMD5_STANDALONE_RELEASE_ENABLED || vars.QUANGIT_STANDALONE_RELEASE_ENABLED) == 'true'", data)
        self.assertIn("steps.build.outputs.digest", data)
        self.assertIn("publication_permit.py --action verify", data)
        self.assertIn("--github-channel", data)
        self.assertNotIn("--app-mirror", data)
        self.assertNotIn(".quangit.pro", data)
        self.assertIn("cosign attest-blob", data)
        self.assertIn("SIGSTORE_HOSTED_MAIN_IDENTITY_PREFLIGHT_PASS", data)
        self.assertLess(data.index("publication_permit.py --action verify"), data.index("docker/login-action"))
        self.assertLess(data.index("SIGSTORE_HOSTED_MAIN_IDENTITY_PREFLIGHT_PASS"), data.index("push: true"))
        self.assertNotIn("actions/attest@", data)
        self.assertIn("provenance: mode=max", data)
        self.assertIn("sbom: true", data)
        self.assertNotIn("gh workflow run deploy.yml", data)
        self.assertNotIn("gh pr merge", data)

    def test_actual_workflow_gate_selects_transport_before_oci_or_permit(self):
        workflow = Path(__file__).resolve().parents[2] / ".github/workflows/standalone-image-release.yml"
        step = workflow.read_text().split("- name: Require current main, immutable inputs and external signed approval", 1)[1]
        script = textwrap.dedent(step.split("run: |\n", 1)[1].split("\n      - name:", 1)[0])
        stubs = r"""
gh() {
  case "$2" in
    */git/ref/heads/main) printf '%s\n' "$GITHUB_SHA" ;;
    *) printf '%s\t%s\t%s\n' "$FIXTURE_REPOSITORY_ID" "$FIXTURE_REPOSITORY_NAME" "$FIXTURE_VISIBILITY" ;;
  esac
}
git() { printf '%s\n' "$GITHUB_SHA"; }
python3() { printf '%s\n' "$1" >> "$RUNNER_TEMP/verification"; }
"""
        for visibility, transport, repo_id, repo, allowed in (
            ("public", "actions", r.REPOSITORY_ID, r.REPO, True),
            ("private", "actions", r.REPOSITORY_ID, r.REPO, True),
            ("private", "private-draft-release", r.REPOSITORY_ID, r.REPO, True),
            ("public", "private-draft-release", r.REPOSITORY_ID, r.REPO, False),
            ("internal", "actions", r.REPOSITORY_ID, r.REPO, False),
            ("public", "actions", "78102346", r.REPO, False),
            ("public", "actions", r.REPOSITORY_ID, "fork/widget", False),
        ):
            with self.subTest(visibility=visibility, transport=transport, repo_id=repo_id, repo=repo), tempfile.TemporaryDirectory() as folder:
                env = {
                    **os.environ, "RUNNER_TEMP": folder, "GITHUB_OUTPUT": str(Path(folder) / "outputs"),
                    "RUNNER_ENVIRONMENT": "github-hosted", "GITHUB_REPOSITORY": r.REPO,
                    "GITHUB_ENV": os.devnull, "GITHUB_REPOSITORY_ID": r.REPOSITORY_ID, "GITHUB_WORKSPACE": str(self.root),
                    "GITHUB_REF": "refs/heads/main", "GITHUB_EVENT_NAME": "workflow_dispatch",
                    "GITHUB_SHA": self.head, "RELEASE_SHA": self.head,
                    "APPROVAL": self.args.approval, "PUBLISH_ENABLED": "true",
                    "BASE_IMAGE": BASE, "MONGODB_IMAGE": MONGO, "REDIS_IMAGE": REDIS,
                    "DISTRIBUTION_HOST": "github", "EVIDENCE_TRANSPORT": transport,
                    "FIXTURE_VISIBILITY": visibility, "FIXTURE_REPOSITORY_ID": repo_id,
                    "FIXTURE_REPOSITORY_NAME": repo,
                }
                proc = subprocess.run(["bash", "-c", stubs + script], capture_output=True, text=True, env=env, timeout=10)
                self.assertEqual(proc.returncode == 0, allowed, proc.stderr)
                calls = Path(folder) / "verification"
                outputs = Path(env["GITHUB_OUTPUT"])
                if allowed:
                    self.assertEqual(calls.read_text().splitlines(), [
                        "standalone-installer/oci_release.py", "standalone-installer/publication_permit.py",
                    ])
                    self.assertEqual(outputs.read_text(), "visibility=" + visibility + "\n")
                else:
                    self.assertFalse(calls.exists())
                    self.assertFalse(outputs.exists())

    def test_public_artifact_upload_is_a_fixed_portable_inventory(self):
        workflow = Path(__file__).resolve().parents[2] / ".github/workflows/standalone-image-release.yml"
        data = workflow.read_text()
        public = data.split("- name: Upload portable evidence for a public repository", 1)[1].split("- name:", 1)[0]
        self.assertIn("steps.release_gate.outputs.visibility == 'public'", public)
        paths = [line.split("/ismd5-image-release/", 1)[1] for line in public.splitlines() if "/ismd5-image-release/" in line]
        self.assertCountEqual(paths, [
            "release.zip", "image-receipt.json", "app-manifest.json", "attestation.jsonl", "installer-attestation.jsonl",
        ])
        private = data.split("- name: Upload full evidence for a private repository", 1)[1].split("- name:", 1)[0]
        self.assertIn("steps.release_gate.outputs.visibility == 'private'", private)


if __name__ == "__main__":
    unittest.main()
