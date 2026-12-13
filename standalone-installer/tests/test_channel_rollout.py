from argparse import Namespace
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import channel_rollout as rollout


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
        ):
            self.assertEqual(rollout.activate(self.args)["status"], "channel-activated")
        probe.assert_called_once_with("canary.example.com", self.sha, {}, self.statement)
        self.assertEqual(json.loads(self.channel.read_bytes())["commit"], self.sha)
        self.assertEqual((self.root / "previous-latest.json").read_bytes(), self.old_pointer)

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
