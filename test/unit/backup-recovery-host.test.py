import importlib.util
from pathlib import Path
import unittest
import tempfile
import datetime
import os
import json
import hashlib
import io
import re
import subprocess
import tarfile
import threading
import uuid
from types import SimpleNamespace
from unittest import mock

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

class PartialSelection(unittest.TestCase):
    def test_only_selected_component_enters_transition_or_rollback(self):
        for kind, name, expected in [
                ("collection", "orders", "database"),
                ("file", "public/uploads/a.png", "runtime-files"),
                ("folder", "public/uploads/assets", "runtime-files")]:
            request = {"scope": "partial", "components": [kind, name]}
            self.assertEqual(host.data_components(request), [expected])
            self.assertFalse(host.recovery_selection(request)["code"])
        for components in [None, [], ["collection"], ["code", "x"], ["collection", "a", "b"]]:
            with self.assertRaises(RuntimeError):
                host.recovery_selection({"scope": "partial", "components": components})


class ErrorCodes(unittest.TestCase):
    """BK5: failures map to specific, stable codes instead of recovery_failed."""

    def test_specific_codes_pass_through(self):
        for code in ("recovery_image_identity", "command_failed:docker",
                     "backup_source_image_mismatch", "approved_current_release_changed"):
            self.assertEqual(host.error_code(RuntimeError(code)), code)

    def test_generic_payloads_collapse_to_specific_codes(self):
        self.assertEqual(host.error_code(RuntimeError("No such image: sha256:abc")),
                         "recovery_image_missing")
        self.assertEqual(host.error_code(RuntimeError("Cannot connect to the Docker daemon")),
                         "docker_service_unavailable")
        self.assertEqual(host.error_code(RuntimeError("docker build failed: exit 1")),
                         "recovery_image_build_failed")

    def test_unknown_payload_falls_back_to_recovery_failed(self):
        self.assertEqual(host.error_code(RuntimeError("something totally unexpected")),
                         "recovery_failed")
        self.assertEqual(host.error_code(RuntimeError("")), "recovery_failed")

    def test_install_waits_for_a_busy_deployment_lock(self):
        with mock.patch.object(host.fcntl, "flock", side_effect=[BlockingIOError, None]) as lock, \
             mock.patch.object(host.time, "sleep") as sleep:
            self.assertTrue(host.wait_for_install_lock(object(), 5))
        self.assertEqual(lock.call_count, 2)
        sleep.assert_called_once()

    def test_install_reports_a_lock_that_never_clears(self):
        with mock.patch.object(host.fcntl, "flock", side_effect=BlockingIOError), \
             mock.patch.object(host.time, "monotonic", side_effect=[10, 15]):
            self.assertFalse(host.wait_for_install_lock(object(), 5))


class LabRunnerCapacity(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location(
            "recovery_docker_lab_capacity", Path(__file__).parents[1] / "integration/backup-rebuild-docker-lab.py")
        self.lab = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.lab)

    def test_only_the_disposable_hosted_runner_is_admitted(self):
        lab = self.lab
        env = {"GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "ISMD5_RECOVERY_DOCKER_LAB": "1"}
        with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(lab.os, "geteuid", return_value=0) as uid, \
             mock.patch.object(lab, "Path") as paths:
            production = paths.return_value
            production.exists.return_value = False
            production.is_symlink.return_value = False
            lab.require_disposable_runner()
            for key, invalid in (("RUNNER_ENVIRONMENT", "self-hosted"), ("GITHUB_ACTIONS", "false"),
                                 ("ISMD5_RECOVERY_DOCKER_LAB", "0")):
                previous = os.environ[key]
                os.environ[key] = invalid
                with self.assertRaisesRegex(RuntimeError, "disposable_github_hosted_lab_required"):
                    lab.require_disposable_runner()
                os.environ[key] = previous
            production.exists.return_value = True
            with self.assertRaisesRegex(RuntimeError, "disposable_github_hosted_lab_required"):
                lab.require_disposable_runner()
            production.exists.return_value = False
            production.is_symlink.return_value = True
            with self.assertRaisesRegex(RuntimeError, "disposable_github_hosted_lab_required"):
                lab.require_disposable_runner()
            production.is_symlink.return_value = False
            uid.return_value = 1000
            with self.assertRaisesRegex(RuntimeError, "disposable_github_hosted_lab_required"):
                lab.require_disposable_runner()
        with mock.patch.object(lab, "require_disposable_runner", side_effect=RuntimeError("blocked")), \
             mock.patch.object(lab, "run") as remove, self.assertRaisesRegex(RuntimeError, "blocked"):
            lab.provision_runner_disk()
        remove.assert_not_called()

    def test_wrong_checkout_cannot_provision_runner_disk(self):
        lab = self.lab
        env = {"GITHUB_WORKSPACE": "/tmp/fixture", "LAB_SHA": "expected"}
        with mock.patch.dict(os.environ, env), mock.patch.object(lab, "require_disposable_runner"), \
             mock.patch.object(lab, "run", return_value="wrong"), \
             mock.patch.object(lab, "provision_runner_disk") as provision:
            with self.assertRaisesRegex(RuntimeError, "lab_checkout_sha_mismatch"):
                lab.main()
            provision.assert_not_called()

    def test_unknown_or_missing_group_fails_before_disk_provisioning(self):
        lab = self.lab
        env = {"GITHUB_WORKSPACE": "/tmp/fixture", "LAB_SHA": "expected"}
        with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(lab, "require_disposable_runner"), \
             mock.patch.object(lab, "run", return_value="expected"), \
             mock.patch.object(lab, "provision_runner_disk") as provision:
            for value in (None, "", "all", "FULL", "scoped,full", "rollback,full"):
                if value is not None:
                    os.environ["LAB_GROUP"] = value
                with self.assertRaisesRegex(RuntimeError, "invalid_lab_group"):
                    lab.main()
            provision.assert_not_called()

    def test_three_lab_groups_require_exact_checkout_before_setup(self):
        lab = self.lab
        env = {"GITHUB_WORKSPACE": "/tmp/fixture", "LAB_SHA": "expected"}
        for group in ("scoped", "rollback", "full"):
            with self.subTest(group=group), mock.patch.dict(os.environ, {**env, "LAB_GROUP": group}, clear=True), \
                 mock.patch.object(lab, "require_disposable_runner"), mock.patch.object(lab, "print", create=True), \
                 mock.patch.object(lab, "run", return_value="expected") as git, \
                 mock.patch.object(lab, "provision_runner_disk", side_effect=RuntimeError("setup_started")):
                with self.assertRaisesRegex(RuntimeError, "setup_started"):
                    lab.main()
                git.assert_called_once_with("git", "-C", str(Path(env["GITHUB_WORKSPACE"]).resolve()), "rev-parse", "HEAD")

    def test_pulls_overlap_build_and_propagate_failures(self):
        lab = self.lab
        barrier = threading.Barrier(3, timeout=5)

        def pull(command, operation, image):
            self.assertEqual((command, operation), ("docker", "pull"))
            barrier.wait()
            if image == "redis:7-alpine":
                raise RuntimeError("pull_failed")

        with mock.patch.object(lab, "run", side_effect=pull) as calls, mock.patch("builtins.print"):
            with self.assertRaisesRegex(RuntimeError, "pull_failed"):
                lab.prepare_images(barrier.wait)
            self.assertCountEqual([c.args[2] for c in calls.call_args_list], ["mongo:7.0.45", "redis:7-alpine"])

    def test_scenario_timing_keeps_order_isolates_drivers_and_never_masks_a_failure(self):
        lab = self.lab
        drivers = []
        def first(driver):
            drivers.append(driver)
        def second(driver):
            drivers.append(driver)
        def failed(driver):
            raise RuntimeError("private_payload")

        with mock.patch.object(lab.time, "monotonic", side_effect=[0, 1, 1, 1.5, 2, 2.25]), \
             mock.patch("sys.stdout", new_callable=io.StringIO) as out:
            self.assertEqual(lab.run_scenarios((first, second), object), "first,second")
            self.assertIsNot(drivers[0], drivers[1])
            with self.assertRaisesRegex(RuntimeError, "private_payload"):
                lab.run_scenarios((failed, second), object)
            self.assertEqual(out.getvalue().splitlines(), [
                "LAB_TIMING scenario=first ms=1000", "LAB_TIMING scenario=second ms=500",
                "LAB_TIMING scenario=failed ms=250"])
            self.assertEqual(len(drivers), 2)

    def test_only_fixed_same_filesystem_ndk_is_removed(self):
        lab = self.lab
        ndk, docker = mock.MagicMock(), mock.MagicMock()
        ndk.is_symlink.return_value = False
        ndk.exists.side_effect = [True, False]
        ndk.resolve.return_value = ndk
        ndk.stat.return_value.st_dev = docker.stat.return_value.st_dev = 7
        paths = lambda name: ndk if name == "/usr/local/lib/android/sdk/ndk" else docker
        usage = [SimpleNamespace(free=16 * 1024**3 - 1), SimpleNamespace(free=16 * 1024**3)]
        with mock.patch.object(lab, "require_disposable_runner"), mock.patch.object(lab, "Path", side_effect=paths), \
             mock.patch.object(lab.shutil, "disk_usage", side_effect=usage), \
             mock.patch.object(lab, "print", create=True), mock.patch.object(lab, "run") as remove:
            lab.provision_runner_disk()
        remove.assert_called_once_with("rm", "-rf", "--one-file-system", "--", "/usr/local/lib/android/sdk/ndk",
                                       timeout=300)

    def test_runner_provision_refuses_symlink_and_insufficient_space(self):
        lab = self.lab
        ndk, docker = mock.MagicMock(), mock.MagicMock()
        capacity = SimpleNamespace(free=16 * 1024**3)
        paths = lambda name: ndk if name == "/usr/local/lib/android/sdk/ndk" else docker
        with mock.patch.object(lab, "require_disposable_runner"), mock.patch.object(lab, "Path", side_effect=paths), \
             mock.patch.object(lab.shutil, "disk_usage", return_value=capacity), \
             mock.patch.object(lab, "print", create=True), mock.patch.object(lab, "run") as remove:
            lab.provision_runner_disk()  # do not remove anything if there is already space
            ndk.is_symlink.assert_not_called()
            capacity.free -= 1
            ndk.is_symlink.return_value = True
            with self.assertRaisesRegex(RuntimeError, "lab_runner_ndk_path_unsafe"):
                lab.provision_runner_disk()
            ndk.is_symlink.return_value = False
            ndk.exists.return_value = True
            ndk.resolve.return_value = object()  # symlinked ancestor
            with self.assertRaisesRegex(RuntimeError, "lab_runner_ndk_path_unsafe"):
                lab.provision_runner_disk()
            ndk.resolve.return_value = ndk
            ndk.stat.return_value.st_dev, docker.stat.return_value.st_dev = 7, 8
            with self.assertRaisesRegex(RuntimeError, "lab_runner_capacity_insufficient"):
                lab.provision_runner_disk()  # an unrelated filesystem is never cleaned
            ndk.exists.return_value = False
            with self.assertRaisesRegex(RuntimeError, "lab_runner_capacity_insufficient"):
                lab.provision_runner_disk()
            remove.assert_not_called()


class LabDiagnostics(unittest.TestCase):
    def test_lab_mongo_state_reports_only_bounded_state_and_never_masks_failure(self):
        spec = importlib.util.spec_from_file_location(
            "recovery_docker_lab_mongo", Path(__file__).parents[1] / "integration/backup-rebuild-docker-lab.py")
        lab = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(lab)
        secret = "private_process_output"
        state = {"Running": False, "OOMKilled": True, "ExitCode": 137,
                 "Health": {"Status": "unhealthy", "Log": [secret]}, "Error": secret}
        with mock.patch.object(lab, "run", return_value=json.dumps(state)) as run:
            result = lab.lab_mongo_state("isolated")
            run.assert_called_once_with("docker", "inspect", "--format", "{{json .State}}",
                                        "isolated-mongodb-1", timeout=10)
        self.assertEqual(result, {"available": True, "running": False, "oomKilled": True,
                                  "exitCode": 137, "health": "unhealthy"})
        self.assertNotIn(secret, json.dumps(result))
        for response in (None, [], "invalid"):
            with mock.patch.object(lab, "run", return_value=json.dumps(response)):
                self.assertEqual(lab.lab_mongo_state("isolated"), {"available": False})
        with mock.patch.object(lab, "run", side_effect=RuntimeError(secret)):
            self.assertEqual(lab.lab_mongo_state("isolated"), {"available": False})

    def test_disposable_command_diagnostics_are_allowlisted(self):
        spec = importlib.util.spec_from_file_location(
            "recovery_docker_lab", Path(__file__).parents[1] / "integration/backup-rebuild-docker-lab.py")
        lab = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(lab)
        secret = "private_config_and_payload_123456789"
        failure = subprocess.CalledProcessError(
            1, ["docker", secret], output=(secret + "\n").encode(),
            stderr=("recovery_action_failed\npermission denied\n" + secret).encode())
        diagnostic = lab.lab_command_diagnostic(
            ("docker", "compose", secret, "scripts/backup-recovery.js", "verify-checkpoint", secret), failure)
        self.assertEqual(diagnostic, {"command": "docker", "operation": None, "action": "verify-checkpoint", "exit": 1,
                                      "timeout": False, "codes": ["recovery_action_failed"], "categories": ["permission_denied"]})
        self.assertNotIn(secret, json.dumps(diagnostic))
        self.assertIsNone(lab.lab_command_diagnostic(("docker", "scripts/backup-recovery.js", secret), failure)["action"])
        timed_out = subprocess.TimeoutExpired(["docker", secret], 120, output=secret.encode())
        result = lab.lab_command_diagnostic(("docker", "compose", "-p", secret, "stop", "app"), timed_out)
        self.assertEqual(result["operation"], "stop")
        self.assertTrue(result["timeout"])
        self.assertNotIn(secret, json.dumps(result))
        forged = {"stage": "verify_source", "code": "gzip_corrupt", "bytes": 18, "gzip_status": 1, "leak": secret}
        failure = subprocess.CalledProcessError(
            1, ["docker"], stderr=("LAB_CHECKPOINT_DIAGNOSTIC " + json.dumps(forged)).encode())
        result = lab.lab_command_diagnostic(("docker", "run"), failure)
        self.assertNotIn("checkpoint", result)
        self.assertNotIn(secret, json.dumps(result))

    def test_job_diagnostics_allowlist_capacity_without_private_data(self):
        spec = importlib.util.spec_from_file_location(
            "recovery_docker_lab_job", Path(__file__).parents[1] / "integration/backup-rebuild-docker-lab.py")
        lab = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(lab)
        secret = "private_config_and_payload_123456789"
        state = {"status": "rolled_back", "step": "rollback_complete", "rollbackId": secret, "extra": secret}
        diagnostic = {"code": "recovery_snapshot_capacity", "step": "isolation", "rollback": secret, "extra": secret}
        result = lab.lab_job_diagnostic(state, diagnostic)
        self.assertEqual(result, {"status": "rolled_back", "step": "rollback_complete", "error": None,
                                  "hasRollback": True,
                                  "diagnostic": {"code": "recovery_snapshot_capacity", "step": "isolation",
                                                 "rollback": "other"}})
        self.assertNotIn(secret, json.dumps(result))
        forged = lab.lab_job_diagnostic({"status": secret, "step": secret, "error": secret}, None)
        self.assertEqual([forged[key] for key in ("status", "step", "error")], ["other", "other", "other"])
        self.assertNotIn(secret, json.dumps(forged))

    def test_failed_capture_diagnostics_are_sanitized_and_do_not_prevent_cleanup(self):
        spec = importlib.util.spec_from_file_location(
            "recovery_docker_lab_capture", Path(__file__).parents[1] / "integration/backup-rebuild-docker-lab.py")
        lab = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(lab)
        with tempfile.TemporaryDirectory(prefix="private_payload_") as directory:
            stage = Path(directory) / (".capture-" + str(uuid.uuid4()))
            stage.mkdir()
            (stage / "source.tar.gz").write_bytes(b"not a gzip archive")
            script = (lab.lab_capture_diagnostics_script() +
                      'require("fs/promises").rm(process.argv[1],{recursive:true,force:true})'
                      '.catch(()=>process.exit(1))')
            result = subprocess.run(["node", "-e", script, str(stage)], capture_output=True, check=True, text=True)
            self.assertIn("LAB_CAPTURE_DIAGNOSTIC source bytes=18 gzip_status=", result.stderr)
            self.assertNotIn(directory, result.stderr)
            self.assertNotIn("not a gzip", result.stderr)
            self.assertFalse(stage.exists())

    def test_checkpoint_preloader_rethrows_and_reports_only_allowlisted_diagnostics(self):
        spec = importlib.util.spec_from_file_location(
            "recovery_docker_lab_checkpoint", Path(__file__).parents[1] / "integration/backup-rebuild-docker-lab.py")
        lab = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(lab)
        with tempfile.TemporaryDirectory(prefix="private_checkpoint_") as directory:
            archive = Path(directory) / "sensitive-name.tar.gz"
            archive.write_bytes(b"not a gzip archive")
            # The host tests run before npm ci. Stub only the observed module
            # boundary so this diagnostic test needs no installed dependencies.
            services = Path(directory) / "services"
            services.mkdir()
            (services / "backup.js").write_text(
                'exports.failure=Object.assign(Error("private error text"),{code:"Z_DATA_ERROR"});'
                'exports.verifyArchive=async()=>{throw exports.failure};'
                'exports.create=async()=>{};exports.snapshotFootprint=async()=>{};')
            (services / "backupControl.js").write_text('exports.readRequest=async()=>{};exports.digest=async()=>{};')
            script = (lab.lab_checkpoint_diagnostics_script() +
                      '(async()=>{const backup=require("./services/backup");'
                      'try{await backup.verifyArchive(process.argv[1],{kind:"source",extract:true});'
                      'process.exitCode=2}catch(e){if(e!==backup.failure)process.exitCode=3}})()')
            result = subprocess.run(["node", "-e", script, str(archive)], cwd=directory,
                                    capture_output=True, check=True, text=True)
            self.assertNotIn(directory, result.stderr)
            self.assertNotIn("sensitive-name", result.stderr)
            self.assertNotIn("not a gzip", result.stderr)
            self.assertNotIn("private error text", result.stderr)
            failure = subprocess.CalledProcessError(1, ["docker"], stderr=result.stderr.encode())
            diagnostic = lab.lab_command_diagnostic(
                ("docker", "compose", "run", "app", "node", "scripts/backup-recovery.js", "checkpoint"), failure)
            detail = diagnostic["checkpoint"][0]
            self.assertEqual(detail["stage"], "verify_source")
            self.assertEqual(detail["code"], "gzip_corrupt")
            self.assertEqual(detail["bytes"], 18)
            self.assertNotEqual(detail["gzip_status"], 0)
            self.assertNotIn(directory, json.dumps(diagnostic))

    def test_lab_apply_diagnostic_keeps_original_error_and_hides_data(self):
        spec = importlib.util.spec_from_file_location(
            "recovery_docker_lab_apply", Path(__file__).parents[1] / "integration/backup-rebuild-docker-lab.py")
        lab = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(lab)
        with tempfile.TemporaryDirectory(prefix="private_apply_") as directory:
            services = Path(directory) / "services"
            services.mkdir()
            (services / "backupControl.js").write_text("exports.readRequest=async()=>{};exports.digest=async()=>{};")
            (services / "backupVerification.js").write_text("exports.verify=async()=>{};")
            (services / "backup.js").write_text(
                'exports.failure=Object.assign(Error("private error"),{code:"EACCES"});'
                'exports.restore=async()=>{throw exports.failure};')
            script = (lab.lab_checkpoint_diagnostics_script() +
                      '(async()=>{const b=require("./services/backup");'
                      'try{await b.restore("private id","private phrase",{files:true});'
                      'process.exitCode=2}catch(e){if(e!==b.failure)process.exitCode=3}})()')
            result = subprocess.run(["node", "-e", script, "scripts/backup-recovery.js", "apply"],
                                    cwd=directory, capture_output=True, check=True, text=True)
            self.assertNotIn("private", result.stderr)
            failure = subprocess.CalledProcessError(1, ["docker"], stderr=result.stderr)
            detail = lab.lab_command_diagnostic(
                ("docker", "compose", "run", "app", "node", "scripts/backup-recovery.js", "apply"), failure)
            self.assertEqual(detail["apply"], [{"stage": "restore_runtime", "code": "access_denied",
                                                "bytes": None, "gzip_status": None}])


class SafeSource(unittest.TestCase):
    """BK13: unsafe build contexts are rejected before any Docker build."""

    def test_plain_source_is_accepted(self):
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "package.json").write_text("{}")
            Path(directory, "Dockerfile").write_text("FROM node:22-alpine\n")
            host.require_safe_source(directory)  # must not raise

    def test_symlink_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, "package.json").write_text("{}")
            Path(directory, "evil").symlink_to("/etc/passwd")
            with self.assertRaisesRegex(RuntimeError, "recovery_build_context_invalid"):
                host.require_safe_source(directory)

    def test_env_file_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            Path(directory, ".env").write_text("SECRET=x\n")
            with self.assertRaisesRegex(RuntimeError, "recovery_build_context_invalid"):
                host.require_safe_source(directory)
            Path(directory, ".env").unlink()
            for name in (".env.production", ".environment"):
                target = Path(directory, name)
                target.write_text("SECRET=x\n")
                with self.assertRaisesRegex(RuntimeError, "recovery_build_context_invalid"):
                    host.require_safe_source(directory)
                target.unlink()

    def test_env_directories_are_rejected_at_any_depth(self):
        with tempfile.TemporaryDirectory() as directory:
            nested = Path(directory, "nested")
            nested.mkdir()
            for name in (".env", ".env.example", ".environment"):
                target = nested / name
                target.mkdir()
                (target / "config").write_text("SECRET=x\n")
                with self.assertRaisesRegex(RuntimeError, "recovery_build_context_invalid"):
                    host.require_safe_source(directory)
                (target / "config").unlink()
                target.rmdir()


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
    def test_diagnostics_store_and_mirror_failures_never_mask_result(self):
        for location in ("store", "mirror"):
            d = Driver(fail="transition")
            def volume(*args): raise RuntimeError("mirror_unavailable")
            d.volume = volume
            with mock.patch.object(host, "atomic", side_effect=OSError("store") if location == "store" else None):
                host.execute(d, "a" * 32)
            self.assertEqual(d.events, ["prepare", "transition", "rollback", "rolled_back"])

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
            driver.preflight_tool_image = lambda: None
            driver.ensure_tool_protocol = lambda job: None
            driver.mark = mock.Mock()
            driver.release = SimpleNamespace(**{"require": require})
            request = {"createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "currentSha": "b" * 40}
            driver.tools = lambda *args: {"request": request}
            def forbidden(): raise AssertionError("preflight must not run after a changed approval")
            driver.runtime = SimpleNamespace(git=lambda *args: "c" * 40, preflight=forbidden)
            with self.assertRaisesRegex(RuntimeError, "approved_current_release_changed"):
                driver.prepare("a" * 32)

    def test_image_repair_precedes_inspect_and_ci_precedes_rebuild(self):
        driver = object.__new__(host.Driver)
        r = host.module()
        driver.release = r
        events = []
        current, target = "c" * 40, "b" * 40
        request = {"createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                   "currentSha": current, "targetSha": target, "scope": "full", "backupId": "backup", "digest": "f" * 64,
                   "databaseRestorePolicy": "preserve-live-task-center-v1", "dispatchPolicy": "review-before-dispatch-v1"}
        driver.volume = lambda *args: {"status": "queued"}
        driver.preflight_tool_image = lambda: events.append("repair")
        driver.ensure_tool_protocol = lambda job: events.append("protocol")
        driver.mark = lambda job, **patch: events.append(patch.get("step") or patch["phase"])
        def inspect(action, *args):
            events.append(action)
            if action == "verify-snapshot": return {"verified": True}
            return {"request": request, "envelope": {"signed": True},
                    "plan": {"backupId": "backup", "scope": "full", "digest": "f" * 64,
                    "databaseRestorePolicy": "preserve-live-task-center-v1", "dispatchPolicy": "review-before-dispatch-v1",
                    "target": {"release": {"releaseSha": target}}, "sourceArchiveSha256": "a" * 64,
                    "provenanceTrusted": True, "verification": {"result": {"sourceArchive": {"sha256": "d" * 64}}}}}
        driver.tools = inspect
        driver.freeze_for_job = lambda *args: events.append("freeze")
        def git(*args):
            events.append("git:" + args[0])
            return current if args[0] == "rev-parse" else ""
        driver.runtime = SimpleNamespace(git=git, preflight=lambda: events.append("preflight"),
            recheck=lambda: events.append("recheck"),
            command=lambda *args, **kw: events.append(("ci", args)))
        def resolve(job, sha, backup_id, checksum, provenance):
            events.append("resolve")
            self.assertEqual((sha, checksum, provenance), (target, "a" * 64, True))
            raise RuntimeError("stop_after_resolve")
        driver.resolve_image = resolve
        with self.assertRaisesRegex(RuntimeError, "stop_after_resolve"):
            driver.prepare("a" * 32)
        self.assertLess(events.index("repair"), events.index("protocol"))
        self.assertLess(events.index("protocol"), events.index("inspect"))
        self.assertLess(events.index(("ci", ("php", str(r.HOST_UPDATE / "verify-release-ci.php"), target, "--backup-recovery"))),
                        events.index("resolve"))
        self.assertLess(events.index("git:merge-base"), events.index("resolve"))

    def test_changed_approved_backup_or_target_is_rejected_before_preflight(self):
        r = host.module()
        current, target, digest = "c" * 40, "b" * 40, "a" * 64
        request = {"createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                   "currentSha": current, "targetSha": target, "scope": "custom", "backupId": "backup",
                   "components": ["code"], "digest": digest}
        for patch in ({"backupId": "different"}, {"scope": "code"}, {"components": ["database"]},
                      {"digest": "d" * 64}, {"target": {"release": {"releaseSha": "e" * 40}}}):
            with self.subTest(patch=patch):
                driver = object.__new__(host.Driver)
                driver.release = r
                driver.volume = lambda *args: {"status": "queued"}
                driver.preflight_tool_image = lambda: None
                driver.ensure_tool_protocol = lambda job: None
                driver.mark = mock.Mock()
                plan = {"backupId": "backup", "scope": "custom", "components": ["code"], "digest": digest,
                        "target": {"release": {"releaseSha": target}}, **patch}
                driver.tools = lambda *args: {"request": request, "plan": plan}
                driver.runtime = SimpleNamespace(git=lambda *args: current,
                    preflight=mock.Mock(side_effect=AssertionError("must not preflight")))
                with self.assertRaisesRegex(r.Blocked, "backup_changed"):
                    driver.prepare("a" * 32)
                driver.runtime.preflight.assert_not_called()

    def test_database_request_must_bind_the_reviewed_task_center_policy(self):
        r = host.module()
        current, policy = "c" * 40, "preserve-live-task-center-v1"
        for approved, planned in ((None, policy), ("old", policy), (policy, None), (policy, "old"), (policy, policy)):
            with self.subTest(approved=approved, planned=planned):
                driver = object.__new__(host.Driver)
                driver.release = r
                driver.volume = lambda *args: {"status": "queued"}
                driver.preflight_tool_image = lambda: None
                driver.ensure_tool_protocol = lambda job: None
                driver.mark = mock.Mock()
                request = {"createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                           "currentSha": current, "targetSha": current, "scope": "database", "components": None,
                           "backupId": "backup", "digest": "f" * 64, "databaseRestorePolicy": approved}
                plan = {"backupId": "backup", "scope": "database", "components": None, "digest": "f" * 64,
                        "databaseRestorePolicy": planned, "target": {"release": {"releaseSha": current}}}
                if approved != planned:
                    request["dispatchPolicy"] = plan["dispatchPolicy"] = "review-before-dispatch-v1"
                driver.tools = lambda *args: {"request": request, "plan": plan}
                driver.runtime = SimpleNamespace(git=lambda *args: current,
                    preflight=mock.Mock(side_effect=AssertionError("must not preflight")))
                with self.assertRaisesRegex(r.Blocked, "backup_changed"):
                    driver.prepare("a" * 32)
                driver.runtime.preflight.assert_not_called()

    def test_rebuilt_image_is_never_pushed_when_backup_inventory_differs(self):
        driver = object.__new__(host.Driver)
        r = host.module()
        current, target, job = "c" * 40, "b" * 40, "a" * 32
        driver.release = r
        driver.volume = lambda *args: {"status": "queued"}
        driver.preflight_tool_image = lambda: None
        driver.ensure_tool_protocol = lambda job: None
        driver.mark = mock.Mock()
        request = {"createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                   "currentSha": current, "targetSha": target, "scope": "code", "backupId": "backup", "digest": "a" * 64}
        plan = {"backupId": "backup", "scope": "code", "digest": "a" * 64,
                "target": {"release": {"releaseSha": target}}, "sourceArchiveSha256": "d" * 64,
                "provenanceTrusted": True, "verification": {"result": {"sourceArchive": {"sha256": "e" * 64}}}}
        driver.tools = lambda action, *args: ({"verified": True} if action == "verify-snapshot" else
                                              {"request": request, "plan": plan, "envelope": {"signed": True}})
        driver.freeze_for_job = lambda *args: None
        driver.runtime = SimpleNamespace(
            git=lambda *args: current if args[0] == "rev-parse" else "",
            preflight=lambda: None, recheck=lambda: None,
            command=lambda *args, **kwargs: json.dumps({"sha256": "f" * 64}) if args[0] == "docker" else "")
        def resolve(*args):
            driver.rebuilt_image = (target, "ismd5-recovery:test", "sha256:" + "1" * 64)
            return driver.rebuilt_image[-1]
        driver.resolve_image = resolve
        driver.push_recovery_image = mock.Mock()
        with self.assertRaisesRegex(r.Blocked, "backup_source_image_mismatch"):
            driver.prepare(job)
        driver.push_recovery_image.assert_not_called()

    def test_rebuilt_image_is_pushed_only_after_inventory_and_journal_exist(self):
        driver = object.__new__(host.Driver)
        r = host.module()
        current, target, job, image = "c" * 40, "b" * 40, "a" * 32, "sha256:" + "1" * 64
        request = {"createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                   "currentSha": current, "targetSha": target, "scope": "code", "backupId": "backup", "digest": "a" * 64}
        plan = {"backupId": "backup", "scope": "code", "digest": "a" * 64,
                "target": {"release": {"releaseSha": target}}, "sourceArchiveSha256": "d" * 64,
                "provenanceTrusted": True, "verification": {"result": {"sourceArchive": {"sha256": "e" * 64}}}}
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(host, "BASE", Path(directory)):
            r.COMPOSE = Path(directory) / "compose.json"
            r.COMPOSE.write_text('{"services":{}}')
            driver.release = r
            driver.volume = lambda *args: {"status": "queued"}
            driver.preflight_tool_image = lambda: None
            driver.ensure_tool_protocol = lambda job: None
            driver.mark = mock.Mock()
            driver.tools = lambda action, *args: ({"verified": True} if action == "verify-snapshot" else
                                                  {"request": request, "plan": plan, "envelope": {"signed": True}})
            def freeze(*args):
                path = Path(directory) / "jobs" / job
                path.mkdir(parents=True)
                return path
            driver.freeze_for_job = freeze
            driver.check_migration_compat = mock.Mock()
            driver.ensure_application_protocol = mock.Mock()
            states = {name: {"Image": image, "Id": name, "Mounts": []} for name in (*r.APPLICATION, *r.DATA)}
            driver.runtime = SimpleNamespace(states=states,
                git=lambda *args: current if args[0] == "rev-parse" else "", preflight=lambda: None,
                recheck=lambda: None,
                command=lambda *args, **kwargs: json.dumps({"sha256": "e" * 64}) if args[0] == "docker" else "")
            def resolve(*args):
                driver.rebuilt_image = (target, "ismd5-recovery:test", image)
                return image
            driver.resolve_image = resolve
            driver.mark = mock.Mock()
            def push(*args):
                self.assertTrue((Path(directory) / "jobs" / job / "journal.json").is_file())
                self.assertEqual(args, (job, target, "ismd5-recovery:test", image))
            driver.push_recovery_image = mock.Mock(side_effect=push)
            driver.prepare(job)
            driver.ensure_application_protocol.assert_called_once_with(image)
            driver.push_recovery_image.assert_called_once()

class ScopeAndMigration(unittest.TestCase):
    def test_dispatch_policy_is_required_on_target_and_fallback(self):
        driver = object.__new__(host.Driver)
        valid = {"dispatchPolicy": "review-before-dispatch-v1"}
        driver.tools = mock.Mock(return_value=valid)
        driver.application_protocol = mock.Mock(return_value=valid)
        driver.ensure_dispatch_policy("job", "current", "current")
        driver.application_protocol.assert_called_once_with("current", action="dispatch-policy")
        for answers in [[{}, valid], [valid, {}]]:
            driver.application_protocol.side_effect = answers
            with self.assertRaisesRegex(RuntimeError, "recovery_target_protocol_unsupported"):
                driver.ensure_dispatch_policy("job", "target", "fallback")
        driver.tools.return_value = {}
        driver.application_protocol.reset_mock()
        with self.assertRaisesRegex(RuntimeError, "recovery_target_protocol_unsupported"):
            driver.ensure_dispatch_policy("job", "target")
        driver.application_protocol.assert_not_called()

    def test_git_changes_are_counts_for_exact_revisions_only(self):
        driver = object.__new__(host.Driver)
        driver.release = SimpleNamespace(APP=Path("/source"), SHA=__import__("re").compile("[a-f0-9]{40}"))
        driver.runtime = mock.Mock()
        driver.runtime.command.return_value = b"app.js\0Dockerfile\0config/version\0migrations/id.js\0"
        a, b = "a"*40, "b"*40
        self.assertEqual(driver.release_changes(a, b),
                         {"source": 1, "configuration": 1, "migration": 1, "image": 1})
        self.assertIsNone(driver.release_changes("main", b))
        self.assertEqual(driver.release_changes(a, a)["source"], 0)
        self.assertEqual(driver.runtime.command.call_count, 1)
        driver.runtime.command.side_effect = RuntimeError()
        self.assertIsNone(driver.release_changes(a, b))

    def test_scope_matrix_and_invalid_custom_selections(self):
        cases = [
            ("full", None, (True, True, True)),
            ("database", None, (False, True, False)),
            ("code", None, (True, False, False)),
            ("runtime-files", None, (False, False, True)),
            ("custom", ["database"], (False, True, False)),
            ("custom", ["code", "database"], (True, True, False)),
            ("custom", ["database", "runtime-files"], (False, True, True)),
            ("custom", ["code", "database", "runtime-files"], (True, True, True)),
        ]
        for scope, components, expected in cases:
            with self.subTest(scope=scope, components=components):
                selected = host.recovery_selection({"scope": scope, "components": components})
                self.assertEqual((selected["code"], selected["database"], selected["files"]), expected)
        for request in ({"scope": "custom", "components": []},
                        {"scope": "custom", "components": ["database", "code"]},
                        {"scope": "custom", "components": ["code", "code"]},
                        {"scope": "full", "components": ["code"]},
                        {"scope": "other", "components": None}):
            with self.subTest(request=request), self.assertRaisesRegex(RuntimeError, "recovery_scope_invalid"):
                host.recovery_selection(request)

    def test_each_scope_uses_the_selected_image_and_database_preflight(self):
        cases = [("full", None, True, True), ("code", None, True, False),
                 ("database", None, False, True), ("runtime-files", None, False, False),
                 ("custom", ["code", "database"], True, True),
                 ("custom", ["database"], False, True),
                 ("custom", ["runtime-files"], False, False)]
        for scope, components, restores_code, restores_database in cases:
            with self.subTest(scope=scope, components=components), tempfile.TemporaryDirectory() as directory, \
                    mock.patch.object(host, "BASE", Path(directory)):
                r = host.module()
                r.COMPOSE = Path(directory) / "compose.json"
                r.COMPOSE.write_text('{"services":{}}')
                current, old, job = "c" * 40, "b" * 40, "a" * 32
                target = old if restores_code else current
                current_image, old_image = "sha256:" + "1" * 64, "sha256:" + "2" * 64
                policy = "preserve-live-task-center-v1" if restores_database else None
                request = {"createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                           "currentSha": current, "targetSha": target, "scope": scope, "components": components,
                           "databaseRestorePolicy": policy, "dispatchPolicy": "review-before-dispatch-v1" if restores_database else None,
                           "backupId": "2026-01-01T00-00-00-123Z", "digest": "f" * 64}
                plan = {"backupId": request["backupId"], "scope": scope, "components": components,
                        "databaseRestorePolicy": policy, "dispatchPolicy": "review-before-dispatch-v1" if restores_database else None,
                        "digest": request["digest"], "target": {"release": {"releaseSha": target}},
                        "sourceArchiveSha256": "a" * 64, "provenanceTrusted": True,
                        "verification": {"result": {"sourceArchive": {"sha256": "d" * 64}}}}
                driver = object.__new__(host.Driver)
                driver.release = r
                driver.volume = lambda *args: {"status": "queued"}
                driver.preflight_tool_image = lambda: None
                driver.ensure_tool_protocol = lambda job: None
                driver.mark = mock.Mock()
                driver.tools = lambda action, *args: ({"verified": True} if action == "verify-snapshot" else
                    {"request": request, "plan": plan, "envelope": {"signed": True}})
                def freeze(*args):
                    result = Path(directory) / "jobs" / job
                    result.mkdir(parents=True, exist_ok=True)
                    return result
                driver.freeze_for_job = freeze
                states = {name: {"Image": current_image, "Id": name, "Mounts": []} for name in (*r.APPLICATION, *r.DATA)}
                driver.runtime = SimpleNamespace(states=states, git=lambda *args: current if args[0] == "rev-parse" else "",
                    preflight=lambda: None, recheck=lambda: None,
                    command=lambda *args, **kwargs: json.dumps({"sha256": "d" * 64}) if args[0] == "docker" else "")
                driver.resolve_image = mock.Mock(return_value=old_image)
                driver.image_info = mock.Mock(return_value={"Config": {"Labels": {
                    "org.opencontainers.image.revision": current}}})
                driver.check_migration_compat = mock.Mock()
                driver.ensure_application_protocol = mock.Mock(side_effect=RuntimeError("recovery_target_protocol_unsupported"))
                driver.mark = mock.Mock()
                with self.assertRaisesRegex(RuntimeError, "recovery_target_protocol_unsupported"):
                    driver.prepare(job)
                driver.check_migration_compat.assert_not_called()
                self.assertFalse((Path(directory) / "jobs" / job / "journal.json").exists())
                driver.ensure_dispatch_policy = mock.Mock()
                driver.ensure_application_protocol.reset_mock(side_effect=True)
                journal = driver.prepare(job)
                self.assertEqual(journal["target"], target)
                self.assertEqual(journal["image"], old_image if restores_code else current_image)
                driver.ensure_application_protocol.assert_called_once_with(journal["image"])
                self.assertEqual(driver.ensure_dispatch_policy.called, restores_database)
                if restores_database:
                    driver.ensure_dispatch_policy.assert_called_once_with(job, journal["image"], current_image)
                self.assertEqual(journal["databaseRestore"], restores_database)
                self.assertEqual(driver.resolve_image.called, restores_code)
                checks = [mock.call(job, current, "live")]
                if restores_database: checks.append(mock.call(job, target, "backup"))
                elif restores_code: checks.append(mock.call(job, target, "live"))
                self.assertEqual(driver.check_migration_compat.call_args_list, checks)

    def test_second_migration_check_happens_after_stop_and_before_any_apply(self):
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(host, "BASE", Path(directory)):
            r = host.module()
            r.STATE = Path(directory)
            driver = object.__new__(host.Driver)
            driver.release = r
            events = []
            driver.runtime = SimpleNamespace(fleet=lambda action: events.append("fleet:" + action),
                compose=lambda *args: events.append("stop"))
            driver.tools = lambda action, *args: events.append(action)
            def check(job, sha, mode):
                events.append("check:" + mode)
                if mode == "backup": raise RuntimeError("migration_checksum_drift")
            driver.check_migration_compat = check
            driver.capture_source = mock.Mock()
            journal = {"current": "c" * 40, "target": "b" * 40, "databaseRestore": True}
            with self.assertRaisesRegex(RuntimeError, "migration_checksum_drift"):
                driver.transition("a" * 32, journal)
            self.assertEqual(events, ["maintenance", "fleet:begin", "stop", "check:live", "check:backup"])
            driver.capture_source.assert_not_called()

    def test_checkpoint_is_frozen_verified_and_journaled_before_apply(self):
        for verified_ok in (False, True):
            with self.subTest(verified=verified_ok), tempfile.TemporaryDirectory() as directory, \
                    mock.patch.object(host, "BASE", Path(directory)):
                r = host.module()
                r.STATE = Path(directory) / "release"
                r.STATE.mkdir()
                job = "a" * 32
                (Path(directory) / "jobs" / job).mkdir(parents=True)
                checkpoint_id, digest = "2026-01-01T00-00-00-123Z", "d" * 64
                snapshot = {"files": ["backup.json", "mongodb/manifest.json"], "bytes": 2}
                checkpoint = {"rollbackId": checkpoint_id, "digest": digest, "snapshot": snapshot}
                events = []
                driver = object.__new__(host.Driver)
                driver.release = r
                driver.runtime = SimpleNamespace(fleet=lambda action: events.append("fleet:" + action),
                    compose=lambda *args: events.append("stop"))
                driver.check_migration_compat = lambda *args: events.append("migration")
                driver.capture_source = lambda *args: events.append("capture")
                driver.freeze_checkpoint = lambda *args: events.append("freeze-checkpoint")
                driver.mark = lambda job, **patch: events.append(patch.get("step", "mark"))
                def tools(action, *args):
                    events.append(action)
                    if action == "checkpoint": return checkpoint
                    if action == "verify-checkpoint":
                        return {"verified": verified_ok, "digest": digest, "snapshot": snapshot}
                    if action == "apply":
                        saved = json.loads((Path(directory) / "jobs" / job / "journal.json").read_text())
                        self.assertEqual(saved["rollbackId"], checkpoint_id)
                        self.assertEqual(saved["rollbackDigest"], digest)
                        self.assertEqual(saved["startedComponents"], ["runtime-files"])
                        self.assertEqual(args[-1], ["runtime-files"])
                        raise RuntimeError("stop_before_activation")
                    return {}
                driver.tools = tools
                journal = {"current": "c" * 40, "target": "c" * 40, "databaseRestore": False,
                           "scope": "runtime-files", "startedComponents": [], "oldImages": {"app": "old"}}
                with self.assertRaisesRegex(RuntimeError if verified_ok else r.Blocked,
                                            "stop_before_activation" if verified_ok else "checkpoint_invalid"):
                    driver.transition(job, journal)
                self.assertLess(events.index("checkpoint"), events.index("freeze-checkpoint"))
                self.assertLess(events.index("freeze-checkpoint"), events.index("verify-checkpoint"))
                if verified_ok:
                    self.assertLess(events.index("verify-checkpoint"), events.index("apply"))
                else:
                    self.assertNotIn("apply", events)
                    self.assertNotIn("rollbackId", journal)

    def test_rollback_reopens_checkpoint_and_refuses_changed_digest_before_restore(self):
        r = host.module()
        job = "a" * 32
        driver = object.__new__(host.Driver)
        driver.release = r
        driver.verify_rollback_context = mock.Mock()
        driver.mark = mock.Mock()
        driver.snapshot_flags = mock.Mock()
        driver.runtime = SimpleNamespace(compose=mock.Mock(), checkout=mock.Mock(side_effect=RuntimeError("stop_after_restore")))
        journal = {"backupId": "2026-01-01T00-00-00-001Z", "rollbackId": "2026-01-01T00-00-00-002Z",
                   "rollbackDigest": "d" * 64, "current": "c" * 40, "scope": "full",
                   "startedComponents": ["runtime-files"]}
        driver.tools = mock.Mock(return_value={"verified": True, "digest": "e" * 64})
        with mock.patch.object(host, "atomic") as fence:
            with self.assertRaisesRegex(r.Blocked, "checkpoint_invalid"):
                driver.rollback(job, journal)
            self.assertEqual(fence.call_args.args[1]["state"], "backup_recovery_required")
            self.assertEqual(driver.tools.call_args_list, [mock.call("verify-checkpoint", job, journal["rollbackId"])])
            driver.runtime.checkout.assert_not_called()
            self.assertEqual((driver.snapshot_job, driver.snapshot_id), (job, journal["backupId"]))
            self.assertEqual((driver.checkpoint_job, driver.checkpoint_id), (job, journal["rollbackId"]))
            driver.tools = mock.Mock(side_effect=[{"verified": True, "digest": "d" * 64}, {}])
            with self.assertRaisesRegex(RuntimeError, "stop_after_restore"):
                driver.rollback(job, journal)
            self.assertEqual(driver.tools.call_args_list,
                             [mock.call("verify-checkpoint", job, journal["rollbackId"]),
                              mock.call("rollback", job, journal["rollbackId"], ["runtime-files"])])
            driver.tools.reset_mock()
            with self.assertRaisesRegex(r.Blocked, "recovery_journal_invalid"):
                driver.rollback(job, {**journal, "startedComponents": ["database"]})
            driver.tools.assert_not_called()


class ToolResult(unittest.TestCase):
    def test_recovery_coordinator_reuses_existing_unit_and_rejects_duplicates(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            new = host.recovery_unit(root)
            self.assertEqual(new.name, "ismd5-backup-recovery.service")
            legacy = root / "quangit-backup-recovery.service"
            legacy.touch()
            self.assertEqual(host.recovery_unit(root), legacy)
            new.touch()
            with self.assertRaisesRegex(RuntimeError, "ambiguous_recovery_service"):
                host.recovery_unit(root)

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

    def test_activated_image_must_advertise_the_same_policy_in_an_isolated_probe(self):
        driver = object.__new__(host.Driver)
        good = {"protocol": "ismd5-backup-recovery", "version": 4,
                "frozenInput": True, "frozenCheckpoint": True,
                "databaseRestorePolicy": "preserve-live-task-center-v1"}
        image = "sha256:" + "1" * 64
        command = mock.Mock(return_value="log\nBACKUP_RECOVERY_RESULT " + json.dumps(good))
        driver.runtime = SimpleNamespace(command=command)
        driver.ensure_application_protocol(image)
        args, kwargs = command.call_args
        self.assertEqual(args[:3], ("docker", "run", "--rm"))
        self.assertIn("--read-only", args)
        self.assertEqual(args[args.index("--network") + 1], "none")
        self.assertNotIn("-v", args)
        self.assertEqual(args[-4:], (image, "node", "scripts/backup-recovery.js", "protocol"))
        self.assertEqual(kwargs["timeout"], 120)
        for output in ("", "BACKUP_RECOVERY_RESULT {}", "BACKUP_RECOVERY_RESULT not-json",
                       "BACKUP_RECOVERY_RESULT " + json.dumps({**good, "version": 3}),
                       ("BACKUP_RECOVERY_RESULT " + json.dumps(good) + "\n") * 2):
            command.return_value = output
            with self.assertRaisesRegex(RuntimeError, "recovery_target_protocol_unsupported"):
                driver.ensure_application_protocol(image)
        command.side_effect = RuntimeError("image cannot run")
        with self.assertRaisesRegex(RuntimeError, "recovery_target_protocol_unsupported"):
            driver.ensure_application_protocol(image)

    def test_old_or_incomplete_tool_protocol_is_never_accepted(self):
        driver = object.__new__(host.Driver)
        job = "a" * 32
        good = {"protocol": "ismd5-backup-recovery", "version": 4,
                "frozenInput": True, "frozenCheckpoint": True,
                "databaseRestorePolicy": "preserve-live-task-center-v1"}
        driver.tools = lambda *args: good
        driver.ensure_tool_protocol(job)
        self.assertTrue(driver.supported_protocol({**good, "protocol": "quangit-backup-recovery"}))
        for value in ({}, {**good, "protocol": "other"}, {**good, "version": 3}, {**good, "version": 4.0},
                      {**good, "frozenInput": 1}, {**good, "frozenCheckpoint": False},
                      {**good, "databaseRestorePolicy": "old"}):
            driver.tools = lambda *args, value=value: value
            with self.assertRaisesRegex(RuntimeError, "recovery_tool_protocol_unsupported"):
                driver.ensure_tool_protocol(job)
        driver.tools = mock.Mock(side_effect=RuntimeError("old tool"))
        with self.assertRaisesRegex(RuntimeError, "recovery_tool_protocol_unsupported"):
            driver.ensure_tool_protocol(job)

class Installer(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        base = Path(self.tmp.name)
        self.source, self.control, self.unit = base / "stage", base / "control", base / "unit"
        self.source.mkdir(); self.control.mkdir()
        self.sha = "a" * 40
        self.image = "sha256:" + "b" * 64
        self.files = {}
        for name in host.CONTROLLER_FILES:
            path = self.source / name
            path.parent.mkdir(parents=True, exist_ok=True)
            self.files[name] = ("verified:" + name).encode()
            path.write_bytes(self.files[name])
        self.compose = base / "compose.json"
        self.compose.write_text(json.dumps({"services": {"app": {"image": self.image}}}))
        self.runtime = SimpleNamespace(sha=self.sha, repository="sample-lab/widget", git=lambda *args: self.sha,
                                       preflight=lambda: None, command=self.command)
        self.release = host.module()
        self.release.COMPOSE = self.compose
        self.release.APP = base / "app"
        self.release.Production = lambda sha: self.runtime
        self.release.atomic = lambda path, data, mode=0o600: (path.write_bytes(data), path.chmod(mode))
        for obj, name, value in ((host, "ROOT", self.source), (host, "BASE", self.control),
                                 (host, "SYSTEMD_UNIT", self.unit)):
            patch = mock.patch.object(obj, name, value)
            patch.start(); self.addCleanup(patch.stop)
        for name, value in (("module", lambda: self.release), ("private", lambda path: None),
                            ("volume_root", lambda path: None)):
            patch = mock.patch.object(host, name, value)
            patch.start(); self.addCleanup(patch.stop)
        self.systemctl = mock.patch.object(host.subprocess, "run", return_value=SimpleNamespace(returncode=0)).start()
        self.addCleanup(mock.patch.stopall)
    def command(self, *args, **kwargs):
        if args[:2] == ("docker", "inspect"):
            return json.dumps([{"Image": self.image, "Config": {"Labels": {"org.opencontainers.image.revision": self.sha}},
                                "Mounts": [{"Destination": "/app/backups", "Type": "volume", "Name": "backups",
                                            "Source": "/volume"}]}])
        if args[:3] == ("docker", "volume", "inspect"):
            return json.dumps([{"Mountpoint": "/volume"}])
        if args[0] == "git": return self.files[args[-1].split(":", 1)[1]]
        raise AssertionError(args)
    def test_verified_staging_installs_complete_controller_and_restarts_service(self):
        legacy = self.control / "controller"
        legacy.mkdir()
        (legacy / "old").write_text("old")
        host.install()
        self.assertTrue((self.control / "controller").is_symlink())
        for name, content in self.files.items():
            self.assertEqual((self.control / "controller" / name).read_bytes(), content)
        self.assertIn("Environment=UPDATE_GITHUB_REPOSITORY=sample-lab/widget", self.unit.read_text())
        self.assertEqual(json.loads((self.control / "config.json").read_text())["toolImage"], self.image)
        self.assertEqual(json.loads((self.control / "tools.json").read_text())["services"]["app"]["image"], self.image)
        commands = [call.args[0][1] for call in self.systemctl.call_args_list]
        self.assertIn("stop", commands)
        self.assertIn("restart", commands)
        self.assertEqual(commands[-1], "is-active")
        self.assertEqual(len(list(self.control.glob("controller-legacy-*"))), 1)
    def test_unverified_staging_is_rejected_before_stopping_the_old_controller(self):
        (self.source / host.CONTROLLER_FILES[0]).write_text("tampered")
        with self.assertRaisesRegex(self.release.Blocked, "recovery_installer_source_mismatch"):
            host.install()
        self.systemctl.assert_not_called()
    def test_interrupted_job_blocks_controller_replacement_before_service_stop(self):
        jobs = self.control / "jobs"
        jobs.mkdir()
        (jobs / ("a" * 32 + ".json")).write_text('{"status":"recovery_required"}')
        with self.assertRaisesRegex(self.release.Blocked, "recovery_job_requires_reconciliation"):
            host.install()
        self.systemctl.assert_not_called()
    def test_workflow_stages_the_same_dependencies_and_retries_installer_on_up_to_date(self):
        workflow = (Path(__file__).parents[2] / ".github/workflows/deploy.yml").read_text()
        for name in host.CONTROLLER_FILES: self.assertIn(name, workflow)
        self.assertIn('git show "$ISMD5_CI_VERIFIED_SHA:$RECOVERY_FILE"', workflow)
        already_current = workflow.split("up_to_date|deployed|post_verification_pending)", 1)[1]
        self.assertIn("sync_recovery", already_current.split(";;", 1)[0])
        no_op = workflow.split("no_app_changes)", 1)[1].split(";;", 1)[0]
        self.assertNotIn("sync_recovery", no_op)


class ImageRecovery(unittest.TestCase):
    def setUp(self):
        self.release = host.module()
        self.driver = object.__new__(host.Driver)
        self.driver.release = self.release
        self.image = "sha256:" + "a" * 64

    def test_image_absence_is_distinct_from_docker_failure_and_wrong_identity(self):
        r = self.release
        def missing(*args, **kwargs):
            if args[2] == "inspect": raise r.Blocked("command_failed:docker")
            return ""
        self.driver.runtime = SimpleNamespace(command=missing)
        self.assertIsNone(self.driver.image_info(self.image))
        def unavailable(*args, **kwargs): raise r.Blocked("command_failed:docker")
        self.driver.runtime.command = unavailable
        with self.assertRaisesRegex(r.Blocked, "command_failed:docker"):
            self.driver.image_info(self.image)
        def present_but_inspect_failed(*args, **kwargs):
            if args[2] == "inspect": raise r.Blocked("command_failed:docker")
            return self.image
        self.driver.runtime.command = present_but_inspect_failed
        with self.assertRaisesRegex(r.Blocked, "command_failed:docker"):
            self.driver.image_info(self.image)
        self.driver.runtime.command = lambda *args, **kw: json.dumps([{"Id": "sha256:" + "b" * 64}])
        with self.assertRaisesRegex(r.Blocked, "recovery_image_identity"):
            self.driver.image_info(self.image)

    def test_current_inspect_error_requires_independent_image_inventory(self):
        r = self.release
        args = ("docker", "image", "inspect", self.image)
        code = r.command_error(args, subprocess.CalledProcessError(1, args))
        self.assertEqual(code, "docker_image_inspect_failed")
        for listing, expected in (("sha256:" + "b" * 64, None), (self.image, code),
                                  ("truncated", "recovery_image_inventory_invalid"),
                                  (r.Blocked("inventory_unavailable"), "inventory_unavailable")):
            with self.subTest(expected=expected):
                command = mock.Mock(side_effect=[r.Blocked(code), listing])
                self.driver.runtime = SimpleNamespace(command=command)
                if expected is None:
                    self.assertIsNone(self.driver.image_info(self.image))
                else:
                    with self.assertRaisesRegex(r.Blocked, expected):
                        self.driver.image_info(self.image)
                self.assertEqual(command.call_args_list, [
                    mock.call(*args),
                    mock.call("docker", "image", "ls", "--all", "--quiet", "--no-trunc")
                ])
        command = mock.Mock(side_effect=r.Blocked("unexpected_failure"))
        self.driver.runtime = SimpleNamespace(command=command)
        with self.assertRaisesRegex(r.Blocked, "unexpected_failure"):
            self.driver.image_info(self.image)
        command.assert_called_once_with(*args)

    def test_only_a_pruned_successful_record_may_use_the_rebuild_path(self):
        with tempfile.TemporaryDirectory() as path:
            r = self.release
            r.STATE = Path(path)
            self.driver.image_info = lambda image: None
            self.driver.build_from_source = mock.Mock(return_value="rebuilt")
            with self.assertRaisesRegex(RuntimeError, "previously_deployed_image_required"):
                self.driver.resolve_image("job", "b" * 40, "backup", "c" * 64, True)
            self.driver.build_from_source.assert_not_called()
            pointer = r.STATE / "record" / "state.json"
            pointer.parent.mkdir()
            pointer.write_text(json.dumps({"state": "active", "sha": "b" * 40, "image": self.image}))
            with mock.patch.object(host, "private"):
                with self.assertRaisesRegex(r.Blocked, "recovery_source_provenance_required"):
                    self.driver.resolve_image("job", "b" * 40, "backup", "c" * 64, False)
                self.assertEqual(self.driver.resolve_image("job", "b" * 40, "backup", "c" * 64, True), "rebuilt")
            self.driver.build_from_source.assert_called_once_with("job", "b" * 40, "backup", "c" * 64)

    def test_recorded_image_identity_drift_never_falls_back_to_rebuild(self):
        with tempfile.TemporaryDirectory() as path:
            r = self.release
            r.STATE = Path(path)
            pointer = r.STATE / "record" / "state.json"
            pointer.parent.mkdir()
            pointer.write_text(json.dumps({"state": "active", "sha": "b" * 40, "image": self.image}))
            self.driver.image_info = lambda image: {"Config": {"Labels": {"org.opencontainers.image.revision": "bad"}}}
            self.driver.build_from_source = mock.Mock()
            with mock.patch.object(host, "private"):
                with self.assertRaisesRegex(r.Blocked, "recovery_image_identity"):
                    self.driver.resolve_image("job", "b" * 40, "backup", "c" * 64, True)
            self.driver.build_from_source.assert_not_called()

    def test_rebuild_uses_verified_git_context_and_runtime_repository(self):
        with tempfile.TemporaryDirectory() as path, mock.patch.object(host, "BASE", Path(path)):
            r = self.release
            self.driver.backup_root = Path(path) / "volume"
            self.driver.volume_owner = SimpleNamespace(st_uid=1000, st_gid=1000)
            self.driver.push_recovery_image = mock.Mock()
            calls = []
            sha = "b" * 40
            info = {"Id": self.image, "Architecture": "amd64", "Os": "linux", "Config": {
                "Labels": {"org.opencontainers.image.revision": sha,
                           "org.opencontainers.image.source": "https://github.com/sample-lab/widget"},
                "Env": ["RELEASE_SHA=" + sha], "User": "node"}}
            def command(*args, **kwargs):
                calls.append(args)
                return json.dumps([info]) if args[:3] == ("docker", "image", "inspect") else ""
            self.driver.runtime = SimpleNamespace(command=command, repository="sample-lab/widget")
            self.driver.verified_snapshot_source = mock.Mock(return_value=Path(path) / "frozen.tar.gz")
            with mock.patch.object(host, "extract_verified_source"), \
                 mock.patch.object(host, "verify_source_against_git") as verify:
                result = self.driver.build_from_source("job", sha, "2026-01-01T00-00-00-123", "c" * 64)
            self.assertEqual(result, self.image)
            self.driver.verified_snapshot_source.assert_called_once_with("job", "2026-01-01T00-00-00-123", "c" * 64)
            verify.assert_called_once()
            git_index = next(i for i, args in enumerate(calls) if args[:1] == ("git",))
            build_index = next(i for i, args in enumerate(calls) if args[:2] == ("docker", "build"))
            self.assertLess(git_index, build_index)
            self.assertIn("org.opencontainers.image.source=https://github.com/sample-lab/widget", calls[build_index])
            self.assertTrue(calls[build_index][-1].endswith("/canonical-source"))


class ToolImageRepair(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.base_patch = mock.patch.object(host, "BASE", self.base)
        self.base_patch.start()
        self.addCleanup(self.base_patch.stop)
        private = mock.patch.object(host, "private")
        private.start()
        self.addCleanup(private.stop)
        self.r = host.module()
        self.old, self.new = ("sha256:" + x * 64 for x in ("a", "b"))
        self.sha = "c" * 40
        self.r.STATE = self.base / "release"
        self.r.STATE.mkdir()
        host.atomic(self.r.STATE / "state.json", {"state": "active", "sha": self.sha, "image": self.new})
        self.driver = object.__new__(host.Driver)
        self.driver.release = self.r
        self.driver.tool_image = self.old
        self.driver.runtime = SimpleNamespace(git=lambda *args: self.sha, command=self.command)
        self.driver.image_info = lambda image: None if image == self.old else {
            "Config": {"Labels": {"org.opencontainers.image.revision": self.sha,
                                  "org.opencontainers.image.source": "https://github.com/sample-lab/widget"}}}
        host.atomic(self.base / "config.json", {"toolImage": self.old})
        host.atomic(self.base / "tools.json", {"services": {"app": {"image": self.old}}})
    def command(self, *args, **kwargs):
        return json.dumps([{"Image": self.new, "State": {"Running": True}, "Config": {
            "Env": ["RELEASE_SHA=" + self.sha], "Labels": {"org.opencontainers.image.revision": self.sha}}}])
    def images(self):
        return (json.loads((self.base / "config.json").read_text())["toolImage"],
                json.loads((self.base / "tools.json").read_text())["services"]["app"]["image"])
    def test_pruned_image_repairs_both_config_and_compose(self):
        self.driver.preflight_tool_image()
        self.assertEqual(self.images(), (self.new, self.new))
        self.assertEqual(self.driver.tool_image, self.new)
    def test_interruption_after_either_atomic_write_is_reconciled(self):
        original = host.atomic
        for failed_name in ("tools.json", "config.json"):
            host.atomic(self.base / "config.json", {"toolImage": self.old})
            host.atomic(self.base / "tools.json", {"services": {"app": {"image": self.old}}})
            self.driver.tool_image = self.old
            def crash(path, value, mode=0o600):
                original(path, value, mode)
                if path.name == failed_name: raise OSError("simulated crash after rename")
            with mock.patch.object(host, "atomic", side_effect=crash):
                with self.assertRaises(OSError): self.driver.preflight_tool_image()
            self.driver.preflight_tool_image()
            self.assertEqual(self.images(), (self.new, self.new))
    def test_daemon_failure_is_not_reported_as_pruned_image(self):
        self.driver.image_info = mock.Mock(side_effect=self.r.Blocked("command_failed:docker"))
        with self.assertRaisesRegex(self.r.Blocked, "command_failed:docker"):
            self.driver.preflight_tool_image()
        self.assertEqual(self.images(), (self.old, self.old))
    def test_wrong_running_identity_is_blocked(self):
        self.driver.runtime.git = lambda *args: "d" * 40
        with self.assertRaisesRegex(self.r.Blocked, "recovery_tool_image_missing"):
            self.driver.preflight_tool_image()
        self.assertEqual(self.images(), (self.old, self.old))
    def test_labels_alone_do_not_authorize_an_unrecorded_tool_image(self):
        host.atomic(self.r.STATE / "state.json", {"state": "active", "sha": self.sha, "image": self.old})
        with self.assertRaisesRegex(self.r.Blocked, "recovery_tool_image_missing"):
            self.driver.preflight_tool_image()
        self.assertEqual(self.images(), (self.old, self.old))


class UntrustedArchives(unittest.TestCase):
    def test_path_traversal_symlinks_and_duplicates_are_rejected_before_build(self):
        for name, kind in (("../escape", "file"), ("/absolute", "file"), ("link", "symlink"), ("a", "duplicate")):
            with self.subTest(name=name, kind=kind), tempfile.TemporaryDirectory() as path:
                archive = Path(path) / "source.tar.gz"
                dest = Path(path) / "out"
                dest.mkdir()
                with tarfile.open(archive, "w:gz") as tar:
                    entry = tarfile.TarInfo(name)
                    entry.size = 1
                    if kind == "symlink":
                        entry.type, entry.linkname, entry.size = tarfile.SYMTYPE, "/etc/passwd", 0
                        tar.addfile(entry)
                    else:
                        tar.addfile(entry, io.BytesIO(b"x"))
                        if kind == "duplicate": tar.addfile(entry, io.BytesIO(b"x"))
                with self.assertRaisesRegex(RuntimeError, "recovery_build_context_invalid"):
                    host.extract_verified_source(archive, dest)
                self.assertFalse((Path(path) / "escape").exists())

    def test_excluded_templates_are_validated_but_never_materialized_for_rebuild(self):
        with tempfile.TemporaryDirectory() as path:
            archive = Path(path) / "source.tar.gz"
            dest = Path(path) / "out"
            dest.mkdir()
            with tarfile.open(archive, "w:gz") as tar:
                for name in ("package.json", ".env.example", "nested/.env.example", "nginx-error-pages/503.html"):
                    entry = tarfile.TarInfo(name)
                    entry.size = 1
                    tar.addfile(entry, io.BytesIO(b"x"))
            host.extract_verified_source(archive, dest)
            self.assertTrue((dest / "package.json").is_file())
            self.assertFalse((dest / ".env.example").exists())
            self.assertFalse((dest / "nested").exists())
            self.assertFalse((dest / "nginx-error-pages").exists())
            host.require_safe_source(dest)

        for name, kind in ((".env.production", "file"), (".env.example", "symlink"),
                           ("nested/.env.example", "directory"), (".environment/config", "file"),
                           ("nginx-error-pages/link", "symlink")):
            with self.subTest(name=name), tempfile.TemporaryDirectory() as path:
                archive = Path(path) / "source.tar.gz"
                dest = Path(path) / "out"
                dest.mkdir()
                with tarfile.open(archive, "w:gz") as tar:
                    entry = tarfile.TarInfo(name)
                    if kind == "symlink":
                        entry.type, entry.linkname = tarfile.SYMTYPE, "/etc/passwd"
                        tar.addfile(entry)
                    elif kind == "directory":
                        entry.type = tarfile.DIRTYPE
                        tar.addfile(entry)
                    else:
                        entry.size = 1
                        tar.addfile(entry, io.BytesIO(b"x"))
                with self.assertRaisesRegex(RuntimeError, "recovery_build_context_invalid"):
                    host.extract_verified_source(archive, dest)

    def test_archive_file_bytes_must_match_the_exact_git_object(self):
        with tempfile.TemporaryDirectory() as path:
            repo, extracted = Path(path) / "repo", Path(path) / "extracted"
            repo.mkdir(); extracted.mkdir()
            subprocess.run(["git", "init", "-q", str(repo)], check=True)
            for name in ("package.json", "package-lock.json", "server.js", "app.js"):
                (repo / name).write_text(name)
                (extracted / name).write_text(name)
            subprocess.run(["git", "-C", str(repo), "add", "."], check=True)
            subprocess.run(["git", "-C", str(repo), "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                            "commit", "-qm", "fixture"], check=True)
            sha = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"]).decode().strip()
            r = host.module(); r.APP = repo
            runtime = SimpleNamespace(command=lambda *args, **kw: subprocess.check_output(args))
            host.verify_source_against_git(runtime, r, extracted, sha)
            (extracted / "app.js").write_text("malicious")
            with self.assertRaisesRegex(r.Blocked, "recovery_source_git_mismatch"):
                host.verify_source_against_git(runtime, r, extracted, sha)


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
    def test_source_copy_is_unprivileged_confined_and_checksum_bound(self):
        backup_id = "2026-01-01T00-00-00-123"
        folder = self.volume / backup_id
        folder.mkdir(mode=0o700)
        os.chown(folder, 1000, 1000)
        source = folder / "source.tar.gz"
        source.write_bytes(b"verified source bytes")
        os.chown(source, 1000, 1000)
        expected = hashlib.sha256(source.read_bytes()).hexdigest()
        output = self.base / "copy.tar.gz"
        host.copy_verified_source(self.volume, 1000, 1000, backup_id, output, expected)
        self.assertEqual(output.read_bytes(), b"verified source bytes")
        output.unlink()
        with self.assertRaisesRegex(RuntimeError, "recovery_source_checksum_mismatch"):
            host.copy_verified_source(self.volume, 1000, 1000, backup_id, output, "a" * 64)
        output.unlink()
        source.unlink()
        source.symlink_to(self.sentinel)
        with self.assertRaisesRegex(RuntimeError, "recovery_source_archive_missing"):
            host.copy_verified_source(self.volume, 1000, 1000, backup_id, output, expected)
        self.intact()
    def test_snapshot_is_confined_root_owned_and_unchanged_after_volume_mutation(self):
        backup_id = "2026-01-01T00-00-00-123"
        folder = self.volume / backup_id
        folder.mkdir(mode=0o700)
        os.chown(folder, 1000, 1000)
        mongo = folder / "mongodb"
        mongo.mkdir(mode=0o700)
        os.chown(mongo, 1000, 1000)
        for path, content in ((folder / "backup.json", b"{}"), (folder / "source.tar.gz", b"trusted"),
                              (mongo / "manifest.json", b"{}"), (mongo / "coremigrations.ndjson", b"old\n")):
            path.write_bytes(content)
            os.chown(path, 1000, 1000)
        (folder / "ignored-extra").symlink_to(self.sentinel)
        (mongo / "unlisted.ndjson").symlink_to(self.sentinel)
        private = self.base / "private"
        private.mkdir(mode=0o700)
        destination = private / "snapshot"
        files = sorted(["backup.json", "source.tar.gz", "mongodb/manifest.json", "mongodb/coremigrations.ndjson"])
        manifest = {"files": files, "bytes": sum((folder / name).stat().st_size for name in files)}
        host.freeze_backup(self.volume, 1000, 1000, backup_id, destination, manifest)
        self.assertEqual((destination / "mongodb/coremigrations.ndjson").read_bytes(), b"old\n")
        (mongo / "coremigrations.ndjson").write_bytes(b"new\n")
        self.assertEqual((destination / "mongodb/coremigrations.ndjson").read_bytes(), b"old\n")
        self.assertFalse((destination / "ignored-extra").exists())
        self.assertFalse((destination / "mongodb/unlisted.ndjson").exists())
        for path in (destination, destination / "mongodb", destination / "mongodb/coremigrations.ndjson"):
            self.assertEqual(path.stat().st_uid, 0)
            self.assertEqual(path.stat().st_mode & 0o222, 0)
        self.intact()
    def test_snapshot_rejects_links_at_backup_root_and_canonical_file(self):
        backup_id = "2026-01-01T00-00-00-123"
        private = self.base / "private"
        private.mkdir(mode=0o700)
        manifest = {"files": ["backup.json", "mongodb/manifest.json"], "bytes": 100}
        (self.volume / backup_id).symlink_to(self.outside)
        with self.assertRaisesRegex(RuntimeError, "recovery_snapshot_failed"):
            host.freeze_backup(self.volume, 1000, 1000, backup_id, private / "snapshot-one", manifest)
        (self.volume / backup_id).unlink()
        folder = self.volume / backup_id
        folder.mkdir(mode=0o700)
        os.chown(folder, 1000, 1000)
        (folder / "backup.json").symlink_to(self.sentinel)
        with self.assertRaisesRegex(RuntimeError, "recovery_snapshot_failed"):
            host.freeze_backup(self.volume, 1000, 1000, backup_id, private / "snapshot-two", manifest)
        self.intact()

    def test_snapshot_manifest_rejects_unlisted_paths_duplicates_and_capacity_exhaustion(self):
        backup_id = "2026-01-01T00-00-00-123"
        private = self.base / "private"
        private.mkdir(mode=0o700)
        for files in (["backup.json", "mongodb/../escape.ndjson", "mongodb/manifest.json"],
                      ["backup.json", "backup.json", "mongodb/manifest.json"],
                      ["backup.json", "other.bin", "mongodb/manifest.json"],
                      ["backup.json"]):
            with self.subTest(files=files), self.assertRaisesRegex(RuntimeError, "recovery_snapshot_invalid"):
                host.freeze_backup(self.volume, 1000, 1000, backup_id, private / "snapshot", {"files": files, "bytes": 1})
        manifest = {"files": ["backup.json", "mongodb/manifest.json"], "bytes": 100}
        with mock.patch.object(host.shutil, "disk_usage", return_value=SimpleNamespace(free=512 * 1024**2 + 99)):
            with self.assertRaisesRegex(RuntimeError, "recovery_snapshot_capacity"):
                host.freeze_backup(self.volume, 1000, 1000, backup_id, private / "snapshot", manifest)
        self.assertFalse((private / "snapshot").exists())
        self.intact()


@unittest.skipUnless(os.geteuid() == 0, "root-owned journal integration requires root")
class SnapshotLifecycle(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.jobs = self.base / "jobs"
        self.jobs.mkdir(mode=0o700)
        self.release = host.module()
        self.release.STATE = self.base / "release"
        self.release.STATE.mkdir(mode=0o700)
        self.release.COMPOSE = self.base / "compose.json"
        self.job = "a" * 32
        self.driver = object.__new__(host.Driver)
        self.driver.release = self.release
        self.driver.volume = mock.Mock()
        self.driver.snapshot_job = self.driver.snapshot_id = None
        self.driver.checkpoint_job = self.driver.checkpoint_id = None
        self.patch = mock.patch.object(host, "BASE", self.base)
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def copies(self):
        directory = self.jobs / self.job
        directory.mkdir(mode=0o700, exist_ok=True)
        for name in ("snapshot", "checkpoint"):
            folder = directory / name
            folder.mkdir(mode=0o700)
            (folder / "synthetic").write_text(name)
            os.chmod(folder / "synthetic", 0o444)
            os.chmod(folder, 0o555)
        return directory

    def pointer(self, value):
        host.atomic(self.jobs / (self.job + ".json"), value)

    def source_pointer(self, value):
        host.atomic(self.release.STATE / "state.json", value)

    def test_execute_cleans_terminal_copies_and_retains_manual_recovery(self):
        directory = self.copies()
        self.driver.job = {"status": "preflight", "step": "preflight"}
        self.pointer(self.driver.job)
        self.driver.prepare = mock.Mock(return_value={"job": self.job})
        self.driver.transition = mock.Mock(side_effect=RuntimeError("apply_failed"))
        self.driver.rollback = mock.Mock(side_effect=RuntimeError("rollback_failed"))
        host.execute(self.driver, self.job)
        self.assertEqual(json.loads((self.jobs / (self.job + ".json")).read_text())["status"], "recovery_required")
        self.assertTrue((directory / "snapshot").exists())
        self.assertTrue((directory / "checkpoint").exists())
        self.driver.rollback = lambda job, journal: self.driver.mark(job, status="rolled_back", step="complete")
        host.execute(self.driver, self.job)
        self.assertEqual(json.loads((self.jobs / (self.job + ".json")).read_text())["status"], "rolled_back")
        self.assertFalse((directory / "snapshot").exists())
        self.assertFalse((directory / "checkpoint").exists())

    def test_terminal_cleanup_removes_both_private_copies_on_next_reconciliation(self):
        directory = self.copies()
        self.pointer({"status": "success"})
        self.source_pointer({"state": "active", "sha": "c" * 40, "recoveryJob": self.job})
        self.assertEqual(host.reconcile_jobs(self.driver, self.release), [])
        self.assertFalse((directory / "snapshot").exists())
        self.assertFalse((directory / "checkpoint").exists())
        self.assertEqual(json.loads((self.jobs / (self.job + ".json")).read_text())["status"], "success")
        self.driver.volume.assert_any_call("write", "jobs/" + self.job + ".json", {"status": "success"})

    def test_stale_queued_mirror_never_replays_a_private_terminal_job(self):
        self.pointer({"status": "success"})
        new_job = "b" * 32
        def volume(action, path, *args):
            if action == "list": return [self.job + ".json", new_job + ".json"]
            return {"status": "queued"}
        self.driver.volume = mock.Mock(side_effect=volume)
        self.assertEqual(host.next_queued_job(self.driver), new_job)
        self.assertNotIn(mock.call("read", "jobs/" + self.job + ".json"), self.driver.volume.call_args_list)

    def test_preflight_crash_is_rejected_without_replaying_or_retaining_copies(self):
        directory = self.copies()
        self.pointer({"status": "preflight", "step": "preflight"})
        self.source_pointer({"state": "active", "sha": "c" * 40})
        self.assertEqual(host.reconcile_jobs(self.driver, self.release), [])
        state = json.loads((self.jobs / (self.job + ".json")).read_text())
        self.assertEqual((state["status"], state["error"]), ("rejected", "recovery_interrupted_before_isolation"))
        self.assertFalse((directory / "snapshot").exists())
        self.assertFalse((directory / "checkpoint").exists())

    def test_fenced_interruption_and_failed_rescue_retain_both_copies(self):
        directory = self.copies()
        self.pointer({"status": "applying", "step": "database_and_files"})
        self.source_pointer({"state": "backup_recovery_required", "sha": "c" * 40, "recoveryJob": self.job})
        host.atomic(directory / "journal.json", {"job": self.job})
        self.assertEqual(host.reconcile_jobs(self.driver, self.release), [self.jobs / (self.job + ".json")])
        self.driver.preflight_tool_image = mock.Mock()
        self.driver.ensure_tool_protocol = mock.Mock()
        self.driver.rollback = mock.Mock(side_effect=RuntimeError("synthetic_failure"))
        with self.assertRaisesRegex(RuntimeError, "synthetic_failure"):
            host.rescue_job(self.driver, self.job)
        self.assertTrue((directory / "snapshot").exists())
        self.assertTrue((directory / "checkpoint").exists())
        def rolled_back(job, journal):
            self.driver.mark(job, status="rolled_back", step="rollback_complete")
        self.driver.rollback = mock.Mock(side_effect=rolled_back)
        host.rescue_job(self.driver, self.job)
        self.assertFalse((directory / "snapshot").exists())
        self.assertFalse((directory / "checkpoint").exists())
        self.assertEqual(json.loads((self.jobs / (self.job + ".json")).read_text())["status"], "rolled_back")

    def test_rescue_checks_fence_checkout_compose_and_data_before_stopping(self):
        r, job = self.release, self.job
        current, target = "c" * 40, "b" * 40
        old, new = "sha256:" + "1" * 64, "sha256:" + "2" * 64
        directory = self.jobs / job
        directory.mkdir(mode=0o700)
        before = {"services": {"app": {"image": old}, "vps-manager": {"image": old}}}
        host.atomic(directory / "compose.before.json", before)
        host.atomic(r.COMPOSE, before)
        journal = {"job": job, "current": current, "target": target, "image": new,
                   "oldImages": {name: old for name in r.APPLICATION},
                   "applicationMounts": {name: [] for name in r.APPLICATION},
                   "dataIds": {name: name + "-id" for name in r.DATA}}
        states = {name: {"Id": name + "-id"} for name in r.DATA}
        states.update({name: {"Image": old, "Config": {"Env": ["RELEASE_SHA=" + current]}, "Mounts": []}
                       for name in r.APPLICATION})
        checkout = [current]
        def command(*args, **kwargs):
            name = args[-1].removeprefix(r.PROJECT + "-").removesuffix("-1")
            return json.dumps([states[name]])
        self.driver.runtime = SimpleNamespace(git=lambda *args: checkout[0], command=command, compose=mock.Mock())
        self.driver.mark = mock.Mock()
        self.source_pointer({"state": "backup_recovery_required", "sha": current, "recoveryJob": job})
        self.driver.verify_rollback_context(job, journal)
        self.source_pointer({"state": "active", "sha": "f" * 40, "recoveryJob": "f" * 32})
        with self.assertRaisesRegex(r.Blocked, "recovery_fence_mismatch"):
            self.driver.rollback(job, journal)
        self.driver.runtime.compose.assert_not_called()
        self.source_pointer({"state": "backup_recovery_required", "sha": current, "recoveryJob": job})
        checkout[0] = "f" * 40
        with self.assertRaisesRegex(r.Blocked, "recovery_checkout_changed"):
            self.driver.verify_rollback_context(job, journal)
        checkout[0] = current
        host.atomic(r.COMPOSE, {"services": {"app": {"image": "tampered"}}})
        with self.assertRaisesRegex(r.Blocked, "recovery_compose_changed"):
            self.driver.verify_rollback_context(job, journal)
        host.atomic(r.COMPOSE, before)
        states["mongodb"]["Id"] = "different"
        with self.assertRaisesRegex(r.Blocked, "recovery_data_container_changed"):
            self.driver.verify_rollback_context(job, journal)

if __name__ == "__main__": unittest.main()
