from argparse import Namespace
import base64
import hashlib
import subprocess
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import channel_rollout as rollout
import github_channel as github
import release_assets


class ChannelRolloutTest(unittest.TestCase):
    def setUp(self):
        self.sha = "a" * 40
        self.old = "b" * 40
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        self.args = Namespace(
            public_root=self.root,
            lock=self.root / "publisher.lock",
            install_receipt=self.root / "qa.json",
            qa_domain="canary.example.com",
        )
        self.channel = self.root / "latest.json"
        self.old_pointer = json.dumps({"schemaVersion": 1, "status": "ready", "commit": self.old}).encode()
        self.channel.write_bytes(self.old_pointer)
        self.files = {"bootstrap.sh": b"bootstrap", "online_install.py": b"verified"}
        self.statement = {"zipSha256": "c" * 64, "registryImages": {"app": "image@sha256:" + "d" * 64}}
        for name, data in self.files.items():
            (self.root / name).write_bytes(data)
        rollout.atomic_write(self.args.install_receipt, b"{}")

    def test_manual_and_automatic_readiness_require_their_own_approval(self):
        workflows = Path(__file__).resolve().parents[2] / ".github" / "workflows"
        readiness = (workflows / rollout.REQUEST).read_text()
        manual, auto = readiness.split("github.event_name == 'workflow_run' &&")
        self.assertIn("github.event_name == 'workflow_dispatch' &&", manual)
        self.assertIn("vars.ISMD5_STANDALONE_RELEASE_ENABLED || vars.QUANGIT_STANDALONE_RELEASE_ENABLED) == 'true'", manual)
        self.assertNotIn("AUTO_RELEASE_ENABLED", manual)
        self.assertIn("vars.ISMD5_STANDALONE_AUTO_RELEASE_ENABLED || vars.QUANGIT_STANDALONE_AUTO_RELEASE_ENABLED) == 'true'", auto)
        self.assertIn("github.event.workflow_run.head_sha == github.sha", auto)
        self.assertIn("run: bash scripts/ci-production-gate.sh", readiness)

    def test_encrypted_publisher_must_match_pin_before_signing(self):
        secret = self.root / "unlock"
        secret.write_text("test-only-passphrase\n")
        secret.chmod(0o600)
        key = self.root / "signer.pem"
        subprocess.run(["openssl", "genpkey", "-algorithm", "Ed25519", "-aes-256-cbc",
                        "-pass", "file:" + str(secret), "-out", str(key)], check=True, capture_output=True)
        key.chmod(0o600)
        der = rollout.online_install.openssl("pkey", "-in", str(key), "-passin", "file:" + str(secret),
                                            "-pubout", "-outform", "DER")
        self.args.publisher_key = key
        self.args.publisher_passphrase_file = secret
        info = Path.lstat

        def owned(path):
            result = info(path)
            return Namespace(st_uid=0, st_mode=result.st_mode)

        with patch.object(Path, "lstat", owned):
            with self.assertRaisesRegex(rollout.RolloutError, "active Standalone publisher"):
                rollout.signing_inputs(self.args)
            with patch.object(rollout.online_install, "TRUSTED_PUBLISHER_KEY_SHA256", hashlib.sha256(der).hexdigest()):
                self.assertEqual(rollout.signing_inputs(self.args), (str(key), ("-passin", "file:" + str(secret))))
            secret.chmod(0o644)
            with self.assertRaisesRegex(rollout.RolloutError, "Unsafe"):
                rollout.signing_inputs(self.args)

    def test_failed_clean_install_leaves_existing_channel(self):
        with (
            patch.object(rollout, "current_main", return_value=self.sha),
            patch.object(rollout, "require_evidence", return_value=27),
            patch.object(rollout, "candidate", return_value=(self.files, self.statement)),
            patch.object(rollout, "probe_clean_install", side_effect=rollout.RolloutError("readiness failed")),
        ):
            with self.assertRaisesRegex(rollout.RolloutError, "readiness failed"):
                rollout.activate(self.args)
        self.assertEqual(self.channel.read_bytes(), self.old_pointer)

    def test_verification_advances_pointer_and_keeps_previous_bytes(self):
        with (
            patch.object(rollout, "current_main", return_value=self.sha),
            patch.object(rollout, "require_evidence", return_value=27),
            patch.object(rollout, "candidate", return_value=(self.files, self.statement)),
            patch.object(rollout, "probe_clean_install") as probe,
            patch.object(github, "publish_channel", return_value="c" * 40) as publish,
        ):
            self.assertEqual(rollout.activate(self.args)["status"], "channel-activated")
        publish.assert_called_once_with(self.sha, self.files)
        probe.assert_called_once_with("canary.example.com", self.sha, {}, self.statement)
        self.assertEqual(json.loads(self.channel.read_bytes())["commit"], self.sha)
        self.assertEqual((self.root / "previous-latest.json").read_bytes(), self.old_pointer)

    def test_github_failure_keeps_local_pointer(self):
        with (
            patch.object(rollout, "current_main", return_value=self.sha),
            patch.object(rollout, "require_evidence", return_value=27),
            patch.object(rollout, "candidate", return_value=(self.files, self.statement)),
            patch.object(rollout, "probe_clean_install"),
            patch.object(github, "publish_channel", side_effect=rollout.RolloutError("rejected")),
        ):
            with self.assertRaisesRegex(rollout.RolloutError, "rejected"):
                rollout.activate(self.args)
        self.assertEqual(self.channel.read_bytes(), self.old_pointer)

    def test_publish_one_tree_and_reject_unrelated_pages(self):
        tree = github.channel_tree(self.sha, self.files)
        ref = "refs/heads/gh-pages"
        calls = []

        def api(path, *, method="GET", body=None):
            calls.append((method, path, body))
            if path == "git/matching-refs/heads/gh-pages":
                return []
            if path == "git/trees":
                self.assertEqual({e["path"]: e["content"] for e in body["tree"]}, tree)
                self.assertEqual(json.loads(tree["ismd5-installer/latest.json"])["commit"], self.sha)
                return {"sha": "c" * 40}
            if path == "git/commits":
                self.assertEqual(body["parents"], [])
                return {"sha": "d" * 40}
            if path == "branches/main":
                return {"commit": {"sha": self.sha}}
            self.assertEqual((path, body), ("git/refs", {"ref": ref, "sha": "d" * 40}))
            return {"object": {"sha": body["sha"]}}

        with patch.object(github, "require_public"), patch.object(github, "check_tag", return_value={"prerelease": False}):
            with patch.object(github, "api", side_effect=api):
                self.assertEqual(github.publish_channel(self.sha, self.files), "d" * 40)
            self.assertEqual([path for method, path, _ in calls if method == "POST"],
                             ["git/trees", "git/commits", "git/refs"])
            with patch.object(github, "api", side_effect=[
                    [{"ref": ref, "object": {"sha": self.old}}], {"tree": [{"type": "blob", "path": "index.html"}]}]):
                with self.assertRaisesRegex(github.RolloutError, "unrelated"):
                    github.publish_channel(self.sha, self.files)

    def test_next_channel_uses_a_non_forced_fast_forward(self):
        entries = github.channel_tree(self.sha, self.files)
        ref = "refs/heads/gh-pages"
        next_commit = "e" * 40
        with (patch.object(github, "require_public"),
              patch.object(github, "check_tag", return_value={"prerelease": False}),
              patch.object(github, "gh", return_value=entries[github.MARKER].encode()),
              patch.object(github, "api", side_effect=[
                  [{"ref": ref, "object": {"sha": self.old}}],
                  {"tree": [{"type": "blob", "path": p} for p in entries]},
                  {"sha": "c" * 40}, {"tree": {"sha": "d" * 40}}, {"sha": next_commit},
                  {"commit": {"sha": self.sha}}, {"object": {"sha": next_commit}},
              ]) as api):
            self.assertEqual(github.publish_channel(self.sha, self.files), next_commit)
            self.assertEqual(api.call_args_list[4].kwargs["body"]["parents"], [self.old])
            api.assert_called_with("git/refs/heads/gh-pages", method="PATCH", body={"sha": next_commit, "force": False})

    def test_candidate_upload_reverifies_build_and_never_activates_channel(self):
        pem = b"-----BEGIN PUBLIC KEY-----\n" + b"A" * 59 + b"=\n-----END PUBLIC KEY-----\n"
        key, signature = base64.b64encode(pem), base64.b64encode(b"s" * 64)
        with (
            patch.object(github, "require_public"),
            patch.object(rollout, "current_main", return_value=self.sha) as main,
            patch.object(rollout, "require_evidence", return_value=27),
            patch.object(rollout, "completed_build", return_value={"id": 81}) as build,
            patch.object(rollout, "prepare_build", return_value=self.root) as prepare,
            patch.object(rollout, "verify_build", return_value=(self.root, self.statement, None)) as verify,
            patch.object(github, "publish_assets") as publish,
            patch.object(github, "publish_channel") as activate,
        ):
            with self.assertRaisesRegex(rollout.RolloutError, "stale"):
                release_assets.upload(self.root, self.old, key, signature)
            for public, sig in [(base64.b64encode(pem + b"extra"), signature), (key, "AA==")]:
                with self.assertRaisesRegex(rollout.RolloutError, "detached"):
                    release_assets.upload(self.root, self.sha, public, sig)
            prepare.assert_not_called()
            verify.side_effect = rollout.RolloutError("Bad signature")
            with self.assertRaisesRegex(rollout.RolloutError, "Bad signature"):
                release_assets.upload(self.root, self.sha, key, signature)
            verify.side_effect = None
            main.side_effect = [self.sha, self.old]
            with self.assertRaisesRegex(rollout.RolloutError, "changed"):
                release_assets.upload(self.root, self.sha, key, signature)
            main.side_effect = None
            build.side_effect = [{"id": 81}, {"id": 82}]
            with self.assertRaisesRegex(rollout.RolloutError, "changed"):
                release_assets.upload(self.root, self.sha, key, signature)
            build.side_effect = None
            publish.assert_not_called()
            release_assets.upload(self.root, self.sha, key, signature)
            publish.assert_called_once_with(self.sha, self.root)
            activate.assert_not_called()

    def test_existing_tag_never_overwritten_or_retargeted(self):
        tag = "standalone-" + self.sha
        with (
            patch.object(github, "require_public"),
            patch.object(github, "api", side_effect=[[{"ref": "refs/tags/" + tag}], {"object": {"sha": self.old}}]),
            patch.object(github, "gh") as cli,
            self.assertRaisesRegex(github.RolloutError, "tag"),
        ):
            github.publish_assets(self.sha, self.root)
        cli.assert_not_called()

    def test_poll_waits_for_exact_clean_install_after_staging(self):
        with (
            patch.object(rollout, "current_main", return_value=self.sha),
            patch.object(rollout, "require_evidence", return_value=27),
            patch.object(rollout, "runs", return_value=[{"id": 81, "status": "completed", "conclusion": "success"}]),
            patch.object(rollout, "public_root", return_value=self.root),
            patch.object(rollout, "stage_release") as stage,
            patch.object(rollout, "stage_client") as client,
            patch.object(rollout, "activate") as activate,
        ):
            self.assertEqual(rollout.poll(self.args)["status"], "awaiting-clean-install")
            self.assertEqual(rollout.poll(self.args)["status"], "awaiting-clean-install")
        stage.assert_called_once()
        client.assert_called_once()
        activate.assert_not_called()
        self.assertEqual(self.channel.read_bytes(), self.old_pointer)

    def test_clean_install_receipt_for_another_image_is_rejected_before_https(self):
        report = {"status": "ready-https", "phase": "standalone-install-session", "domain": "canary.example.com",
                  "commit": self.sha, "zipSha256": self.statement["zipSha256"], "appImage": "different",
                  "setupRequired": True, "setupUrl": "https://canary.example.com/setup",
                  "ingress": {"publicExactShaReadiness": True}}
        with patch.object(rollout.urllib.request, "build_opener") as opener:
            with self.assertRaisesRegex(rollout.RolloutError, "receipt does not match"):
                rollout.probe_clean_install("canary.example.com", self.sha, report, self.statement)
        opener.assert_not_called()


if __name__ == "__main__":
    unittest.main()
