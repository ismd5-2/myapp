"""Offline safety regressions; actual data restoration runs in hosted CI only."""
import copy
import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import ci_backup_acceptance as dr
import deploy_engine as deploy


class CIBackupSafetyTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.stage = self.root / "qit-pr310-ci/stage"
        self.stage.mkdir(parents=True, mode=0o700)
        (self.stage / "secrets").mkdir(mode=0o700)
        self.sha = "a" * 40
        self.env = {
            "GITHUB_ACTIONS": "true",
            "RUNNER_ENVIRONMENT": "github-hosted",
            "GITHUB_REPOSITORY": "isbase64/myapp",
            "GITHUB_REPOSITORY_ID": "1414460988",
            "GITHUB_REF": "refs/heads/feat/standalone-installer-core-dryrun",
            "GITHUB_SHA": self.sha,
            "SOURCE_SHA": self.sha,
            "RUNNER_TEMP": str(self.root),
        }
        images = {"app": "quangit-pr310-ci:" + self.sha,
                  "mongodb": "docker.io/library/mongo@sha256:" + "1" * 64,
                  "redis": "docker.io/library/redis@sha256:" + "2" * 64}
        self.config = deploy.build_compose({"release": {"imageDigests": images}, "appBinding": "127.0.0.1:39080"})
        self.config["name"] = "qit-pr310-runtime-ci"
        for service in self.config["services"].values():
            service["restart"] = "no"
        for secret in self.config["secrets"].values():
            file = self.stage / secret["file"]
            file.write_text("synthetic fixture only")
            file.chmod(0o600)
        self.path = self.stage / "compose.json"
        self.write()

    def write(self):
        self.path.write_text(json.dumps(self.config))

    def test_exact_generated_config_allowed_without_docker(self):
        with patch.object(dr, "docker", side_effect=AssertionError("no Docker during validation")):
            for branch in (self.env["GITHUB_REF"], "refs/heads/feat/standalone-recovery-checkpoint"):
                with self.subTest(branch=branch):
                    self.assertEqual(dr.guarded_config(self.path, {**self.env, "GITHUB_REF": branch}), self.config)

    def test_mongo_password_is_one_attached_option_even_with_shell_metacharacters(self):
        cat = self.root / "cat"
        cat.write_text(
            '#!/bin/sh\n[ "$#" -eq 1 ] && [ "$1" = /run/secrets/mongo-root-password ] || exit 97\n'
            'printf "%s" "$FIXTURE_MONGO_PASSWORD"\n'
        )
        cat.chmod(0o700)
        marker = self.root / "must-not-exist"
        for password in (
            "-leading-dash",
            "--archive=unexpected",
            " space;$(touch " + str(marker) + ')"\\end',
        ):
            with self.subTest(password=password):
                result = subprocess.run(
                    [
                        "bash",
                        "-ec",
                        "python3 -c 'import json,sys;print(json.dumps(sys.argv[1:]))'" + dr.MONGO_AUTH,
                    ],
                    env={
                        **os.environ,
                        "PATH": str(self.root) + os.pathsep + os.environ["PATH"],
                        "FIXTURE_MONGO_PASSWORD": password,
                    },
                    text=True,
                    capture_output=True,
                    check=True,
                    timeout=10,
                )
                self.assertEqual(
                    json.loads(result.stdout),
                    [
                        "--host",
                        "localhost",
                        "--username",
                        "root",
                        "--password=" + password,
                        "--authenticationDatabase",
                        "admin",
                    ],
                )
                self.assertFalse(marker.exists())

    def test_hosted_branch_repo_and_sha_guards(self):
        for key in (
            "GITHUB_ACTIONS",
            "RUNNER_ENVIRONMENT",
            "GITHUB_REPOSITORY",
            "GITHUB_REPOSITORY_ID",
            "GITHUB_REF",
            "GITHUB_SHA",
            "SOURCE_SHA",
        ):
            with self.subTest(key=key), self.assertRaises(dr.AcceptanceError):
                dr.guarded_config(self.path, {**self.env, key: "wrong"})

    def test_other_paths_and_symlinks_rejected(self):
        for file in (self.root / "compose.json", self.root / "qit-phase16-db-lab/compose.json"):
            with self.assertRaises(dr.AcceptanceError):
                dr.guarded_config(file, self.env)
        self.path.unlink()
        source = self.stage / "other.json"
        source.write_text(json.dumps(self.config))
        self.path.symlink_to(source)
        with self.assertRaises(dr.AcceptanceError):
            dr.guarded_config(self.path, self.env)

    def test_modified_commands_ports_external_or_bind_volumes_rejected(self):
        changes = [
            lambda c: c["services"]["mongodb"].update(ports=["27017:27017"]),
            lambda c: c["services"]["mongodb"].update(command=["echo changed"]),
            lambda c: c["services"]["redis"].update(volumes=["/data:/data"]),
            lambda c: c["services"]["redis"].update(network_mode="host"),
            lambda c: c["volumes"]["mongo_data"].update(external=True, name="qit-phase16-db-lab_mongo_data"),
            lambda c: c["secrets"]["mongo-keyfile"].update(file="/etc/shadow"),
            lambda c: c["services"]["redis"].update(image="redis:latest"),
        ]
        original = copy.deepcopy(self.config)
        for change in changes:
            self.config = copy.deepcopy(original)
            change(self.config)
            self.write()
            with self.assertRaises(dr.AcceptanceError):
                dr.guarded_config(self.path, self.env)

    def test_secret_modes_and_symlinks_rejected(self):
        file = self.stage / "secrets/mongo-keyfile"
        file.chmod(0o644)
        with self.assertRaises(dr.AcceptanceError):
            dr.guarded_config(self.path, self.env)
        file.unlink()
        file.symlink_to(self.stage / "secrets/mongo-root-password")
        with self.assertRaises(dr.AcceptanceError):
            dr.guarded_config(self.path, self.env)

    def test_clone_uses_only_new_project_volumes_and_internal_network(self):
        clone = dr.clone_config(self.config, "quangit-dr-" + "a" * 12, self.stage, target=True)
        self.assertNotIn("app", clone["services"])
        self.assertEqual(clone["networks"], {"backend": {"internal": True}})
        self.assertEqual(clone["volumes"], {v: {} for v in ("mongo_data", "mongo_config", "redis_data")})
        self.assertIn("--appendonly no", clone["services"]["redis"]["command"][0])
        self.assertIn("--appendonly yes", self.config["services"]["redis"]["command"][0])
        for secret in clone["secrets"].values():
            self.assertTrue(Path(secret["file"]).is_relative_to(self.stage))

    def test_project_collision_stops_before_compose_or_file_write(self):
        with patch.object(dr, "docker", return_value=b"existing-owned-resource") as docker:
            with self.assertRaises(dr.AcceptanceError):
                dr.Project("quangit-dr-" + "b" * 12, {}, self.root)
            self.assertEqual(docker.call_count, 1)
            self.assertFalse((self.root / ("quangit-dr-" + "b" * 12 + ".json")).exists())

    def test_docker_forces_local_socket_even_with_remote_context(self):
        with patch.object(dr, "command", return_value=b"ok") as command:
            dr.docker("info")
            self.assertEqual(command.call_args.args[0][:2], ["docker", "--host=unix:///var/run/docker.sock"])

    def test_changed_counts_digests_indexes_or_volume_ids_fail(self):
        original = {"mongo": {"count": 3, "indexes": "a", "sha256": "b"}, "redis": {"keys": 6, "sha256": "c"}}
        for db, key in (("mongo", "count"), ("mongo", "indexes"), ("mongo", "sha256"), ("redis", "keys"), ("redis", "sha256")):
            modified = copy.deepcopy(original)
            modified[db][key] = "changed"
            with self.assertRaises(dr.AcceptanceError):
                dr.require_equal(original, modified)
        with self.assertRaises(dr.AcceptanceError):
            dr.require_equal(["volume-a"], ["volume-b"])

    def test_raw_command_errors_are_not_exposed(self):
        from subprocess import CompletedProcess
        with patch.object(dr.subprocess, "run", return_value=CompletedProcess([], 1, b"secret", b"password")):
            with self.assertRaisesRegex(dr.AcceptanceError, "^CI_DR_COMMAND_FAILED$"):
                dr.command(["docker", "info"])

    def test_private_release_gate_uses_scoped_api_auth_after_credentialless_checkout(self):
        workflow = (Path(__file__).resolve().parents[2] / ".github/workflows/standalone-image-release.yml").read_text()
        self.assertIn("persist-credentials: false", workflow)
        self.assertNotIn("git fetch", workflow)
        gate = workflow.split("- name: Require current main, immutable inputs and external signed approval", 1)[1].split("- name: Install checksum-pinned", 1)[0]
        self.assertIn("GH_TOKEN: ${{ github.token }}", gate)
        self.assertIn("gh api repos/$GITHUB_REPOSITORY/git/ref/heads/main --jq .object.sha", gate)
        self.assertIn("--approval", gate)
        self.assertIn("publication_permit.py --action verify", gate)
        self.assertIn("QUANGIT_PUBLICATION_PERMIT: ${{ inputs.publication_permit }}", gate)

    def test_unused_target_redis_volume_is_created_with_exact_ownership(self):
        project = "quangit-dr-" + "a" * 12
        volume = project + "_redis_data"
        info = [{"Name": volume, "Labels": {"com.docker.compose.project": project,
                                             "com.docker.compose.volume": "redis_data"}}]
        with patch.object(dr, "docker", side_effect=[b"", volume.encode(), json.dumps(info).encode()]) as docker:
            self.assertEqual(dr.target_redis_volume(project), volume)
            self.assertEqual(docker.call_args_list[1].args, (
                "volume", "create", "--label", "com.docker.compose.project=" + project,
                "--label", "com.docker.compose.volume=redis_data", volume))

    def test_compose_created_target_volume_is_not_recreated(self):
        project = "quangit-dr-" + "b" * 12
        volume = project + "_redis_data"
        info = [{"Name": volume, "Labels": {"com.docker.compose.project": project,
                                             "com.docker.compose.volume": "redis_data"}}]
        with patch.object(dr, "docker", side_effect=[volume.encode(), json.dumps(info).encode()]) as docker:
            self.assertEqual(dr.target_redis_volume(project), volume)
            self.assertEqual(docker.call_count, 2)

    def test_restore_refuses_other_project_or_wrong_volume_owner(self):
        with self.assertRaises(dr.AcceptanceError):
            dr.target_redis_volume("qit-phase16-db-lab")
        with patch.object(dr, "docker", side_effect=[b"exists", b'[{"Name":"wrong","Labels":{}}]']):
            with self.assertRaisesRegex(dr.AcceptanceError, "OWNERSHIP_MISMATCH"):
                dr.target_redis_volume("quangit-dr-" + "c" * 12)

    def test_failed_comparison_exposes_only_allowlisted_gate_and_booleans(self):
        stream = io.StringIO()
        source = {"mongo": {"collections": {}}, "redis": {"value": "private-data"}}
        changed = copy.deepcopy(source)
        changed["redis"]["value"] = "private-changed"
        with contextlib.redirect_stdout(stream), self.assertRaisesRegex(dr.AcceptanceError, "target_restart_data"):
            dr.require_equal(source, changed, gate="target_restart_data")
        output = stream.getvalue()
        self.assertIn('"mongoMatched": true', output)
        self.assertIn('"redisMatched": false', output)
        self.assertNotIn("private", output)
        with contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(dr.AcceptanceError, "logical_data"):
            dr.require_equal(1, 2, gate="private-value")

    def test_forced_or_oom_database_shutdown_cannot_pass_restart_recovery(self):
        dr.require_clean_stop({"Status": "exited", "ExitCode": 0, "OOMKilled": False})
        for state in ({"Status": "exited", "ExitCode": 137, "OOMKilled": False},
                      {"Status": "exited", "ExitCode": 0, "OOMKilled": True},
                      {"Status": "running", "ExitCode": 0, "OOMKilled": False}, {}):
            with self.assertRaises(dr.AcceptanceError):
                dr.require_clean_stop(state)
