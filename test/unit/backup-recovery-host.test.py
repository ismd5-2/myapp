import importlib.util
from pathlib import Path
import unittest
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

if __name__ == "__main__": unittest.main()
