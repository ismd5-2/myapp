"""Lifecycle comparison tests using only synthetic checkpoint records."""
from copy import deepcopy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lab_checkpoint import LabError, compare


class CheckpointTest(unittest.TestCase):
    def setUp(self):
        self.before = {
            "schemaVersion": 1,
            "kind": "standalone-runtime-checkpoint",
            "profile": "full-services",
            "domain": "node.lab.example",
            "installId": "unique-installation",
            "bootId": "boot-a",
            "commit": "a" * 40,
            "volumes": {"mongo_data": {"name": "quangit-standalone_mongo_data", "createdAt": "volume-time"}},
            "containers": {
                name: {"image": "image-a", "startedAt": "start-a", "id": name}
                for name in ("app", "mongodb", "mongo-init", "redis", "vps-manager")
            },
        }
        self.upgrade = deepcopy(self.before)
        self.upgrade["commit"] = "b" * 40
        for name in ("app", "vps-manager"):
            self.upgrade["containers"][name] = {"image": "image-b", "startedAt": "start-b", "id": name + "-b"}

    def test_upgrade_and_rollback_keep_data_containers_and_volumes(self):
        compare(self.before, self.upgrade, "upgrade")
        compare(self.upgrade, self.before, "rollback")

    def test_same_release_and_unexpected_redis_restart_are_rejected(self):
        with self.assertRaisesRegex(LabError, "two distinct releases"):
            compare(self.before, self.before, "upgrade")
        self.upgrade["containers"]["redis"]["startedAt"] = "start-b"
        with self.assertRaisesRegex(LabError, "recreated or restarted"):
            compare(self.before, self.upgrade, "upgrade")

    def test_replaced_volume_at_same_name_is_rejected(self):
        self.upgrade["volumes"]["mongo_data"]["createdAt"] = "different-volume-time"
        with self.assertRaisesRegex(LabError, "volume identities"):
            compare(self.before, self.upgrade, "upgrade")

    def test_reboot_requires_changed_boot_and_restarted_runtime_with_same_images(self):
        after = deepcopy(self.before)
        with self.assertRaisesRegex(LabError, "boot identity"):
            compare(self.before, after, "reboot")
        after["bootId"] = "boot-b"
        with self.assertRaisesRegex(LabError, "did not restart"):
            compare(self.before, after, "reboot")
        for name, state in after["containers"].items():
            if name != "mongo-init":
                state["startedAt"] = "start-b"
        compare(self.before, after, "reboot")
        after["containers"]["app"]["image"] = "image-b"
        with self.assertRaisesRegex(LabError, "same image set"):
            compare(self.before, after, "reboot")


if __name__ == "__main__":
    unittest.main()
