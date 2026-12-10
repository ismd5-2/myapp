from pathlib import Path
import json
import os
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import deploy_engine
import install_update as updater


class InstallUpdateTest(unittest.TestCase):
    def setUp(self):
        self.current = "a" * 40
        self.target = "b" * 40
        self.domain = "standalone.example.com"
        self.images = {
            "app": "ghcr.io/ismd5-2/quangit-standalone@sha256:" + "1" * 64,
            "mongodb": "docker.io/library/mongo@sha256:" + "2" * 64,
            "redis": "docker.io/library/redis@sha256:" + "3" * 64,
        }
        self.manifest = {"version": "1.102.0", "commit": self.target,
                         "registryImages": {**self.images, "app": self.images["app"][:-64] + "4" * 64}}
        self.plan = {"domain": self.domain, "appBinding": "127.0.0.1:39080",
                     "release": {"version": "1.72.3", "commit": self.current, "imageDigests": self.images}}
        self.before = {
            "compose": deploy_engine.build_compose(self.plan), "plan": self.plan,
            "owner": {"commit": self.current}, "checkpoint": {"commit": self.current, "state": "ready-local"},
            "ingressOwner": {"commit": self.current}, "ingressReceipt": {"commit": self.current},
        }

    def test_candidate_replaces_only_app_image_and_release_identity(self):
        after = updater.candidate_documents(self.before, self.manifest)
        self.assertEqual(after["compose"]["services"]["mongodb"], self.before["compose"]["services"]["mongodb"])
        self.assertEqual(after["compose"]["services"]["redis"], self.before["compose"]["services"]["redis"])
        self.assertEqual(after["compose"]["volumes"], self.before["compose"]["volumes"])
        self.assertEqual(after["owner"]["commit"], self.target)
        self.assertEqual(after["plan"]["release"]["commit"], self.target)
        self.assertEqual(after["compose"]["services"]["app"]["image"], self.manifest["registryImages"]["app"])
        self.assertEqual(self.before["owner"]["commit"], self.current)

    def test_candidate_blocks_database_image_change(self):
        incompatible = {**self.manifest, "registryImages": {
            **self.manifest["registryImages"], "mongodb": self.images["mongodb"][:-64] + "4" * 64,
        }}
        with self.assertRaisesRegex(updater.UpdateError, "Database image changes"):
            updater.candidate_documents(self.before, incompatible)

    def test_release_cannot_move_to_older_or_unrelated_commit(self):
        with patch.object(updater.urllib.request, "build_opener") as opener:
            response = opener.return_value.open.return_value.__enter__.return_value
            identity = {"id": int(updater.REPOSITORY_ID), "full_name": updater.REPOSITORY}
            response.read.side_effect = [json.dumps(value).encode() for value in (
                identity, {"status": "behind", "merge_base_commit": {"sha": self.target}}
            )]
            with self.assertRaisesRegex(updater.UpdateError, "not a verified descendant"):
                updater.descendant(self.current, self.target)
            response.read.side_effect = [json.dumps(value).encode() for value in (
                identity, {"status": "ahead", "merge_base_commit": {"sha": self.current}}
            )]
            updater.descendant(self.current, self.target)

    def test_transaction_never_overwrites_unrecognized_configuration(self):
        after = updater.candidate_documents(self.before, self.manifest)
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            destinations = {key: directory / f"{key}.json" for key in self.before}
            for key, value in self.before.items():
                updater.save(destinations[key], value)
            updater.save(destinations["ingressReceipt"], {"changedBy": "operator"})
            with patch.object(updater, "paths", return_value=destinations):
                with self.assertRaisesRegex(updater.UpdateError, "configuration changed"):
                    updater.write_docs(directory, after, self.before)
            self.assertEqual(json.loads(destinations["owner"].read_text())["commit"], self.current)
            self.assertEqual(json.loads(destinations["ingressReceipt"].read_text()), {"changedBy": "operator"})

    def test_rollback_uses_original_identity_without_restarting_data_services(self):
        after = updater.candidate_documents(self.before, self.manifest)
        data_services = {"mongodb": "unchanged-mongo", "redis": "unchanged-redis"}
        tx = {"before": self.before, "after": after, "resources": data_services}
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            file = directory / "transaction.json"
            updater.save(file, tx)
            with (
                patch.object(updater, "write_docs") as write_docs,
                patch.object(updater, "start_app") as start_app,
                patch.object(updater, "probe") as probe,
                patch.object(updater, "resources", return_value=data_services),
            ):
                updater.rollback(directory, file, tx)
            write_docs.assert_called_once_with(directory, self.before, after)
            start_app.assert_called_once_with(directory)
            probe.assert_called_once_with(self.domain, 39080, self.current)
            self.assertFalse(file.exists())

    def test_client_state_refuses_symlink(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            target = directory / "original"
            target.write_text("retained")
            peer = directory / "peer"
            os.symlink(target, peer)
            with self.assertRaisesRegex(updater.UpdateError, "symlink"):
                updater.atomic_write(peer, b"replacement")
            self.assertEqual(target.read_text(), "retained")


if __name__ == "__main__":
    unittest.main()
