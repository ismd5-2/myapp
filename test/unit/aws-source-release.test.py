import copy
from contextlib import ExitStack
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import subprocess
import sys
import unittest
from unittest.mock import Mock, call, patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("aws_release", ROOT / "scripts/ci/aws-source-release.py")
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
OLD = "a" * 40
NEW = "b" * 40
IMAGE = "sha256:" + "c" * 64
OLD_IMAGE = "sha256:" + "d" * 64

# The release coordinator derives its repository from the environment (never a
# hardcoded transfer-specific owner); give the fixture a valid one.
os.environ["UPDATE_GITHUB_REPOSITORY"] = "previous-user/widget"
os.environ["UPDATE_GITHUB_REPOSITORY_ID"] = "78102345"


def fixture():
    blueprint = json.loads((ROOT / "ops/production/aws-source-compose.json").read_text())
    raw = copy.deepcopy(blueprint)
    for name, service in raw["services"].items():
        service["image"] = OLD_IMAGE if name in release.APPLICATION else "reviewed-" + name
        for key in service.get("environment", {}):
            service["environment"][key] = release.PAGE_TARGET if key == "ERROR_PAGES_STATIC_DIR" else "synthetic-value"
        volumes = []
        for mount in service.get("volumes", []):
            for variable, value in (("ISMD5_APP_ROOT", "/www/wwwroot/quangit.pro"),
                                    ("ISMD5_UPDATE_KEY_FILE", "/www/server/app-update/id_ed25519"),
                                    ("ISMD5_MONGO_INIT_FILE", release.MONGO_INIT)):
                mount = mount.replace("${" + variable + ":?required}", value)
            volumes.append(mount)
        service["volumes"] = volumes
    return raw, blueprint


class FakeRuntime:
    def __init__(self, fail="", incompatible=False):
        self.events = []
        self.fail = fail
        self.incompatible = incompatible
        self.state = "old"
        self.source = OLD
        self.image = OLD_IMAGE
        self.compose, _ = fixture()
        self.original = copy.deepcopy(self.compose)

    def event(self, name):
        self.events.append(name)
        if name == self.fail:
            self.fail = ""
            raise release.Blocked("injected_" + name)

    def recheck(self): self.event("recheck")
    def prepare_journal(self, image, sha):
        self.event("backup")
        return {"old_sha": OLD, "sha": sha, "image": image}
    def mark(self, journal, state):
        self.state = state
        self.event("mark_" + state)
    def fleet(self, action): self.event("fleet_" + action)
    def stop_worker(self): self.event("stop_worker")
    def editor_baseline(self): self.event("editor")
    def checkout(self, sha):
        self.source = sha
        self.event("checkout")
    def activate_compose(self, image):
        self.compose = release.candidate(self.compose, image)
        self.event("compose")
    def start(self, name):
        self.image = IMAGE
        self.event("start_" + name)
    def ready(self, name, sha): self.event("ready_" + name)
    def verify(self, image, sha): self.event("verify")
    def smoke(self, sha): self.event("smoke")
    def install_helpers(self): self.event("helpers")
    def restore(self, journal):
        self.state = "recovery_required"
        self.event("stop_both_writers")
        self.event("audit_old_migrations")
        if self.incompatible:
            raise release.Blocked("migration_incompatible")
        self.event("restore_images_without_build")
        self.compose = copy.deepcopy(self.original)
        self.image = OLD_IMAGE
        self.source = OLD
        self.state = "rolled_back"


class SourceReleaseTests(unittest.TestCase):
    def test_main_advances_and_recovery_fleet_fails_independently(self):
        runtime = FakeRuntime()
        journal = runtime.prepare_journal(IMAGE, NEW)
        runtime.prepare_journal = lambda *_: journal
        def hook(action):
            if action == "end":
                raise release.Blocked("fleet_release_end_blocked:main_sha_changed")
        runtime.fleet = hook
        runtime.restore = Mock(side_effect=release.Blocked("fleet_release_end_timeout"))
        with self.assertRaisesRegex(release.Blocked, "fleet_release_end_timeout"):
            release.rollout(runtime, IMAGE, NEW)
        self.assertEqual(journal["failure"], {"step": "fleet_end", "reason": "fleet_release_end_blocked:main_sha_changed"})
        self.assertEqual(journal["recoveryFailure"], "fleet_release_end_timeout")
        self.assertEqual(runtime.state, "recovery_required")
        self.assertEqual(journal["sha"], NEW)

    def test_fleet_end_retains_only_allowlisted_ci_reasons(self):
        args = ("php", str(release.FLEET), "--release", "end")
        for code in ("main_sha_changed", "github_ci_unavailable", "ci_not_passed", "github_app_permissions_missing"):
            error = subprocess.CalledProcessError(1, args, output=json.dumps({"error": {"code": code}}))
            self.assertEqual(release.command_error(args, error), "fleet_release_end_blocked:" + code)
        err = subprocess.CalledProcessError(1, args, output='{"error":{"code":"untrusted token"}}')
        self.assertEqual(release.command_error(args, err), "fleet_release_end_command_failed")

    def test_production_update_lifetime_includes_recovery_and_build_failure(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(release, "APP", Path(tmp)):
            directory = Path(tmp) / "locales/runtime"
            directory.mkdir(parents=True)
            marker = directory / ".managed-production-update"
            for fail in ("", "smoke", "build"):
                runtime = FakeRuntime(fail)
                try:
                    with release.production_update():
                        self.assertTrue(marker.is_file())
                        if fail == "build":
                            raise release.Blocked("injected_build")
                        try:
                            release.rollout(runtime, IMAGE, NEW)
                        finally:
                            self.assertTrue(marker.is_file())
                except release.Blocked as error:
                    self.assertEqual(str(error), "injected_" + fail)
                self.assertEqual(list(directory.iterdir()), [])
            with release.production_update():
                marker.unlink()
                marker.write_text("replacement")
            self.assertEqual(marker.read_text(), "replacement")


    def test_failed_restore_releases_maintenance_but_preserves_recovery_fence(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(release, "APP", Path(tmp)):
            directory = Path(tmp) / "locales/runtime"
            directory.mkdir(parents=True)
            runtime = FakeRuntime("smoke", incompatible=True)
            with self.assertRaisesRegex(release.Blocked, "migration_incompatible"):
                with release.production_update():
                    try:
                        release.rollout(runtime, IMAGE, NEW)
                    finally:
                        self.assertTrue((directory / ".managed-production-update").is_file())
            self.assertEqual(runtime.state, "recovery_required")
            self.assertEqual(list(directory.iterdir()), [])

    def test_fleet_begin_uses_verified_helper_with_long_budget_and_restores_it(self):
        runtime = release.Production(NEW)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "vps-host-common.php"
            path.write_bytes(b"original")
            path.chmod(0o600)
            calls = []
            def command(*args, **kwargs):
                calls.append((args, kwargs))
                if args[0] == "git":
                    self.assertEqual(args[-1], NEW + ":scripts/vps-host-common.php")
                    return b"candidate"
                self.assertEqual(args, ("php", str(release.FLEET), "--release", "begin"))
                self.assertEqual(path.read_bytes(), b"candidate")
                self.assertEqual(kwargs["timeout"], 3600)
                self.assertEqual(kwargs["extra_env"], {"ISMD5_FLEET_RELEASE_DRAIN_SECONDS": "3300"})
                return "{}"
            with patch.object(release, "HOST_UPDATE", path.parent), patch.object(runtime, "command", side_effect=command), \
                    patch.object(runtime, "git", side_effect=["", NEW]) as git:
                runtime.fleet("begin")
                self.assertEqual(path.read_bytes(), b"original")
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                self.assertEqual(len(calls), 2)
                self.assertEqual(git.call_args_list[-1].args, ("rev-parse", "origin/main"))
            with patch.object(release, "HOST_UPDATE", path.parent), patch.object(runtime, "command", side_effect=[b"candidate", release.Blocked("fleet_release_begin_timeout")]):
                with self.assertRaisesRegex(release.Blocked, "fleet_release_begin_timeout"):
                    runtime.fleet("begin")
                self.assertEqual(path.read_bytes(), b"original")

    def test_fleet_end_and_rollback_errors_keep_specific_diagnostics(self):
        runtime = release.Production(NEW)
        with patch.object(runtime, "command") as command:
            runtime.fleet("end")
            self.assertEqual(command.call_args.kwargs["timeout"], 3600)
            runtime.rollback_from = OLD
            runtime.fleet("end")
            self.assertEqual(command.call_args.args[-2:], ("end", "historical"))
        args = ("php", str(release.FLEET), "--release", "begin")
        error = subprocess.CalledProcessError(1, args, output=b'{"error":{"code":"drain_timeout"}}')
        self.assertEqual(release.command_error(args, error), "fleet_release_begin_blocked:drain_timeout")
        timeout = subprocess.TimeoutExpired(args, 3600, stderr=b"secret raw output")
        with patch("sys.stdout", new_callable=io.StringIO) as stream:
            self.assertEqual(release.command_error(args, timeout), "fleet_release_begin_timeout")
            self.assertNotIn("secret", stream.getvalue())
        counts = dict.fromkeys(release.DRAIN_COUNT_KEYS, 2)
        invalid = {**counts, "http": "secret"}
        with patch("sys.stdout", new_callable=io.StringIO) as stream:
            release.drain_diagnostics("secret\nFLEET_DRAIN_COUNTS " + json.dumps(counts) +
                                      "\nFLEET_DRAIN_COUNTS " + json.dumps(invalid))
            self.assertEqual(stream.getvalue().count("FLEET_DRAIN_COUNTS"), 1)
            self.assertNotIn("secret", stream.getvalue())

    def test_capacity_lease_covers_long_fleet_and_uses_exact_controller_source(self):
        runtime = release.Production(NEW)
        def command(*args, **kwargs):
            if args[0] == "git":
                self.assertEqual(args[-1], NEW + ":scripts/admin-operations-agent.php")
                return b"verified capacity helper"
            helper = Path(args[1])
            self.assertEqual(helper.read_bytes(), b"verified capacity helper")
            self.assertEqual(args[-2:], ("admin-operations", "capacity-reserve"))
            payload = json.loads(kwargs["data"])
            self.assertEqual(payload["ttlSeconds"], 14400)
            self.assertEqual(payload["diskBytes"], 2147483648)
            self.assertEqual(payload["purpose"], "deploy")
            return json.dumps({**payload, "expiresAtUnix": int(release.time.time()) + 14400})
        with patch.object(runtime, "command", side_effect=command):
            runtime.reserve()
        with patch.object(runtime, "command", side_effect=[b"verified", "{}"]):
            with self.assertRaisesRegex(release.Blocked, "deployment_capacity_lease_unverified"):
                runtime.reserve()

    def test_docker_helpers_follow_dispatcher_and_support_older_targets(self):
        runtime = release.Production(NEW)
        sources = {"update-agent.php": b"docker-inventory.php docker-operation.php docker-monitor.py",
                   "docker-inventory.php": b"inventory", "docker-operation.php": b"operations",
                   "docker-monitor.py": b"import sqlite3\n"}
        for name in release.DOCKER_HELPERS:
            self.assertLess(release.HELPERS.index(name), release.HELPERS.index("update-agent.php"))

        def read_blob(*args, raw=False):
            self.assertTrue(raw)
            self.assertEqual(args[:4], ("git", "-C", str(release.APP), "show"))
            self.assertTrue(args[4].startswith(NEW + ":scripts/"))
            return sources[args[4].split("/")[-1]]

        def paths(*args):
            self.assertEqual(args, ("ls-tree", "-r", "--name-only", NEW, "scripts"))
            return "\n".join("scripts/" + name for name in sources)

        with patch.object(runtime, "git", side_effect=paths), patch.object(runtime, "command", side_effect=read_blob):
            self.assertEqual(runtime.docker_helper_sources(), sources)
            sources["docker-monitor.py"] = b"def broken("
            with self.assertRaises(SyntaxError):
                runtime.docker_helper_sources()
            del sources["docker-monitor.py"]
            with self.assertRaisesRegex(release.Blocked, "docker_helper_missing"):
                runtime.docker_helper_sources()
            sources["update-agent.php"] = b"docker-inventory.php docker-operation.php"
            self.assertEqual(runtime.docker_helper_sources(), {**sources, "docker-monitor.py": None})

    def test_app_readiness_requires_docker_health_and_never_falls_back_from_the_private_socket(self):
        runtime = release.Production(NEW)
        container = "e" * 64
        state = {"Id": container, "State": {"Health": {"Status": "healthy"}},
                 "Config": {"Labels": {"com.ismd5.private-readiness": "1"}}}
        with patch.object(runtime, "command", side_effect=[json.dumps([state]), release.Blocked("socket_failed")]) as run:
            with self.assertRaisesRegex(release.Blocked, "socket_failed"):
                runtime.ready("app", NEW)
            self.assertEqual(run.call_count, 2)
            self.assertEqual(run.call_args.args, ("docker", "exec", container, "node", "scripts/internal-readiness.js", NEW))

        state["Config"]["Labels"] = {}
        with patch.object(runtime, "command", side_effect=[json.dumps([state]), ""]) as run:
            runtime.ready("app", OLD)
            self.assertEqual(run.call_args.args[:5], ("docker", "exec", container, "node", "-e"))

        state["State"]["Health"]["Status"] = "unhealthy"
        with patch.object(runtime, "command", return_value=json.dumps([state])) as run, patch.object(release.time, "sleep"):
            with self.assertRaisesRegex(release.Blocked, "candidate_readiness_timeout:app"):
                runtime.ready("app", NEW)
            self.assertTrue(all(call.args[:2] == ("docker", "inspect") for call in run.call_args_list))

    def test_public_fleet_recovery_uses_journal_context_and_restores_baseline_verifier(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            helper = directory / "host" / "verify-release-ci.php"
            candidate = directory / "scripts" / "verify-release-ci.php"
            helper.parent.mkdir()
            candidate.parent.mkdir()
            helper.write_bytes(b"baseline verifier")
            helper.chmod(0o600)
            candidate.write_bytes(b"tested recovery verifier")
            runtime = release.Production(OLD)
            runtime.public_recovery_source = NEW
            journal = {"sha": OLD}
            expected_env = {"ISMD5_PUBLIC_RECOVERY_TARGET": OLD, "ISMD5_PUBLIC_RECOVERY_SOURCE": NEW}
            def fleet_end(*args, **kwargs):
                self.assertEqual(args, ("php", str(release.FLEET), "--release", "end"))
                self.assertEqual(kwargs["extra_env"], expected_env)
                self.assertEqual(kwargs["timeout"], 3600)
                self.assertEqual(helper.read_bytes(), b"tested recovery verifier")
                raise release.Blocked("fleet_release_end_blocked")
            with patch.object(release, "HOST_UPDATE", helper.parent), patch.object(release, "ROOT", directory), \
                    patch.object(runtime, "command", side_effect=fleet_end):
                with self.assertRaisesRegex(release.Blocked, "fleet_release_end_blocked"):
                    runtime.finish_recovery_fleet(journal)
                self.assertEqual(helper.read_bytes(), b"baseline verifier")
                self.assertEqual(helper.stat().st_mode & 0o777, 0o600)
                with patch.object(runtime, "fleet") as legacy:
                    runtime.finish_recovery_fleet({**journal, "previous_editor": {"base": OLD}})
                    legacy.assert_called_once_with("end")

    def test_public_source_stages_verified_ci_helper_under_release_cleanup(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            helper = directory / "host" / "verify-release-ci.php"
            candidate = directory / "scripts" / "verify-release-ci.php"
            helper.parent.mkdir()
            candidate.parent.mkdir()
            helper.write_bytes(b"previous verifier")
            helper.chmod(0o600)
            candidate.write_bytes(b"verified candidate")
            env = {"UPDATE_GITHUB_REPOSITORY": "sample-team/widget",
                   "ISMD5_DEPLOY_WORKFLOW": "1", "ISMD5_CI_VERIFIED_SHA": NEW}
            with patch.dict(os.environ, env), patch.object(release, "HOST_UPDATE", helper.parent), \
                    patch.object(release, "ROOT", directory):
                runtime = release.Production(NEW)
                with patch.object(runtime, "command", side_effect=release.Blocked("ci_not_passed")), ExitStack() as stack:
                    with self.assertRaisesRegex(release.Blocked, "ci_not_passed"):
                        runtime.stage_public_ci_verifier(stack)
                self.assertEqual(helper.read_bytes(), b"previous verifier")
                with patch.object(runtime, "command", return_value="verified") as verify:
                    with ExitStack() as stack:
                        runtime.stage_public_ci_verifier(stack)
                        self.assertEqual(helper.read_bytes(), b"verified candidate")
                    self.assertEqual(helper.read_bytes(), b"previous verifier")
                    verify.assert_called_once_with("php", str(candidate), NEW)
                    with ExitStack() as stack:
                        runtime.stage_public_ci_verifier(stack)
                        stack.pop_all()
                    self.assertEqual(helper.read_bytes(), b"verified candidate")
                with patch.dict(os.environ, {"ISMD5_CI_VERIFIED_SHA": OLD}), ExitStack() as stack:
                    with self.assertRaisesRegex(release.Blocked, "public_source_context_rejected"):
                        runtime.stage_public_ci_verifier(stack)

    def test_backup_journal_uses_verified_receipt_among_application_logs(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            compose = root / "compose.json"
            compose.write_text("{}")
            state = root / "journal"
            state.mkdir()
            runtime = release.Production(NEW)
            runtime.old = OLD
            runtime.lease = "synthetic-lease"
            runtime.states = {name: {"Image": OLD_IMAGE, "Id": name + "-id"}
                              for name in (*release.APPLICATION, *release.DATA)}
            runtime.git = lambda *args: ""
            receipt = {"id": "fixture-001", "createdAt": "2026-11-29T14:00:00Z",
                       "checksummed": True, "filesVerified": True}
            def command(*args, **kwargs):
                if args[:2] == ("docker", "exec"):
                    self.assertIn(release.BACKUP_RECEIPT_PREFIX.encode(), kwargs["data"])
                    return ('{"level":"info","message":"backup_started"}\n'
                            + release.BACKUP_RECEIPT_PREFIX + json.dumps(receipt) + '\n'
                            + '{"level":"info","message":"backup_finished"}')
                return ""
            runtime.command = command
            with patch.object(release, "STATE", state), patch.object(release, "COMPOSE", compose), patch.object(release, "HOST_UPDATE", root):
                journal = runtime.prepare_journal(IMAGE, NEW)
            self.assertEqual(journal["backup"], receipt)
            self.assertTrue((Path(journal["directory"]) / "compose.before.json").is_file())

    def test_missing_ambiguous_or_unverified_backup_receipt_blocks_journal(self):
        prefix = release.BACKUP_RECEIPT_PREFIX
        verified = prefix + '{"id":"fixture-001","checksummed":true,"filesVerified":true}'
        for output in (
            '{"id":"fixture-001","checksummed":true,"filesVerified":true}',
            verified + "\n" + verified,
            prefix + '{broken',
            prefix + '[]',
            prefix + '{"id":"fixture-001","checksummed":true,"filesVerified":false}',
            prefix + '{"id":"","checksummed":true,"filesVerified":true}',
        ):
            with self.subTest(output=output), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                runtime = release.Production(NEW)
                runtime.states = {name: {"Image": OLD_IMAGE} for name in release.APPLICATION}
                runtime.command = lambda *args, **kwargs: output if args[:2] == ("docker", "exec") else ""
                with patch.object(release, "STATE", root), self.assertRaisesRegex(release.Blocked, "verified_backup_"):
                    runtime.prepare_journal(IMAGE, NEW)
                self.assertEqual(list(root.iterdir()), [])

    def test_editor_rollout_preserves_canonical_checkout_and_host_helpers(self):
        runtime = FakeRuntime()
        runtime.editor = {"sha": NEW}
        release.rollout(runtime, IMAGE, NEW)
        self.assertEqual(runtime.source, OLD)
        self.assertEqual(runtime.image, IMAGE)
        self.assertNotIn("checkout", runtime.events)
        self.assertNotIn("helpers", runtime.events)
        self.assertIn("verify", runtime.events)
        self.assertIn("smoke", runtime.events)
        self.assertEqual(runtime.state, "active")

    def test_editor_failure_restores_preceding_images(self):
        runtime = FakeRuntime(fail="ready_app")
        runtime.editor = {"sha": NEW}
        with self.assertRaisesRegex(release.Blocked, "injected_ready_app"):
            release.rollout(runtime, IMAGE, NEW)
        self.assertEqual(runtime.image, OLD_IMAGE)
        self.assertEqual(runtime.state, "rolled_back")

    def php_failure(self, args, output, expected):
        private = "synthetic-private-value-do-not-log"
        failure = subprocess.CalledProcessError(1, args, output=output, stderr=private.encode())
        with patch.object(release.subprocess, "run", side_effect=failure):
            with self.assertRaises(release.Blocked) as caught:
                release.Production(NEW).command(*args)
        self.assertEqual(str(caught.exception), expected)
        self.assertNotIn(private, str(caught.exception))

    def test_editor_gate_and_fleet_finish_expose_safe_failures(self):
        runtime = release.Production(NEW)
        with patch.object(runtime, "command") as command:
            runtime.fleet_gate()
            command.assert_called_once_with("php", str(release.FLEET), "--gate")
            runtime.editor = {"sha": NEW}
            runtime.fleet_gate()
            command.assert_called_with("php", str(release.FLEET), "--gate", "editor-local")
        self.php_failure(("php", str(release.FLEET), "--gate", "editor-local"),
                         b'{"error":{"code":"editor_local_requires_single_primary"}}',
                         "fleet_gate_blocked:editor_local_requires_single_primary")
        self.php_failure(("php", str(release.FLEET), "--release", "end"),
                         b'{"error":{"code":"exact_release_ci_required","detail":"synthetic-private-value-do-not-log"}}',
                         "fleet_release_end_blocked:exact_release_ci_required")
        self.php_failure(("php", str(release.FLEET), "--release", "end"),
                         b'{"error":{"code":"synthetic-private-value-do-not-log"}}',
                         "fleet_release_end_command_failed")

    def test_fleet_pause_is_reported_without_raw_private_detail(self):
        self.php_failure(("php", str(release.FLEET), "--gate"),
                         json.dumps({"error": {"code": "fleet_auto_update_paused",
                                               "detail": "synthetic-private-value-do-not-log"}}).encode(),
                         "fleet_gate_blocked:fleet_auto_update_paused")

    def test_known_fleet_admission_rejections_keep_their_codes_and_remain_blocked(self):
        for code in ("fleet_rollout_incomplete", "fleet_operation_in_progress", "fleet_policy_unavailable",
                     "host_operation_busy", "php_curl_required"):
            with self.subTest(code=code):
                self.php_failure(("php", str(release.FLEET), "--gate"),
                                 json.dumps({"error": {"code": code}}), "fleet_gate_blocked:" + code)

    def test_release_ci_rejection_has_separate_safe_context(self):
        for reason in ("github_ci_unavailable", "github_ci_token_missing", "ci_not_passed"):
            self.php_failure(("php", str(release.HOST_UPDATE / "verify-release-ci.php"), NEW),
                             json.dumps({"verified": False, "reason": reason}), "release_ci_blocked:" + reason)

    def test_unknown_malformed_or_oversized_php_output_cannot_escape_into_errors(self):
        for output in (b"raw synthetic-private-value-do-not-log", b"[]", b"null", b"\xff", None,
                       json.dumps({"error": {"code": "synthetic-private-value-do-not-log"}}),
                       json.dumps({"error": {"code": "fleet_rollout_incomplete"}, "detail": "x" * 17000})):
            self.php_failure(("php", str(release.FLEET), "--gate"), output, "fleet_gate_command_failed")

    def test_failed_gate_cannot_pass_by_printing_a_success_payload(self):
        self.php_failure(("php", str(release.FLEET), "--gate"), b'{"allowed":true}', "fleet_gate_command_failed")

    def test_successful_gate_keeps_its_existing_output_and_transport(self):
        args = ("php", str(release.FLEET), "--gate")
        for payload in (b'{"allowed":true}', b'{"configured":false}'):
            with patch.object(release.subprocess, "run", return_value=subprocess.CompletedProcess(args, 0, payload, b"")) as run:
                self.assertEqual(release.Production(NEW).command(*args), payload.decode())
                self.assertTrue(run.call_args.kwargs["check"])

    def test_local_subprocess_does_not_inherit_forced_ssh_command(self):
        with patch.dict(os.environ, {"SSH_ORIGINAL_COMMAND": "editor-apply fixture", "ISMD5_CHILD_FIXTURE": "kept"}):
            output = release.Production(NEW).command(
                sys.executable, "-c",
                "import os; print('SSH_ORIGINAL_COMMAND' in os.environ, os.environ['ISMD5_CHILD_FIXTURE'])",
            )
            self.assertEqual(output, "False kept")
            self.assertEqual(os.environ["SSH_ORIGINAL_COMMAND"], "editor-apply fixture")

    def test_capacity_failures_report_only_known_diagnostic_codes(self):
        reserve = ("php", str(release.ADMIN_OPERATIONS), "admin-operations", "capacity-reserve")
        cleanup = (*reserve[:-1], "capacity-release")
        self.php_failure(reserve, b'{"error":"insufficient_capacity"}', "capacity_reserve_blocked:insufficient_capacity")
        self.php_failure(cleanup, b'{"error":"lease_owner"}', "capacity_release_blocked:lease_owner")
        self.php_failure(reserve, b'{"error":"synthetic-private-value-do-not-log"}', "capacity_reserve_command_failed")

    def test_capacity_cleanup_cannot_mask_the_failure_or_release_an_active_recovery_lease(self):
        runtime = release.Production(NEW)
        runtime.lease = "c" * 32
        with tempfile.TemporaryDirectory() as root, patch.object(release, "STATE", Path(root)):
            state = Path(root) / "state.json"
            state.write_text(json.dumps({"state": "recovery_required"}))
            with patch.object(runtime, "command") as command:
                runtime.release_capacity()
                command.assert_not_called()

            state.write_text(json.dumps({"state": "active"}))
            with patch.object(runtime, "command", side_effect=release.Blocked("capacity_release_command_failed")) as command:
                with patch("sys.stderr", new_callable=io.StringIO) as log:
                    with self.assertRaisesRegex(release.Blocked, "first_failure"):
                        try:
                            raise release.Blocked("first_failure")
                        finally:
                            runtime.release_capacity()
                self.assertIn("lease expires automatically", log.getvalue())
                self.assertEqual(command.call_args.args[-1], "capacity-release")

    def test_docker_failure_codes_identify_checks_without_command_output(self):
        for args, code in [
            (("docker", "build", "fixture"), "docker_build_failed"),
            (("docker", "run", IMAGE, "npm", "run", "check:deploy"), "docker_deploy_check_failed"),
            (("docker", "run", IMAGE, "node", "scripts/ci/assistant-image-smoke.cjs", NEW), "docker_runbook_check_failed"),
            (("docker", "compose", "exec", "node", "scripts/release-smoke.js"), "docker_provider_check_failed"),
            (("docker", "compose", "up"), "docker_compose_failed"),
            (("docker", "image", "inspect", IMAGE), "docker_image_inspect_failed"),
        ]:
            self.php_failure(args, b"synthetic-private-value-do-not-log", code)

    def test_backup_timeout_and_failure_are_distinct(self):
        for error, code in [
            (subprocess.TimeoutExpired("docker", 300), "docker_backup_timeout"),
            (subprocess.CalledProcessError(1, "docker"), "docker_backup_failed"),
        ]:
            runtime = release.Production(NEW)
            runtime.states = {name: {"Image": OLD_IMAGE} for name in release.APPLICATION}
            inspected = subprocess.CompletedProcess([], 0, stdout=b"")
            with patch.object(release.subprocess, "run", side_effect=[inspected] * len(release.APPLICATION) + [error]):
                with self.assertRaisesRegex(release.Blocked, "^" + code + "$"):
                    runtime.prepare_journal(IMAGE, NEW)

    def test_other_command_failures_never_include_arguments_or_output(self):
        self.php_failure(("docker", "inspect", "synthetic-private-value-do-not-log"),
                         b"synthetic-private-value-do-not-log", "command_failed:docker")

    def test_audited_live_contract_is_accepted_without_embedding_credentials(self):
        raw, blueprint = fixture()
        release.contract(raw, blueprint)
        self.assertNotIn("synthetic-value", json.dumps(blueprint))

    def test_error_pages_only_migrate_the_known_app_bind_and_rollback_reverts_it(self):
        current, blueprint = fixture()
        old = release.candidate(current, OLD_IMAGE, page_mode="ro")
        missing = copy.deepcopy(current)
        del missing["services"]["app"]["environment"]["ERROR_PAGES_STATIC_DIR"]
        missing["services"]["app"]["volumes"].remove(release.PAGE_BIND)
        for base in (old, missing, current):
            before = copy.deepcopy(base)
            release.contract(base, blueprint)
            proposed = release.candidate(base, IMAGE, page_mode="rw")
            release.scope(base, proposed, IMAGE, page_mode="rw")
            release.contract(proposed, blueprint)
            self.assertEqual(base, before)
            self.assertEqual(proposed, release.candidate(current, IMAGE))
            self.assertEqual(release.candidate(proposed, OLD_IMAGE, page_mode="ro"), old)
            if base != current:
                with self.assertRaisesRegex(release.Blocked, "non_application"):
                    release.scope(base, proposed, IMAGE)
        for change in (
            lambda app: app["volumes"].append(release.PAGE_BIND),
            lambda app: app["volumes"].__setitem__(app["volumes"].index(release.PAGE_BIND),
                                                  "/other:" + release.PAGE_TARGET + ":ro"),
            lambda app: app["environment"].update(ERROR_PAGES_STATIC_DIR="/other"),
        ):
            invalid = copy.deepcopy(current)
            change(invalid["services"]["app"])
            with self.assertRaisesRegex(release.Blocked, "error_pages"):
                release.contract(invalid, blueprint)

    def test_gateway_preparation_never_follows_a_link_or_touches_existing_children(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp).resolve()
            folder = root / "error-pages"
            folder.mkdir()
            page = folder / "503.html"
            page.write_text("published")
            previous = page.stat()
            with patch.object(release, "APP", root), patch.dict(release.BIND_SOURCES, {release.PAGE_TARGET: str(folder)}), \
                 patch.object(release.os, "fstat", return_value=os.stat_result((0o40755,0,0,0,0,0,0,0,0,0))), \
                 patch.object(release.os, "fchown") as chown:
                release.prepare_error_pages()
                self.assertEqual(chown.call_args.args[1:], (-1, 1000))
                self.assertEqual(folder.stat().st_mode & 0o777, 0o775)
                self.assertEqual(page.stat(), previous)
                (folder / "502.html").symlink_to(page)
                with self.assertRaisesRegex(release.Blocked, "file_invalid"):
                    release.prepare_error_pages()
                folder.rename(root / "old")
                folder.symlink_to(root / "old", target_is_directory=True)
                with self.assertRaises(OSError):
                    release.prepare_error_pages()

    def test_ci_observation_overlay_is_app_only_read_only_and_preserved(self):
        raw, blueprint = fixture()
        template = release.module("production-compose-template")
        app = raw["services"]["app"]
        app["environment"].update(template.OBSERVATION_ENV)
        app["volumes"].append(template.OBSERVATION_MOUNT)
        before = copy.deepcopy(raw)
        release.contract(raw, blueprint)
        self.assertEqual(raw, before)
        proposed = release.candidate(raw, IMAGE)
        release.scope(raw, proposed, IMAGE)
        self.assertIn(template.OBSERVATION_MOUNT, proposed["services"]["app"]["volumes"])
        self.assertEqual(proposed["services"]["app"]["environment"]["CI_COORDINATOR_OBSERVE"], "true")
        for invalid_mount in (None, template.OBSERVATION_MOUNT.removesuffix(":ro"),
                              template.OBSERVATION_MOUNT.replace("/var/lib/", "/tmp/")):
            with self.subTest(mount=invalid_mount):
                invalid = copy.deepcopy(raw)
                volumes = invalid["services"]["app"]["volumes"]
                volumes.pop()
                if invalid_mount is not None:
                    volumes.append(invalid_mount)
                with self.assertRaisesRegex(Exception, "invalid CI observation overlay"):
                    release.contract(invalid, blueprint)
        raw["services"]["vps-manager"]["volumes"].append(template.OBSERVATION_MOUNT)
        with self.assertRaisesRegex(Exception, "unknown or unsafe production bind target"):
            release.contract(raw, blueprint)

    def test_forward_only_observation_retirement_preserves_every_other_field(self):
        raw, blueprint = fixture()
        template = release.module("production-compose-template")
        for legacy in (False, True):
            with self.subTest(legacy=legacy):
                base = copy.deepcopy(raw)
                app = base["services"]["app"]
                mapping = lambda value: value.replace("ismd5", "quangit") if legacy else value
                app["environment"].update({key: mapping(value) for key, value in template.OBSERVATION_ENV.items()})
                app["volumes"].append(mapping(template.OBSERVATION_MOUNT))
                release.contract(base, blueprint)
                before = copy.deepcopy(base)
                proposed = release.candidate(base, IMAGE, retire_observation=True)
                release.scope(base, proposed, IMAGE, retire_observation=True)
                self.assertEqual(proposed, release.candidate(raw, IMAGE))
                self.assertEqual(base, before)
                with self.assertRaisesRegex(release.Blocked, "non_application"):
                    release.scope(base, proposed, IMAGE)
                proposed["services"]["app"]["environment"]["JWT_SECRET"] = "unexpected"
                with self.assertRaisesRegex(release.Blocked, "non_application"):
                    release.scope(base, proposed, IMAGE, retire_observation=True)

    def test_legacy_overlays_are_recognized_as_complete_sets_but_never_rewritten(self):
        raw, blueprint = fixture()
        template = release.module("production-compose-template")
        app = raw["services"]["app"]
        app["environment"].update(template.OBSERVATION_ENV)
        app["environment"].update({template.CRAWLER_SOCKET_KEY: template.CRAWLER_SOCKET,
                                   template.CRAWLER_USERS_KEY: "a" * 24})
        app["volumes"].extend([template.OBSERVATION_MOUNT, template.CRAWLER_CONTROL_MOUNT])
        for name in template.TASK_JOURNAL_SERVICES:
            service = raw["services"][name]
            service["environment"].update(template.TASK_JOURNAL_ENV)
            service["volumes"].extend(template.TASK_JOURNAL_MOUNTS)
        old = json.loads(json.dumps(raw).replace("/ismd5-", "/quangit-"))
        original = copy.deepcopy(old)
        release.contract(old, blueprint)
        release.scope(old, release.candidate(old, IMAGE), IMAGE)
        self.assertEqual(original, old)
        for service, field in (("app", "volumes"), ("vps-manager", "environment")):
            inconsistent = copy.deepcopy(old)
            inconsistent["services"][service][field] = raw["services"][service][field]
            with self.assertRaisesRegex(Exception, "mixed or incomplete legacy overlay"):
                release.contract(inconsistent, blueprint)

    def test_task_journal_overlay_requires_both_writers_and_exact_mounts(self):
        raw, blueprint = fixture()
        template = release.module("production-compose-template")
        for name in template.TASK_JOURNAL_SERVICES:
            service = raw["services"][name]
            service["environment"].update(template.TASK_JOURNAL_ENV)
            service["volumes"].extend(template.TASK_JOURNAL_MOUNTS)
        release.contract(raw, blueprint)
        proposed = release.candidate(raw, IMAGE)
        release.scope(raw, proposed, IMAGE)
        for name in template.TASK_JOURNAL_SERVICES:
            self.assertEqual(proposed["services"][name]["volumes"][-2:], list(template.TASK_JOURNAL_MOUNTS))
        for invalid_mount in (None, template.TASK_JOURNAL_MOUNTS[-1].replace(":ro", ":rw")):
            with self.subTest(mount=invalid_mount):
                invalid = copy.deepcopy(raw)
                volumes = invalid["services"]["vps-manager"]["volumes"]
                volumes.pop()
                if invalid_mount is not None:
                    volumes.append(invalid_mount)
                with self.assertRaisesRegex(Exception, "invalid task journal overlay"):
                    release.contract(invalid, blueprint)
        invalid = copy.deepcopy(raw)
        invalid["services"]["app"]["environment"]["TASK_JOURNAL_HMAC_KEY"] = "plaintext-key"
        with self.assertRaisesRegex(Exception, "invalid task journal overlay"):
            release.contract(invalid, blueprint)

    def test_mika_pilot_preserves_one_private_destination_and_rejects_unsafe_variants(self):
        raw, blueprint = fixture()
        device = "a" * 24
        route = {"ip": "172.28.0.1", "port": 8765, "vpn": True}

        def encode(routes):
            return json.dumps(routes, separators=(",", ":"))

        endpoint = encode({device: route})
        env = {"MIKA_ENABLED": "1", "MIKA_ENDPOINTS": endpoint}
        raw["services"]["app"]["environment"].update(env)
        original = copy.deepcopy(raw)
        release.contract(raw, blueprint)
        self.assertEqual(raw, original)
        candidate = release.candidate(raw, IMAGE)
        release.scope(raw, candidate, IMAGE)
        self.assertEqual(candidate["services"]["app"]["environment"]["MIKA_ENDPOINTS"], endpoint)
        self.assertNotIn("MIKA_", json.dumps(blueprint))
        self.assertNotIn(device, json.dumps(blueprint))
        self.assertNotIn(route["ip"], json.dumps(blueprint))
        bad = [
            {}, [], {device: []}, {"not-an-id": route}, {device: route, "b" * 24: route},
            *[{device: {**route, **change}} for change in (
                {"ip": "203.0.113.9"}, {"ip": "172.32.0.1"}, {"ip": "172.28.0.5"}, {"ip": None},
                {"port": 22}, {"port": "8765"}, {"vpn": False}, {"vpn": 1},
                {"host": "example.org"}, {"token": "synthetic-secret"})],
        ]
        for value in [None, "invalid", endpoint[:-1] + "," + endpoint[1:], *(encode(x) for x in bad)]:
            with self.subTest(endpoint=value):
                invalid = copy.deepcopy(raw)
                invalid["services"]["app"]["environment"]["MIKA_ENDPOINTS"] = value
                with self.assertRaisesRegex(Exception, "invalid Mika pilot overlay"):
                    release.contract(invalid, blueprint)
        for change in ({"MIKA_SCHEDULES": "1"}, {"MIKA_MCP_INBOUND": "1"}, {"MIKA_ENABLED": "0"},
                       {"MIKA_ENABLED": 1}, {"MIKA_ENABLED": None}, {"MIKA_ENDPOINTS": None}):
            invalid = copy.deepcopy(raw)
            values = invalid["services"]["app"]["environment"]
            for k, v in change.items():
                if v is None:
                    del values[k]
                else:
                    values[k] = v
            with self.assertRaisesRegex(Exception, "invalid Mika pilot overlay"):
                release.contract(invalid, blueprint)
        invalid = copy.deepcopy(raw)
        invalid["services"]["vps-manager"]["environment"].update(env)
        with self.assertRaisesRegex(Exception, "active_compose_contract_drift"):
            release.contract(invalid, blueprint)
        candidate["services"]["app"]["environment"]["MIKA_ENDPOINTS"] = endpoint.replace("a" * 24, "b" * 24)
        with self.assertRaisesRegex(Exception, "non_application_image_change"):
            release.scope(raw, candidate, IMAGE)

    def test_zalo_activation_only_recreates_app_and_restores_on_probe_failure(self):
        spec = importlib.util.spec_from_file_location("enable", ROOT / "ops/production/enable-zalo-clamd.py")
        tool = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(tool)
        base, blueprint = fixture()
        target = tool.plan(base, blueprint)
        release.contract(target, blueprint)
        self.assertEqual(release.module("production-compose-template").without_zalo_scanner(
            target["services"]["app"]), base["services"]["app"])
        with self.assertRaisesRegex(tool.release.Blocked, "already_configured"):
            tool.plan(target, blueprint)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "compose.json"
            before, candidate = json.dumps(base).encode(), json.dumps(target).encode()
            for fail in (True, False):
                path.write_bytes(before)
                runtime = Mock(sha=OLD, states={name: {"Id": name, "Image": OLD_IMAGE}
                                                for name in release.APPLICATION + release.DATA})
                with patch.object(tool.release, "COMPOSE", path), patch.object(
                        tool.release, "production_update", return_value=ExitStack()):
                    if fail:
                        runtime.compose.side_effect = [None, RuntimeError("scan"), None]
                        with self.assertRaisesRegex(RuntimeError, "scan"):
                            tool.activate(runtime, before, candidate)
                    else:
                        tool.activate(runtime, before, candidate)
                    self.assertEqual(path.read_bytes(), before if fail else candidate)
                    self.assertEqual(runtime.start.call_args_list, [call("app")] * (2 if fail else 1))
                    runtime.smoke.assert_called_once_with(OLD)

    def test_zalo_scanner_requires_exact_app_only_socket_and_readonly_mount(self):
        raw, blueprint = fixture()
        key, path = "ZALO_MCP_CLAMD_SOCKET", "/run/clamav/clamd.ctl"
        mount = "/run/clamav:/run/clamav:ro"
        app = raw["services"]["app"]
        app["environment"][key] = path
        app["volumes"].append(mount)
        release.contract(raw, blueprint)
        proposed = release.candidate(raw, IMAGE, True)
        release.scope(raw, proposed, IMAGE, True)
        release.contract(proposed, blueprint)
        self.assertIn(mount, proposed["services"]["app"]["volumes"])
        self.assertEqual(proposed["services"]["app"]["environment"][key], path)
        for value, mounts in [(None, [mount]), (path, []), ("tcp://localhost", [mount]),
                              (path, [mount, mount]), (path, [mount[:-2] + "rw"]),
                              (path, ["/tmp:/run/clamav:ro"])]:
            invalid = copy.deepcopy(raw)
            section = invalid["services"]["app"]
            section["volumes"][-1:] = mounts
            if value is None:
                del section["environment"][key]
            else:
                section["environment"][key] = value
            with self.assertRaisesRegex(Exception, "invalid Zalo scanner overlay"):
                release.contract(invalid, blueprint)
        raw["services"]["vps-manager"]["volumes"].append(mount)
        with self.assertRaisesRegex(Exception, "unknown or unsafe production bind target"):
            release.contract(raw, blueprint)
        resolved, states = self.semantics_fixture()
        states["app"]["Config"]["Env"].append(key + "=" + path)
        with self.assertRaisesRegex(release.Blocked, "zalo_scanner_environment_drift"):
            release.runtime_semantics(resolved, states)
        resolved["services"]["app"]["environment"][key] = path
        release.runtime_semantics(resolved, states)

    def test_realtime_pilot_preserves_only_the_dedicated_host_and_exact_app_sockets(self):
        raw, blueprint = fixture()
        template = release.module("production-compose-template")
        app = raw["services"]["app"]
        app["environment"].update(template.REALTIME_ENV)
        app["volumes"].extend(template.REALTIME_MOUNTS)
        before = copy.deepcopy(raw)
        release.contract(raw, blueprint)
        self.assertEqual(raw, before)
        proposed = release.candidate(raw, IMAGE, True)
        release.scope(raw, proposed, IMAGE, True)
        release.contract(proposed, blueprint)
        for mount in template.REALTIME_MOUNTS:
            self.assertIn(mount, proposed["services"]["app"]["volumes"])
        for patch in [
            {"REALTIME_APPS_HOST": "other.test"},
            {"REALTIME_APPS_SOCKET": "/tmp/other.sock"},
        ]:
            invalid = copy.deepcopy(raw)
            invalid["services"]["app"]["environment"].update(patch)
            with self.assertRaisesRegex(Exception, "invalid Realtime pilot"):
                release.contract(invalid, blueprint)
        for mount in template.REALTIME_MOUNTS:
            for replacement in [[], [mount, mount], [mount[:-2] + ("rw" if mount.endswith(":ro") else "ro")],
                                ["/tmp" + mount]]:
                invalid = copy.deepcopy(raw)
                mounts = invalid["services"]["app"]["volumes"]
                mounts.remove(mount)
                mounts.extend(replacement)
                with self.assertRaisesRegex(Exception, "invalid Realtime pilot"):
                    release.contract(invalid, blueprint)
        for mount, reason in zip(template.REALTIME_MOUNTS, (
                "unsupported volume mode", "unknown or unsafe production bind target")):
            invalid = copy.deepcopy(raw)
            invalid["services"]["vps-manager"]["volumes"].append(mount)
            with self.assertRaisesRegex(Exception, reason):
                release.contract(invalid, blueprint)
        resolved, states = self.semantics_fixture()
        resolved["services"]["app"]["environment"].update(template.REALTIME_ENV)
        states["app"]["Config"]["Env"].append("REALTIME_APPS_HOST=rt.quangit.pro")
        release.runtime_semantics(resolved, states)
        states["app"]["Config"]["Env"].append("REALTIME_APPS_SOCKET=/tmp/other.sock")
        with self.assertRaisesRegex(release.Blocked, "realtime_environment_drift"):
            release.runtime_semantics(resolved, states)

    def test_crawler_pilot_preserves_the_fixed_readonly_socket_for_one_app_user(self):
        raw, blueprint = fixture()
        template = release.module("production-compose-template")
        user = "a" * 24
        app = raw["services"]["app"]
        app["environment"].update({
            template.CRAWLER_SOCKET_KEY: template.CRAWLER_SOCKET,
            template.CRAWLER_USERS_KEY: user,
        })
        app["volumes"].append(template.CRAWLER_CONTROL_MOUNT)
        original = copy.deepcopy(raw)
        release.contract(raw, blueprint)
        self.assertEqual(raw, original)
        proposed = release.candidate(raw, IMAGE)
        release.scope(raw, proposed, IMAGE)
        self.assertIn(template.CRAWLER_CONTROL_MOUNT, proposed["services"]["app"]["volumes"])
        self.assertEqual(proposed["services"]["app"]["environment"][template.CRAWLER_USERS_KEY], user)
        self.assertNotIn(user, json.dumps(blueprint))

        for key, value in (
            (template.CRAWLER_SOCKET_KEY, "/tmp/chromium.sock"),
            (template.CRAWLER_USERS_KEY, user + "," + "b" * 24),
            (template.CRAWLER_USERS_KEY, None),
            (template.CRAWLER_ENV_PREFIX + "NODE", "another-node"),
        ):
            with self.subTest(key=key, value=value):
                invalid = copy.deepcopy(raw)
                invalid["services"]["app"]["environment"][key] = value
                with self.assertRaisesRegex(Exception, "invalid Website Crawler pilot overlay"):
                    release.contract(invalid, blueprint)
        for mount in (None, template.CRAWLER_CONTROL_MOUNT.removesuffix(":ro"),
                      template.CRAWLER_CONTROL_MOUNT.replace("/var/lib/", "/tmp/")):
            with self.subTest(mount=mount):
                invalid = copy.deepcopy(raw)
                volumes = invalid["services"]["app"]["volumes"]
                volumes.pop()
                if mount:
                    volumes.append(mount)
                with self.assertRaisesRegex(Exception, "invalid Website Crawler pilot overlay"):
                    release.contract(invalid, blueprint)
        raw["services"]["vps-manager"]["volumes"].append(template.CRAWLER_CONTROL_MOUNT)
        with self.assertRaisesRegex(Exception, "unknown or unsafe production bind target"):
            release.contract(raw, blueprint)

    def test_same_contract_does_not_allow_a_different_host_key_bind(self):
        raw, blueprint = fixture()
        raw["services"]["app"]["volumes"][-1] = "/tmp/attacker:/run/secrets/system_update_key:ro"
        with self.assertRaisesRegex(release.Blocked, "host_bind"):
            release.contract(raw, blueprint)

    def test_changed_blueprint_is_not_an_admission(self):
        raw, blueprint = fixture()
        blueprint["services"]["mongodb"]["ulimits"]["nofile"]["soft"] = 1
        with self.assertRaisesRegex(release.Blocked, "blueprint"):
            release.contract(raw, blueprint)

    def test_candidate_changes_exactly_the_two_application_images(self):
        raw, _ = fixture()
        proposed = release.candidate(raw, IMAGE)
        release.scope(raw, proposed, IMAGE)
        self.assertEqual(proposed["services"]["mongodb"], raw["services"]["mongodb"])
        self.assertEqual(proposed["services"]["redis"], raw["services"]["redis"])
        self.assertEqual(raw, fixture()[0])

    def test_mutable_image_is_rejected(self):
        for value in ("latest", "mongo:8", "sha256:abc", "ghcr.io/example-dev/widget:main"):
            with self.subTest(value=value), self.assertRaises(release.Blocked):
                release.candidate(fixture()[0], value)

    def test_protected_fields_cannot_change_in_candidate(self):
        base, _ = fixture()
        mutations = [
            lambda c: c["services"]["mongodb"].update(image=IMAGE),
            lambda c: c["services"]["mongodb"]["ulimits"]["nofile"].update(soft=100),
            lambda c: c["services"]["mongodb"]["volumes"].append("other:/data/else"),
            lambda c: c["services"]["redis"].update(command=["redis-server"]),
            lambda c: c["services"]["app"]["environment"].update(JWT_SECRET="changed"),
            lambda c: c["services"]["app"].update(ports=["0.0.0.0:3000:3000"]),
            lambda c: c["services"]["vps-manager"].update(command=["node", "other.js"]),
            lambda c: c["volumes"].update(mongodb_data={"external": True}),
        ]
        for mutate in mutations:
            proposed = release.candidate(base, IMAGE)
            mutate(proposed)
            with self.assertRaisesRegex(release.Blocked, "non_application"):
                release.scope(base, proposed, IMAGE)

    def test_success_orders_fence_backup_writers_and_ready_before_commit(self):
        runtime = FakeRuntime()
        release.rollout(runtime, IMAGE, NEW)
        self.assertEqual(runtime.state, "active")
        self.assertEqual(runtime.source, NEW)
        e = runtime.events
        for first, second in (("backup", "mark_transitioning"), ("mark_transitioning", "fleet_begin"),
                              ("stop_worker", "checkout"), ("ready_app", "start_vps-manager"),
                              ("verify", "smoke"), ("smoke", "fleet_end"), ("fleet_end", "mark_active")):
            self.assertLess(e.index(first), e.index(second))

    def test_failures_after_ambiguous_mutation_restore_old_source_and_compose(self):
        phases = ("mark_transitioning", "fleet_begin", "stop_worker", "editor", "checkout", "compose",
                  "start_app", "ready_app", "start_vps-manager", "verify", "smoke", "helpers", "fleet_end",
                  "mark_active")
        for phase in phases:
            with self.subTest(phase=phase):
                runtime = FakeRuntime(fail=phase)
                with self.assertRaises(release.Blocked):
                    release.rollout(runtime, IMAGE, NEW)
                self.assertEqual(runtime.state, "rolled_back")
                self.assertEqual(runtime.source, OLD)
                self.assertEqual(runtime.image, OLD_IMAGE)
                self.assertEqual(runtime.compose, runtime.original)

    def test_no_rollback_or_source_change_when_backup_or_recheck_fails(self):
        for phase in ("recheck", "backup"):
            runtime = FakeRuntime(fail=phase)
            with self.assertRaises(release.Blocked):
                release.rollout(runtime, IMAGE, NEW)
            self.assertNotIn("fleet_begin", runtime.events)
            self.assertNotIn("stop_both_writers", runtime.events)
            self.assertEqual(runtime.source, OLD)

    def test_historical_rollback_checks_migrations_before_any_fleet_mutation(self):
        runtime = FakeRuntime(fail="migration_history")
        runtime.rollback_from = OLD
        runtime.rollback_source = "{}"
        runtime.verify_rollback_migrations = lambda: runtime.event("migration_history")
        with self.assertRaisesRegex(release.Blocked, "injected_migration_history"):
            release.rollout(runtime, IMAGE, NEW)
        self.assertEqual(runtime.events, ["recheck", "backup", "migration_history"])
        self.assertEqual(runtime.source, OLD)

    def test_incompatible_migration_keeps_old_writers_stopped(self):
        runtime = FakeRuntime(fail="smoke", incompatible=True)
        with self.assertRaisesRegex(release.Blocked, "migration_incompatible"):
            release.rollout(runtime, IMAGE, NEW)
        self.assertEqual(runtime.state, "recovery_required")
        self.assertIn("stop_both_writers", runtime.events)
        self.assertNotIn("restore_images_without_build", runtime.events)

    def test_production_start_has_no_database_or_build_variant(self):
        runtime = release.Production(NEW)
        calls = []
        runtime.compose = lambda *args: calls.append(args)
        for service in release.DATA:
            with self.assertRaisesRegex(release.Blocked, "database_start"):
                runtime.start(service)
        self.assertFalse(calls)
        runtime.start("app")
        self.assertEqual(calls, [("up", "-d", "--no-deps", "--no-build", "--pull", "never", "app")])

    @staticmethod
    def checkout_docker_sources():
        return {name: (ROOT / "scripts" / name).read_bytes()
                for name in (*release.DOCKER_HELPERS, "update-agent.php")}

    def test_existing_timer_does_not_gain_a_second_schedule(self):
        with tempfile.TemporaryDirectory() as temporary, patch.object(release, "APP", ROOT), patch.object(
            release, "HOST_UPDATE", Path(temporary)), patch.object(release, "SYSTEMD_DIR", Path(temporary) / "systemd"):
            release.SYSTEMD_DIR.mkdir()
            timer = release.SYSTEMD_DIR / "quangit-profile-cleanup.timer"
            timer.touch()
            runtime = release.Production(NEW)
            runtime.git = lambda *args: NEW
            runtime.docker_helper_sources = self.checkout_docker_sources
            runtime.restart_watch = lambda: None
            runtime.command = lambda *args, **kwargs: json.dumps({"version": 1, "status": "provisioned"})
            for _ in range(2):
                runtime.install_helpers()
                self.assertEqual(list(release.SYSTEMD_DIR.glob("*.timer")), [timer])
                self.assertIn("Unit=quangit-profile-cleanup.service", timer.read_text())

    def test_host_helper_install_is_bound_to_checked_out_release_and_private(self):
        with tempfile.TemporaryDirectory() as temporary, patch.object(release, "APP", ROOT), patch.object(release, "HOST_UPDATE", Path(temporary)), patch.object(release, "SYSTEMD_DIR", Path(temporary) / "systemd"):
            (Path(temporary) / "systemd").mkdir()
            runtime = release.Production(NEW)
            runtime.git = lambda *args: NEW
            runtime.docker_helper_sources = self.checkout_docker_sources
            runtime.restart_watch = lambda: None
            calls = []
            runtime.command = lambda *args, **kwargs: calls.append(args) or json.dumps({"version": 1, "status": "provisioned"})
            runtime.install_helpers()
            self.assertEqual(calls, [("/usr/bin/python3", "-I", str(ROOT / "standalone-installer/nginx_update.py")),
                                     ("/usr/bin/python3", str(Path(temporary) / "nginx-manager-host.py"), "--provision"),
                                     ("systemctl", "daemon-reload"),
                                     ("systemctl", "enable", "--now", "ismd5-profile-cleanup.timer")])
            for unit in ("ismd5-profile-cleanup.service", "ismd5-profile-cleanup.timer"):
                installed = Path(temporary) / "systemd" / unit
                self.assertEqual(installed.read_bytes(), (ROOT / "scripts" / unit).read_bytes())
                self.assertEqual(installed.stat().st_mode & 0o777, 0o644)
            helper = Path(temporary) / "nginx-manager-host.py"
            marker = Path(temporary) / "nginx-manager-release"
            self.assertEqual(helper.read_bytes(), (ROOT / "scripts/nginx-manager-host.py").read_bytes())
            self.assertEqual(marker.read_text(), NEW + "\n")
            self.assertEqual(helper.stat().st_mode & 0o777, 0o600)
            self.assertEqual(marker.stat().st_mode & 0o777, 0o600)
            for name in ("production-ci-observer.php", "setup-ci-observer-ssh.py", "update-agent.php",
                         "admin-disk-usage.py", *release.DOCKER_HELPERS):
                installed = Path(temporary) / name
                self.assertEqual(installed.read_bytes(), (ROOT / "scripts" / name).read_bytes())
                self.assertEqual(installed.stat().st_mode & 0o777, 0o600)

    def test_failed_policy_provision_is_not_certified(self):
        with tempfile.TemporaryDirectory() as temporary, patch.object(release, "APP", ROOT), patch.object(release, "HOST_UPDATE", Path(temporary)):
            runtime = release.Production(NEW)
            runtime.git = lambda *args: NEW
            runtime.docker_helper_sources = self.checkout_docker_sources
            runtime.command = lambda *args, **kwargs: json.dumps({"version": 1, "status": "unsupported"})
            runtime.restart_watch = lambda: self.fail("must not restart watcher after failed provisioning")
            with self.assertRaisesRegex(release.Blocked, "nginx_policy_provision_failed"):
                runtime.install_helpers()

    def test_mismatched_source_cannot_install_any_helpers(self):
        with tempfile.TemporaryDirectory() as temporary, patch.object(release, "HOST_UPDATE", Path(temporary)):
            runtime = release.Production(NEW)
            runtime.git = lambda *args: OLD
            with self.assertRaisesRegex(release.Blocked, "helper_source_release_mismatch"):
                runtime.install_helpers()
            self.assertEqual(list(Path(temporary).iterdir()), [])

    def test_recovery_restores_previous_host_helpers_or_removes_new_ones(self):
        for previous in ["present", "absent"]:
            with self.subTest(previous=previous):
                self.real_restore(False, helper_state=previous)

    def test_atomic_compose_is_private_and_refuses_symlinks(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "compose.json"
            release.atomic(path, b"private-compose")
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            link = Path(directory) / "link"
            link.symlink_to(path)
            with self.assertRaisesRegex(release.Blocked, "symlink"):
                release.atomic(link, b"changed")
            self.assertEqual(path.read_bytes(), b"private-compose")

    def test_invalid_identity_is_rejected_before_inspection(self):
        runtime = FakeRuntime()
        with self.assertRaises(release.Blocked):
            release.rollout(runtime, IMAGE, "main")
        self.assertFalse(runtime.events)

    def real_restore(self, incompatible, helper_state=None):
        helpers = ("nginx-manager-host.py", "nginx-manager-release", "nginx-manager.json",
                   "production-ci-observer.php", "setup-ci-observer-ssh.py", "update-agent.php",
                   *release.DOCKER_HELPERS)
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            directory = root / (NEW + "-" + "0" * 32)
            directory.mkdir()
            (directory / "helpers").mkdir()
            host_update = root / "host-helpers"
            host_update.mkdir()
            if helper_state:
                for name in helpers:
                    (host_update / name).write_bytes(b"candidate")
                    if helper_state == "present":
                        saved = directory / "helpers" / name
                        saved.write_bytes(b"old-" + name.encode())
                        saved.chmod(0o600)
            base, _ = fixture()
            before = json.dumps(base).encode()
            (directory / "compose.before.json").write_bytes(before)
            (directory / "migrations.before").write_text("old-manifest\n")
            current = root / "compose.json"
            current.write_text(json.dumps(release.candidate(base, IMAGE)))
            runtime = release.Production(NEW)
            journal = {"directory": str(directory), "old_sha": OLD, "sha": NEW,
                       "old_images": {name: OLD_IMAGE for name in release.APPLICATION},
                       "data_ids": {name: name + "-original" for name in release.DATA},
                       "helper_absent": list(helpers) if helper_state == "absent" else []}
            events = []
            def compose(*args, **kwargs):
                events.append(args)
                if args[0] == "run" and incompatible:
                    raise release.Blocked("incompatible_database_history")
                return ""
            def command(*args, **kwargs):
                if args[:2] == ("docker", "inspect"):
                    service = args[2].removeprefix("quangitpro-").removesuffix("-1")
                    return json.dumps([{"Image": OLD_IMAGE, "Id": service + "-original"}])
                return "[]"
            runtime.compose = compose
            runtime.command = command
            runtime.mark = lambda journal, state: events.append(("state", state))
            runtime.checkout = lambda sha: events.append(("checkout", sha))
            runtime.ready = lambda name, sha: events.append(("ready", name, sha))
            runtime.fleet = lambda action: events.append(("fleet", action))
            runtime.restart_watch = lambda: events.append(("restart_watch",))
            with patch.object(release, "STATE", root), patch.object(release, "COMPOSE", current), patch.object(release, "HOST_UPDATE", host_update):
                if incompatible:
                    with self.assertRaisesRegex(release.Blocked, "incompatible_database_history"):
                        runtime.restore(journal)
                    self.assertFalse(any(e[0] in ("up", "checkout", "fleet") for e in events))
                    self.assertNotEqual(current.read_bytes(), before)
                else:
                    runtime.restore(journal)
                    self.assertEqual(current.read_bytes(), before)
                    ups = [e for e in events if e[0] == "up"]
                    self.assertEqual([e[-1] for e in ups], ["app", "vps-manager"])
                    self.assertTrue(all("--no-build" in e and "--no-deps" in e for e in ups))
                    self.assertIn(("state", "rolled_back"), events)
                    if helper_state:
                        for name in helpers:
                            if helper_state == "present":
                                self.assertEqual((host_update / name).read_bytes(), b"old-" + name.encode())
                                self.assertEqual((host_update / name).stat().st_mode & 0o777, 0o600)
                            else:
                                self.assertFalse((host_update / name).exists())
                stops = [e for e in events if e[0] == "stop"]
                self.assertEqual(stops, [("stop", "app", "vps-manager")])
                self.assertLess(events.index(stops[0]), next(i for i,e in enumerate(events) if e[0] == "run"))

    def test_actual_recovery_stops_both_writers_and_restores_without_building_database(self):
        self.real_restore(False)

    def test_actual_recovery_does_not_start_old_images_across_incompatible_database_history(self):
        self.real_restore(True)

    def semantics_fixture(self):
        expected = {"command": ["node", "server.js"], "environment": {"JWT_SECRET": "keep-private"},
                    "networks": {"default": {}}, "ports": [{"target": 3000, "published": "3000", "host_ip": "127.0.0.1"}]}
        resolved = {"services": {"app": expected}, "networks": {"default": {"name": "ismd5pro_default"}}}
        states = {"app": {"Config": {"Cmd": ["node", "server.js"], "Env": ["JWT_SECRET=keep-private"]},
                          "HostConfig": {"PortBindings": {"3000/tcp": [{"HostIp": "127.0.0.1", "HostPort": "3000"}]}},
                          "NetworkSettings": {"Networks": {"ismd5pro_default": {}}}}}
        return resolved, states

    def test_mika_pilot_must_match_live_gateway_and_exact_runtime_flags(self):
        resolved, states = self.semantics_fixture()
        env = {"MIKA_ENABLED": "1", "MIKA_ENDPOINTS": json.dumps(
            {"b" * 24: {"ip": "172.28.0.1", "port": 8765, "vpn": True}}, separators=(",", ":"))}
        resolved["services"]["app"]["environment"].update(env)
        states["app"]["Config"]["Env"].extend(k + "=" + v for k, v in env.items())
        network = states["app"]["NetworkSettings"]["Networks"]["ismd5pro_default"]
        for gateway in (None, "172.29.0.1"):
            network["Gateway"] = gateway
            with self.assertRaisesRegex(release.Blocked, "mika_gateway_mismatch"):
                release.runtime_semantics(resolved, states)
        network["Gateway"] = "172.28.0.1"
        release.runtime_semantics(resolved, states)
        states["app"]["Config"]["Env"].append("MIKA_CONVERSATION=1")
        with self.assertRaisesRegex(release.Blocked, "mika_environment_drift"):
            release.runtime_semantics(resolved, states)

    def test_actual_runtime_semantics_match_without_logging_secrets(self):
        resolved, states = self.semantics_fixture()
        release.runtime_semantics(resolved, states)

    def test_environment_drift_rejects_without_echoing_the_rejected_credential(self):
        resolved, states = self.semantics_fixture()
        states["app"]["Config"]["Env"] = ["JWT_SECRET=unexpected-secret"]
        with self.assertRaises(release.Blocked) as error:
            release.runtime_semantics(resolved, states)
        self.assertNotIn("unexpected-secret", str(error.exception))
        self.assertNotIn("keep-private", str(error.exception))

    def test_unexpected_public_port_or_network_is_rejected(self):
        for field in ("port", "network", "privileged", "command"):
            resolved, states = self.semantics_fixture()
            if field == "port": states["app"]["HostConfig"]["PortBindings"]["3000/tcp"][0]["HostIp"] = "0.0.0.0"
            if field == "network": states["app"]["NetworkSettings"]["Networks"]["unexpected"] = {}
            if field == "privileged": states["app"]["HostConfig"]["Privileged"] = True
            if field == "command": states["app"]["Config"]["Cmd"] = ["node", "other.js"]
            with self.assertRaises(release.Blocked): release.runtime_semantics(resolved, states)


if __name__ == "__main__":
    with patch("sys.stdout", new=io.StringIO()):
        unittest.main(verbosity=2)
