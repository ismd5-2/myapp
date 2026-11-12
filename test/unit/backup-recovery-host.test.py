import importlib.util
from pathlib import Path
import unittest
import tempfile
import datetime
import os
import json
from types import SimpleNamespace

spec = importlib.util.spec_from_file_location("backup_host", Path(__file__).parents[2] / "scripts/backup-recovery-host.py")
host = importlib.util.module_from_spec(spec)
spec.loader.exec_module(host)

class Driver:
    def __init__(self, fail="", rollback_fail=False):
        self.events = []
        self.fail = fail
        self.rollback_fail = rollback_fail
    def prepare(self, job):
        self.events.append("prepare")
        if self.fail == "prepare": raise RuntimeError("invalid_signature")
        return {"rollbackId": "checkpoint"}
    def transition(self, job, journal):
        self.events.append("transition")
        if self.fail == "transition": raise RuntimeError("readiness_failed")
        self.mark(job, status="success")
    def rollback(self, job, journal):
        self.events.append("rollback")
        if self.rollback_fail: raise RuntimeError("disk_error")
        self.mark(job, status="rolled_back")
    def mark(self, job, **patch):
        self.events.append(patch["status"])

class Transaction(unittest.TestCase):
    def test_success_only_after_transition(self):
        d = Driver()
        host.execute(d, "a" * 32)
        self.assertEqual(d.events, ["prepare", "transition", "success"])
    def test_preflight_rejection_never_mutates_data(self):
        d = Driver(fail="prepare")
        host.execute(d, "a" * 32)
        self.assertEqual(d.events, ["prepare", "rejected"])
    def test_post_apply_failure_rolls_back(self):
        d = Driver(fail="transition")
        host.execute(d, "a" * 32)
        self.assertEqual(d.events, ["prepare", "transition", "rollback", "rolled_back"])
    def test_failed_rollback_keeps_rescue_fence(self):
        d = Driver(fail="transition", rollback_fail=True)
        host.execute(d, "a" * 32)
        self.assertEqual(d.events[-1], "recovery_required")

class PreviewBinding(unittest.TestCase):
    def test_changed_release_is_rejected_before_host_preflight(self):
        with tempfile.TemporaryDirectory() as directory:
            driver = object.__new__(host.Driver)
            driver.control = Path(directory)
            (driver.control / "jobs").mkdir()
            (driver.control / "jobs" / ("a" * 32 + ".json")).write_text('{"status":"queued"}')
            def require(condition, code):
                if not condition: raise RuntimeError(code)
            driver.volume = lambda *args: {"status": "queued"}
            driver.release = SimpleNamespace(**{"require": require})
            request = {"createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "currentSha": "b" * 40}
            driver.tools = lambda *args: {"request": request}
            def forbidden(): raise AssertionError("preflight must not run after a changed approval")
            driver.runtime = SimpleNamespace(git=lambda *args: "c" * 40, preflight=forbidden)
            with self.assertRaisesRegex(RuntimeError, "approved_current_release_changed"):
                driver.prepare("a" * 32)

class ToolResult(unittest.TestCase):
    def test_result_marker_excludes_application_logs(self):
        driver = object.__new__(host.Driver)
        driver.release = SimpleNamespace(PROJECT="synthetic")
        driver.runtime = SimpleNamespace(command=lambda *args, **kwargs: 'log before\nBACKUP_RECOVERY_RESULT {"ok":true}\n{"log":"after"}')
        self.assertEqual(driver.tools("inspect", "a" * 32), {"ok": True})
    def test_missing_or_duplicate_result_is_never_success(self):
        driver = object.__new__(host.Driver)
        driver.release = SimpleNamespace(PROJECT="synthetic")
        for output in ('{"ok":true}', 'BACKUP_RECOVERY_RESULT {}\nBACKUP_RECOVERY_RESULT {}'):
            driver.runtime = SimpleNamespace(command=lambda *args, **kwargs: output)
            with self.assertRaisesRegex(RuntimeError, "recovery_result_missing"):
                driver.tools("inspect", "a" * 32)

@unittest.skipUnless(os.geteuid() == 0, "chroot integration requires root; runs on isolated lab")
class VolumeConfinement(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.base = Path(self.temporary.name)
        os.chmod(self.base, 0o755)
        self.volume = self.base / "volume"
        self.volume.mkdir()
        os.chown(self.volume, 1000, 1000)
        self.outside = self.base / "outside"
        self.outside.mkdir(mode=0o777)
        os.chmod(self.outside, 0o777)
        self.sentinel = self.outside / "host.json"
        self.sentinel.write_text('{"protected":true}')
        os.chmod(self.sentinel, 0o666)
    def tearDown(self): self.temporary.cleanup()
    def call(self, operation, path="", value=None, source=None):
        return host.confined(self.volume, 1000, 1000, operation, path, value, source)
    def intact(self):
        self.assertEqual(self.sentinel.read_text(), '{"protected":true}')
        self.assertEqual(self.outside.stat().st_uid, 0)
    def test_control_directory_link_cannot_change_host(self):
        (self.volume / ".control").symlink_to(self.outside)
        with self.assertRaisesRegex(RuntimeError, "recovery_volume_io_failed"):
            self.call("write", "host.json", {"changed": True})
        self.intact()
    def test_nested_directory_link_cannot_change_host(self):
        self.call("ensure", "jobs")
        (self.volume / ".control" / "source").symlink_to(self.outside)
        source = self.base / "archive"
        source.write_bytes(b"synthetic")
        with self.assertRaisesRegex(RuntimeError, "recovery_volume_io_failed"):
            self.call("copy", "source/host.json", source=source)
        self.intact()
    def test_leaf_link_is_replaced_without_following(self):
        self.call("ensure", "jobs")
        leaf = self.volume / ".control" / "host.json"
        leaf.symlink_to(self.sentinel)
        self.call("write", "host.json", {"safe": True})
        self.assertFalse(leaf.is_symlink())
        self.assertEqual(self.call("read", "host.json"), {"safe": True})
        self.intact()
    def test_read_link_cannot_exfiltrate_host(self):
        self.call("ensure", "jobs")
        (self.volume / ".control" / "host.json").symlink_to(self.sentinel)
        with self.assertRaisesRegex(RuntimeError, "recovery_volume_io_failed"):
            self.call("read", "host.json")
        self.intact()
    def test_copy_and_queue_use_volume_owner(self):
        self.call("ensure", "jobs")
        source = self.base / "archive"
        source.write_bytes(b"synthetic archive")
        self.call("copy", "source/a.tar.gz", source=source)
        archive = self.volume / ".control/source/a.tar.gz"
        self.assertEqual(archive.read_bytes(), b"synthetic archive")
        self.assertEqual(archive.stat().st_uid, 1000)
        job = "a" * 32 + ".json"
        self.call("write", "jobs/" + job, {"status": "queued"})
        self.assertEqual(self.call("list", "jobs"), [job])
    def test_private_atomic_ignores_predictable_temp_link(self):
        target = self.base / "private.json"
        target.with_name("private.json.tmp").symlink_to(self.sentinel)
        host.atomic(target, {"safe": True})
        self.assertEqual(json.loads(target.read_text()), {"safe": True})
        self.intact()

if __name__ == "__main__": unittest.main()
