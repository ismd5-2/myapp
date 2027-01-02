from pathlib import Path
import json
import os
import sys
import tempfile
import unittest
from unittest.mock import patch

import repository_fixture  # noqa: F401

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import deploy_engine
import install_update as updater


class InstallUpdateTest(unittest.TestCase):
    def setUp(self):
        self.current = "a" * 40
        self.target = "b" * 40
        self.domain = "standalone.example.com"
        self.images = {
            "app": "ghcr.io/sample-team/ismd5-standalone@sha256:" + "1" * 64,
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

    def test_retired_install_does_not_replace_timer(self):
        with (patch.object(updater.apply_engine, "lab_paths", return_value=(Path("/fixture"), None, None, False)),
              patch.object(updater.os, "geteuid", return_value=0),
              patch.object(updater.install_recovery, "identity", return_value=({"commit": updater.RETIRED_COMMIT}, {}, {})),
              patch.object(updater, "local_state") as state,
              self.assertRaisesRegex(updater.UpdateError, "manual migration")):
            updater.enroll(self.domain, "github", Path("/unused"))
        state.assert_not_called()

    def test_managed_pusher_keeps_its_own_socket_across_updates(self):
        self.assertNotIn("realtime_control", self.before["compose"]["volumes"])
        plan = {**self.plan, "project": deploy_engine.PROJECT, "pusherHost": "rt.example.com"}
        initial = {**self.before, "plan": plan, "compose": deploy_engine.build_compose(plan)}
        after = updater.candidate_documents(initial, self.manifest)
        self.assertIn("realtime_control", after["compose"]["volumes"])
        app = after["compose"]["services"]["app"]
        self.assertEqual(app["environment"]["REALTIME_APPS_HOST"], plan["pusherHost"])
        self.assertIn("realtime_control:/run/realtime", app["volumes"])
        self.assertIn("/var/lib/quangit-pusher/ismd5-standalone/operator:/run/realtime-ops:ro,z", app["volumes"])
        self.assertEqual(after["compose"]["volumes"], initial["compose"]["volumes"])
        self.assertRaises(deploy_engine.DeployPlanError, deploy_engine.build_compose, {**plan, "pusherHost": self.domain})

    def test_candidate_replaces_only_app_image_and_release_identity(self):
        after = updater.candidate_documents(self.before, self.manifest)
        self.assertEqual(after["compose"]["services"]["mongodb"], self.before["compose"]["services"]["mongodb"])
        self.assertEqual(after["compose"]["services"]["redis"], self.before["compose"]["services"]["redis"])
        self.assertEqual(after["compose"]["volumes"], self.before["compose"]["volumes"])
        self.assertEqual(after["owner"]["commit"], self.target)
        self.assertEqual(after["plan"]["release"]["commit"], self.target)
        self.assertEqual(after["compose"]["services"]["app"]["image"], self.manifest["registryImages"]["app"])
        self.assertEqual(self.before["owner"]["commit"], self.current)

    def test_two_updates_and_rollback_preserve_both_installation_layouts(self):
        for project in deploy_engine.PROJECTS:
            with self.subTest(project=project), tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                self.assertEqual(deploy_engine.installed_project(root), deploy_engine.PROJECT)
                (root / "srv" / project).mkdir(parents=True)
                plan = {**self.plan, "project": project}
                initial = {**self.before, "plan": plan, "compose": deploy_engine.build_compose(plan)}
                paths = {name: root / f"{name}.json" for name in initial}
                for name, value in initial.items():
                    updater.save(paths[name], value)
                data = {"mongodb": "mongo-original", "redis": "redis-original"}
                def read():
                    return {key: json.loads(path.read_text()) for key, path in paths.items()}
                with (
                    patch.object(updater, "paths", return_value=paths),
                    patch.object(updater, "start_app"),
                    patch.object(updater, "probe"),
                    patch.object(updater, "resources", return_value=data),
                ):
                    transactions = []
                    for sha, digest in (("b", "4"), ("c", "5")):
                        self.assertEqual(deploy_engine.installed_project(root), project)
                        before = read()
                        manifest = {**self.manifest, "commit": sha * 40, "registryImages": {
                            **self.images, "app": self.images["app"][:-64] + digest * 64}}
                        after = updater.candidate_documents(before, manifest)
                        updater.write_docs(root, after, before)
                        transactions.append({"before": before, "after": after, "resources": data})
                        updated = read()["compose"]
                        self.assertEqual(updated["name"], project)
                        self.assertEqual(updated["volumes"], initial["compose"]["volumes"])
                        for service in data:
                            self.assertEqual(updated["services"][service], initial["compose"]["services"][service])
                    for transaction in reversed(transactions):
                        journal = root / "transaction.json"
                        updater.save(journal, transaction)
                        updater.rollback(root, journal, transaction)
                        self.assertEqual(read(), transaction["before"])
                    self.assertEqual(read(), initial)
                for name in deploy_engine.PROJECTS:
                    (root / "srv" / name).mkdir(exist_ok=True)
                with self.assertRaises(deploy_engine.DeployPlanError):
                    deploy_engine.installed_project(root)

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

    def test_signed_private_history_needs_no_github_access(self):
        statement = {"repository": "NewOwner/NewProject", "repositoryId": "778866",
                     "commit": self.target, "firstParentHistory": ["c"*40, self.current]}
        with patch.object(updater.urllib.request, "build_opener") as connection:
            updater.descendant(self.current, self.target, statement)
            for change in ({"firstParentHistory": ["d"*40]}, {"firstParentHistory": [self.target, self.current]},
                           {"firstParentHistory": [self.current, None]}, {"commit": "c"*40},
                           {"repositoryId": "0"}, {"repository": "../untrusted"}):
                with self.assertRaises(updater.UpdateError):
                    updater.descendant(self.current, self.target, {**statement, **change})
            connection.assert_not_called()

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
