"""Crash/retry lab. No production credentials, clients, network or Docker socket."""
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("source_release", ROOT / "scripts/ci/aws-source-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
watch = release.module("aws-source-recovery")
A, B, C = ("a" * 40, "b" * 40, "c" * 40)
IMAGE, OLD = "sha256:" + "e" * 64, "sha256:" + "f" * 64
REPO = "example/project"


class RecoveryLab(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.state = Path(tmp.name)
        for change in (patch.object(release, "STATE", self.state), patch.object(release, "PROGRESS", self.state / "runs"),
                       patch.object(release, "HOST_UPDATE", self.state), patch.object(release, "MODE", self.state / "mode"),
                       patch.dict(os.environ, {"UPDATE_GITHUB_REPOSITORY": REPO, "UPDATE_GITHUB_REPOSITORY_ID": "124"}),
                       patch.object(watch.time, "sleep"), patch.object(watch, "private", side_effect=lambda p, *args: p)):
            change.start()
            self.addCleanup(change.stop)
        release.PROGRESS.mkdir()
        self.directory = self.state / (B + "-" + "1" * 32)
        self.directory.mkdir()
        self.j = {"sha": B, "old_sha": A, "old_runtime_sha": A, "image": IMAGE, "old_images": {"app": OLD},
                  "state": "transitioning", "guard": {"version": 1, "environment": "production"},
                  "productionAttempt": {"repository": REPO, "repositoryId": 124, "runId": "53184934083", "attempt": "1"},
                  "directory": str(self.directory), "backup": {"id": "2027-01", "checksummed": True, "filesVerified": True},
                  "lease": "test", "recovery": {"sequence": 0, "attempts": 0, "phase": "armed"}}
        self.r = release.Production(B)
        self.r.git = Mock(return_value="git@github-quangit-aws:" + REPO + ".git")
        self.r.command = Mock()
        self.r.restore_writers = Mock()
        self.r.finish_recovery_fleet = Mock()
        self.r.smoke = Mock()
        self.r.release_capacity = Mock()
        self.evidence = {"state": "VERIFIED", "deployedSha": A, "image": OLD, "recoveryRouted": True}
        self.r.scope_runtime = Mock(return_value=self.evidence)
        self.engine = watch.Recovery(release, self.r)
        self.engine.check = Mock(return_value=True)
        self.engine.verify_backup = Mock()
        self.engine.verify_runtime = Mock()
        self.engine.verify_source = Mock()
        self.r.recovery = self.engine
        release.atomic(self.directory / "recovery-seal.json", release.canonical({"sha256": self.engine.seal(self.j)}))
        self.r.mark(self.j, "transitioning")
        self.receipt = release.PROGRESS / "53184934083-1.json"
        release.atomic(self.receipt, release.canonical({"sha": B, "phase": "start_app"}))

    def current(self):
        return watch.record(self.state / "state.json")

    def test_1068_abc_ci_recovers_then_confirms_once_without_restart(self):
        j = self.current()
        j["failure"] = {"step": "fleet_end", "reason": "fleet_release_end_blocked:main_sha_changed"}
        self.engine.check.return_value = False
        self.r.scope_runtime.side_effect = [{"recoveryRouted": False}, {"recoveryRouted": False}] + [self.evidence] * 5
        self.r.finish_recovery_fleet.side_effect = [
            release.Blocked("fleet_release_end_blocked:github_ci_unavailable"), None]
        with self.assertRaisesRegex(release.Blocked, "github_ci_unavailable"):
            self.engine.recover(j, "restore", inline=True)
        j = self.current()
        self.assertEqual(j["state"], "recovery_required")
        self.assertEqual(j["failure"]["step"], "fleet_end")
        self.assertEqual(j["recovery"]["phase"], "waiting_ci")
        self.assertEqual(j["recovery"]["attempts"], 1)
        self.engine.check.return_value = True
        self.engine.reconcile(j, "restore")  # not due yet
        with patch.object(watch.time, "time", return_value=j["recovery"]["next"] + 1):
            for _ in range(3):
                self.engine.reconcile(self.current(), "restore")
        self.assertEqual(self.current()["state"], "rolled_back")
        result = watch.record(self.receipt)
        self.assertEqual((result["targetSha"], result["runtime"]["deployedSha"]), (B, A))
        self.assertEqual(result["reason"], j["failure"]["reason"])
        self.assertEqual(self.r.finish_recovery_fleet.call_count, 2)
        self.r.restore_writers.assert_called_once()
        self.r.smoke.assert_called_once_with(A)
        self.assertEqual(len(watch.record(self.receipt.with_suffix(".journal.json"))["entries"]), 1)

    def test_power_loss_after_fleet_and_before_receipt(self):
        self.r.scope_runtime.side_effect = [{"recoveryRouted": False}] + [self.evidence] * 4
        self.r.finish_recovery_fleet.side_effect = SystemExit("lost ssh after routing")
        with self.assertRaises(SystemExit):
            self.engine.reconcile(self.current(), "confirm")
        self.engine.reconcile(self.current(), "confirm")
        self.r.finish_recovery_fleet.assert_called_once()
        self.r.restore_writers.assert_not_called()
        self.assertEqual(self.current()["state"], "rolled_back")
        self.r.release_capacity.assert_called_once()

    def test_late_route_mismatch_never_claims_success(self):
        self.r.scope_runtime.side_effect = [self.evidence] * 3 + [{**self.evidence, "deployedSha": B}]
        with self.assertRaisesRegex(release.Blocked, "recovery_route_pending"):
            self.engine.reconcile(self.current(), "restore")
        self.assertEqual(self.current()["state"], "recovery_required")
        self.assertNotIn("runtime", watch.record(self.receipt))
        self.r.release_capacity.assert_not_called()

    def test_reboot_budget_consumed_before_mutation_even_after_process_death(self):
        self.engine.check.return_value = False
        self.r.restore_writers.side_effect = SystemExit("reboot")
        with patch.object(release, "production_update", return_value=watch.nullcontext()):
            for attempt in (1, 2):
                with self.assertRaises(SystemExit):
                    self.engine.recover(self.current(), "restore", inline=attempt == 1)
                self.assertEqual(self.current()["recovery"]["attempts"], attempt)
                self.assertTrue((self.directory / ("restore-" + str(attempt))).is_file())
            with self.assertRaisesRegex(release.Blocked, "exhausted"):
                self.engine.reconcile(self.current(), "restore")
            self.engine.reconcile(self.current(), "restore")
        self.assertEqual(self.r.restore_writers.call_count, 2)
        self.assertTrue(self.current()["recovery"]["blocked"])

    def test_no_retry_for_unsafe_migration_or_data_change(self):
        self.engine.check.return_value = False
        self.r.restore_writers.side_effect = release.Blocked("recovery_migration_incompatible")
        with self.assertRaisesRegex(release.Blocked, "migration"):
            self.engine.recover(self.j, "restore", inline=True)
        self.engine.reconcile(self.current(), "restore")
        self.r.restore_writers.assert_called_once()
        self.r.finish_recovery_fleet.assert_not_called()
        self.assertEqual(watch.record(self.engine.status)["phase"], "blocked")

    def test_invalid_journal_never_authorizes_or_writes_state(self):
        for key, value in (("old_sha", C), ("directory", "/other/path"), ("image", OLD),
                           ("backup", {}), ("previous_editor", {"owner": "x"})):
            with self.subTest(key=key), self.assertRaises((release.Blocked, KeyError)):
                self.engine.reconcile({**self.current(), key: value}, "restore")
        self.r.restore_writers.assert_not_called()
        self.assertEqual(self.current()["state"], "transitioning")

    def test_observe_and_confirm_limits(self):
        for mode, healthy, expected in (("observe", False, "would_restore"), ("observe", True, "would_confirm"),
                                        ("confirm", False, "needs_restore")):
            self.engine.check.return_value = healthy
            self.engine.reconcile(self.current(), mode)
            self.assertEqual(watch.record(self.engine.status)["phase"], expected)
            self.assertEqual(self.current()["state"], "transitioning")
        self.r.restore_writers.assert_not_called()
        self.r.finish_recovery_fleet.assert_not_called()
        self.engine.verify_source.assert_not_called()

    def test_no_new_activation_authority_from_timer_and_three_distinct_runs_required(self):
        self.assertEqual(self.engine.mode(), "observe")
        release.atomic(self.engine.policy, release.canonical(dict(mode="restore", repository=REPO, repositoryId=124)))
        j = self.current()
        j["state"] = "active"
        self.r.scope_runtime.return_value = {"state": "VERIFIED", "deployedSha": B, "image": IMAGE}
        for n in ("1", "1", "2"):
            j["productionAttempt"]["runId"] = n
            release.atomic(self.directory / "recovery-seal.json", release.canonical({"sha256": self.engine.seal(j)}))
            self.engine.reconcile(j, "observe")
        with self.assertRaises(release.Blocked):
            self.engine.mode()
        j["productionAttempt"]["runId"] = "3"
        release.atomic(self.directory / "recovery-seal.json", release.canonical({"sha256": self.engine.seal(j)}))
        self.engine.reconcile(j, "observe")
        self.assertEqual(self.engine.mode(), "restore")
        self.r.scope_runtime.return_value = {"state": "UNKNOWN"}
        self.engine.reconcile(j, "restore")
        self.assertEqual(watch.record(self.engine.status)["phase"], "post_verification_pending")
        self.r.restore_writers.assert_not_called()

    def test_source_c_checked_against_pinned_bundle_never_executed(self):
        self.r.git.return_value = C
        self.r.command.side_effect = lambda *args, **kw: (ROOT / args[-1].split(":")[1]).read_bytes()
        self.r.prepare_public_recovery = Mock()
        watch.Recovery.verify_source(self.engine, self.j)
        self.r.prepare_public_recovery.assert_called_once_with(C, self.j)
        self.assertEqual((self.j["old_sha"], self.j["sha"], self.j["recovery"]["source"]), (A, B, C))
        self.r.command.side_effect = None
        self.r.command.return_value = b"unapproved"
        with self.assertRaisesRegex(release.Blocked, "bundle_changed"):
            watch.Recovery.verify_source(self.engine, self.j)
        self.r.prepare_public_recovery.assert_called_once()

    def test_signal_delays_and_no_unbounded_retry(self):
        action = {"attempts": 0}
        for i, delta in enumerate([60, 120] + [300] * 10):
            self.assertEqual(watch.backoff(action, "release_ci_blocked:github_ci_unavailable", 1000), "waiting_ci")
            self.assertEqual(action["next"], 1000 + delta)
        self.assertEqual(watch.backoff(action, "github_ci_unavailable", 1000), "blocked")
        self.assertTrue(action["blocked"])
        self.assertEqual(action["attempts"], 0)

    def test_lock_excludes_second_writer_and_is_inherited(self):
        path = self.state / "lock"
        with path.open("w+") as lease:
            self.r.lock_fd = lease.fileno()
            fcntl.flock(lease, fcntl.LOCK_EX)
            with path.open() as second:
                with self.assertRaises(BlockingIOError):
                    fcntl.flock(second, fcntl.LOCK_EX | fcntl.LOCK_NB)
            release.Production.command(self.r, "python3", "-c",
                                       "import os; os.fstat(" + str(lease.fileno()) + ")")

    def test_bad_data_and_verifier_block_before_stop(self):
        self.engine.check.side_effect = release.Blocked("recovery_data_changed")
        with self.assertRaisesRegex(release.Blocked, "recovery_data_changed"):
            self.engine.reconcile(self.current(), "restore")
        self.r.restore_writers.assert_not_called()
        self.engine.verify_source.assert_not_called()

    def test_queue_preserves_exact_request_and_rechecks_main(self):
        self.engine.mode = lambda: "queue"
        self.r.sha = C
        self.r.git.return_value = C
        ticket = self.state / "pending-deploy.json"
        receipt = release.PROGRESS / "21-1.json"
        with patch.object(release, "progress_receipt", return_value=(receipt, C, "21", "1")), \
                patch.dict(os.environ, {"ISMD5_RELEASE_ENTRY": "admin"}), (self.state / "lock").open("w+") as lock:
            def finish(_):
                self.assertEqual(watch.record(ticket)["sha"], C)
                self.r.mark(self.j, "rolled_back")
            watch.time.sleep.side_effect = finish
            self.engine.wait_for_turn(lock)
            self.assertEqual(watch.record(ticket)["state"], "admitted")
            self.r.mark(self.j, "transitioning")
            with self.assertRaisesRegex(release.Blocked, "already_queued"):
                self.engine.wait_for_turn(lock)
        self.assertEqual(watch.record(ticket)["source"], "admin")

    def test_owner_scope_and_failed_payload_quarantine(self):
        self.r.mark({**self.j, "failure": {"reason": "docker_provider_check_failed"}}, "rolled_back")
        self.r.sha = C
        analysis = {"baselineSha": A, "targetSha": C}
        with patch.dict(os.environ, {"ISMD5_RELEASE_ENTRY": "auto", "ISMD5_RELEASE_OWNER": "admin"}):
            with self.assertRaisesRegex(release.Blocked, "admin_release_owned"):
                self.engine.admit(analysis)
        self.r.command.return_value = json.dumps({"state": "UPDATE_AVAILABLE", "complete": True, "applicationFixInputs": 0})
        with self.assertRaisesRegex(release.Blocked, "unchanged"):
            self.engine.admit(analysis)
        self.r.mark({**self.j, "failure": {"reason": "fleet_release_end_blocked:main_sha_changed"}}, "rolled_back")
        self.engine.admit(analysis)
        with self.assertRaisesRegex(release.Blocked, "baseline_changed"):
            self.engine.admit({"baselineSha": B, "targetSha": C})


    def test_broken_backup_changed_mount_swapped_image_and_replayed_journal_fail_closed(self):
        import hashlib
        import runpy
        with patch.dict(os.environ):
            fixture = runpy.run_path(str(ROOT / "test/unit/aws-source-release.test.py"))["fixture"]
        self.exercise_seal(fixture, hashlib)

    def exercise_seal(self, fixture, hashlib):
        # Simulate only ownership in an unprivileged checkout. Use real files, the complete
        # Compose blueprint and the same seal and checksum routines used by systemd.
        self.j["backup"]["id"] = "2027-01-02T01-02-03.000Z-000001"
        base = self.state / "snapshots"
        snap = base / self.j["backup"]["id"]
        (snap / "mongodb").mkdir(parents=True)
        def write(name, data):
            (snap / name).write_bytes(data)
            return {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        row = {**write("mongodb/orders.ndjson", b'{"order":1,"balance":42}'), "name": "orders"}
        info = {"source": write("source.tar.gz", b"server-code"), "files": write("files.tar.gz", b"upload"),
                "database": {"collections": [row]}}
        write("mongodb/manifest.json", release.canonical(info["database"]))
        write("backup.json", release.canonical(info))
        (self.directory / "helpers").mkdir()
        (self.directory / "controller").mkdir()
        (self.directory / "migrations.before").write_text("fixture")
        compose = self.directory / "compose.before.json"
        compose.write_bytes(release.canonical(fixture()[0]))
        self.j.update(old_images={n: OLD for n in release.APPLICATION}, data_ids={n: n for n in release.DATA},
                      helper_absent=[])
        states = {n: {"Mounts": [{"Source": str(base), "Destination": "/app/backups", "Type": "volume", "RW": True}],
                      "State": {"Health": {"Status": "healthy"}}, "Image": release.DATA_IMAGES.get(n, OLD), "Id": n,
                      "Config": {"Env": ["RELEASE_SHA=" + A]}} for n in (*release.APPLICATION, *release.DATA)}
        self.r.states = states
        self.r.git.side_effect = lambda *args: {"config": "git@github-quangit-aws:" + REPO + ".git",
                                                "status": "", "rev-parse": A}[args[0]]
        self.r.command.side_effect = lambda *args, **kw: (
            OLD if args[1] == "image" else json.dumps([states[args[-1][len(release.PROJECT) + 1:-2]]]))
        with patch.object(watch, "digest", side_effect=lambda f: hashlib.sha256(f.read_bytes()).hexdigest()), \
                patch.object(release, "COMPOSE", compose):
            self.engine.arm(self.j)
            self.assertTrue(watch.Recovery.check(self.engine, self.j))
            watch.Recovery.verify_backup(self.engine, self.j)
            for key, field, replacement, expected in (
                (states["mongodb"], "Id", "unrelated", "data_changed"),
                (states["redis"]["Mounts"][0], "Source", "foreign-volume", "data_changed"),
                (states["app"], "Image", IMAGE, "writer_unknown"),
                (self.j, "lease", "modified", "record_changed")):
                saved = key[field]
                key[field] = replacement
                with self.assertRaisesRegex(release.Blocked, expected):
                    watch.Recovery.check(self.engine, self.j)
                key[field] = saved
            write("files.tar.gz", b"broken")
            with self.assertRaisesRegex(release.Blocked, "backup_changed"):
                watch.Recovery.verify_backup(self.engine, self.j)
            (self.directory / "controller/scripts/verify-release-ci.php").write_text("tampered")
            with self.assertRaisesRegex(release.Blocked, "file_changed"):
                watch.Recovery.check(self.engine, self.j)
            self.r.restore_writers.assert_not_called()
            self.assertEqual((snap / "mongodb/orders.ndjson").read_bytes(), b'{"order":1,"balance":42}')

    def test_queue_never_moves_manual_target_when_main_changes(self):
        self.engine.mode = lambda: "queue"
        self.r.sha = C
        self.r.git.return_value = "e" * 40
        receipt = release.PROGRESS / "200-1.json"
        with patch.object(release, "progress_receipt", return_value=(receipt, C, "200", "1")), \
                patch.dict(os.environ, {"ISMD5_RELEASE_ENTRY": "admin"}), (self.state / "lock").open("w+") as lock:
            watch.time.sleep.side_effect = lambda _: self.r.mark(self.j, "rolled_back")
            with self.assertRaisesRegex(release.Blocked, "main_sha_changed"):
                self.engine.wait_for_turn(lock)
        ticket = watch.record(self.state / "pending-deploy.json")
        self.assertEqual((ticket["state"], ticket["sha"]), ("main_sha_changed", C))

    def test_timer_is_bounded_and_has_no_ssh_or_dispatch(self):
        units = watch.service_files(self.state)
        self.assertIn("OnBootSec=30s", units["timer"])
        self.assertIn("OnUnitActiveSec=60s", units["timer"])
        self.assertIn("NoNewPrivileges=yes", units["service"])
        self.assertNotIn("ssh", units["service"])
        self.assertNotIn("dispatch", units["service"])
        self.assertIn("scripts/verify-release-ci.php", watch.FILES)


if __name__ == "__main__":
    unittest.main(verbosity=2)
