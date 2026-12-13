import copy
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]


def module(name):
    spec = importlib.util.spec_from_file_location(
        name.replace("-", "_"), ROOT / "scripts/ci" / (name + ".py")
    )
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


install = module("install-github-read-token")
stage = module("stage-github-read-token")
guard = module("production-aws-target-guard")
TOKEN = "github_pat_" + "x" * 40
SHA = "a" * 40
REMOTE = "/tmp/ismd5-ci-token.ABCD1234/token"


class CredentialTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.root.chmod(0o700)
        self.source = self.root / "candidate"
        self.source.write_text(TOKEN)
        self.source.chmod(0o600)
        self.target = self.root / "github-token"
        self.target.write_bytes(b"previous-private-fixture\n")
        self.target.chmod(0o600)
        self.backups = self.root / "backups"
        self.records = {
            "user": {"id": 540991, "login": "previous-user"},
            "repos/" + install.REPO: {"id": install.REPO_ID, "private": True, "visibility": "private", "full_name": install.REPO, "owner": {"id":540991, "login":"previous-user"}},
            "repos/" + install.REPO + "/git/ref/heads/main": {"object": {"sha": SHA}},
        }
        self.requests = []
        self.env = dict(
            guard.EXPECTED,
            SERVER_SSH_KEY="fixture-ssh-private-key",
            ISMD5_UPDATE_GITHUB_TOKEN=TOKEN,
            GITHUB_OUTPUT=str(self.root / "output"),
        )

    def request(self, path, token):
        self.assertEqual(token, TOKEN)
        self.requests.append(path)
        return self.records[path]

    def run_ci(self, args, **kwargs):
        self.assertEqual(args, ["php", str(install.VERIFIER), SHA])
        self.assertNotIn(TOKEN, repr(args))
        self.assertEqual(kwargs["env"]["UPDATE_GITHUB_REPOSITORY"], install.REPO)
        self.assertEqual(kwargs["env"]["UPDATE_GITHUB_TOKEN_FILE"], str(self.source))
        return subprocess.CompletedProcess(args, 0, json.dumps({"verified": True, "sha": SHA}).encode(), b"")

    def test_valid_candidate_must_pass_exact_owner_private_repo_main_and_existing_ci_verifier(self):
        install.verify_access(TOKEN, self.source, SHA, self.request, self.run_ci)
        self.assertEqual(len(self.requests), 3)
        self.assertEqual(self.target.read_bytes(), b"previous-private-fixture\n")

    def test_repository_admin_can_verify_a_public_or_private_installation(self):
        for private in (True, False):
            with self.subTest(private=private):
                self.requests.clear()
                self.records["user"] = {"id": 7890, "login": "team-admin"}
                self.records["repos/" + install.REPO].update(
                    permissions={"admin": True}, private=private, visibility="private" if private else "public")
                install.verify_access(TOKEN, self.source, SHA, self.request, self.run_ci)
                self.assertEqual(len(self.requests), 3)
                self.assertEqual(self.target.read_bytes(), b"previous-private-fixture\n")

    def test_rejects_wrong_owner_repository_id_visibility_or_name(self):
        changes = [
            ("user", "id", 1),
            ("user", "login", "unknown-account"),
            ("user", "login", "ismd5"),
            ("user", "login", "past-team"),
            ("user", "login", "example-dev"),
            ("user", "id", 98000006),
            ("repos/" + install.REPO, "id", 78102346),
            ("repos/" + install.REPO, "private", False),
            ("repos/" + install.REPO, "full_name", "previous-team/widget"),
        ]
        original = copy.deepcopy(self.records)
        for path, field, value in changes:
            self.records = copy.deepcopy(original)
            self.records[path][field] = value
            with self.subTest(field=field), self.assertRaises(install.Blocked):
                install.verify_access(TOKEN, self.source, SHA, self.request, self.run_ci)
        self.assertFalse(self.backups.exists())

    def test_stale_main_is_blocked(self):
        self.records["repos/" + install.REPO + "/git/ref/heads/main"]["object"]["sha"] = "b" * 40
        with self.assertRaisesRegex(install.Blocked, "current_main_required"):
            install.verify_access(TOKEN, self.source, SHA, self.request, self.run_ci)

    def test_invalid_token_or_sha_never_reaches_api(self):
        for token, sha in [("invalid", SHA), (TOKEN + "\nprivate", SHA), (TOKEN, "main")]:
            with self.subTest(sha=sha), self.assertRaises(install.Blocked):
                install.verify_access(token, self.source, sha, self.request, self.run_ci)
        self.assertEqual(self.requests, [])

    def test_nonzero_ci_gate_cannot_pass_by_printing_verified_json(self):
        def failed(args, **kwargs):
            return subprocess.CompletedProcess(
                args, 1, json.dumps({"verified": True, "sha": SHA}).encode(), TOKEN.encode()
            )

        with self.assertRaisesRegex(install.Blocked, "installed_ci_gate_rejected") as error:
            install.verify_access(TOKEN, self.source, SHA, self.request, failed)
        self.assertNotIn(TOKEN, str(error.exception))
        self.assertEqual(self.target.read_bytes(), b"previous-private-fixture\n")

    def test_wrong_missing_or_malformed_ci_payload_remains_blocked(self):
        for raw in (
            b"raw private error",
            b"[]",
            b'{"verified":false}',
            json.dumps({"verified": True, "sha": "b" * 40}).encode(),
            b"x" * 17000,
        ):

            def invalid(args, **kwargs):
                return subprocess.CompletedProcess(args, 0, raw, TOKEN.encode())

            with self.assertRaises(install.Blocked):
                install.verify_access(TOKEN, self.source, SHA, self.request, invalid)

    def test_rotation_keeps_private_old_bytes_and_repeated_token_preserves_inode_and_mtime(self):
        self.assertEqual(install.persist(TOKEN, self.target, self.backups), "updated")
        self.assertEqual(self.target.read_bytes(), TOKEN.encode() + b"\n")
        self.assertEqual(self.target.stat().st_mode & 0o777, 0o600)
        old = list(self.backups.iterdir())
        self.assertEqual(len(old), 1)
        self.assertEqual(old[0].read_bytes(), b"previous-private-fixture\n")
        self.assertEqual(old[0].stat().st_mode & 0o777, 0o600)
        before = self.target.stat()
        self.assertEqual(install.persist(TOKEN, self.target, self.backups), "unchanged")
        after = self.target.stat()
        self.assertEqual((before.st_ino, before.st_mtime_ns), (after.st_ino, after.st_mtime_ns))
        self.assertEqual(len(list(self.backups.iterdir())), 1)

    def test_target_symlink_or_public_permissions_cannot_be_adopted(self):
        self.target.unlink()
        self.target.symlink_to(self.source)
        with self.assertRaises(install.Blocked):
            install.persist(TOKEN, self.target, self.backups)
        self.assertEqual(self.source.read_text(), TOKEN)
        self.target.unlink()
        self.target.write_text("private old")
        self.target.chmod(0o644)
        with self.assertRaises(install.Blocked):
            install.persist(TOKEN, self.target, self.backups)
        self.assertEqual(self.target.read_text(), "private old")

    def test_backup_symlink_is_rejected_without_changing_original_credential(self):
        self.backups.mkdir(mode=0o700)
        name = "github-token-" + install.hashlib.sha256(self.target.read_bytes()).hexdigest() + ".before"
        (self.backups / name).symlink_to(self.source)
        with self.assertRaises(install.Blocked):
            install.persist(TOKEN, self.target, self.backups)
        self.assertEqual(self.target.read_bytes(), b"previous-private-fixture\n")
        self.assertEqual(self.source.read_text(), TOKEN)

    def test_candidate_read_enforces_private_mode_owner_and_regular_file(self):
        self.assertEqual(install.secure_read(self.source, os.geteuid()), TOKEN.encode())
        with self.assertRaises(install.Blocked):
            install.secure_read(self.source, os.geteuid() + 1000)
        self.source.chmod(0o644)
        with self.assertRaises(install.Blocked):
            install.secure_read(self.source, os.geteuid())

    def test_host_installer_refuses_actual_lab_or_hosted_runner_before_any_mutation(self):
        result = subprocess.run(
            [
                "python3",
                str(ROOT / "scripts/ci/install-github-read-token.py"),
                "--input",
                REMOTE,
                "--sha",
                SHA,
            ],
            capture_output=True,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(b"approved_aws_root_required", result.stderr)

    def ssh(self, args, **kwargs):
        self.assertNotIn(TOKEN, repr(args))
        self.assertNotIn("fixture-ssh-private-key", repr(args))
        self.assertEqual(kwargs["input"], TOKEN.encode())
        self.assertNotIn("SERVER_SSH_KEY", kwargs["env"])
        self.assertNotIn("ISMD5_UPDATE_GITHUB_TOKEN", kwargs["env"])
        self.assertIn("StrictHostKeyChecking=yes", args)
        self.assertIn("HostKeyAlgorithms=ecdsa-sha2-nistp256", args)
        self.assertIn("ubuntu@54.251.95.15", args)
        self.assertIn("mktemp -d /tmp/ismd5-ci-token.XXXXXXXX", args[-1])
        self.key_path = Path(args[args.index("-i") + 1])
        self.assertEqual(self.key_path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.key_path.read_text(), "fixture-ssh-private-key\n")
        self.known_hosts = Path(next(a for a in args if a.startswith("UserKnownHostsFile=")).split("=", 1)[1])
        self.assertIn("ecdsa-sha2-nistp256", self.known_hosts.read_text())
        return subprocess.CompletedProcess(args, 0, (REMOTE + "\n").encode(), b"")

    def test_upload_uses_only_ssh_stdin_and_removes_local_key_files(self):
        self.assertEqual(stage.transfer(self.env, run=self.ssh), REMOTE)
        self.assertFalse(self.key_path.exists())
        self.assertFalse(self.known_hosts.exists())
        self.assertEqual((self.root / "output").read_text(), "path=" + REMOTE + "\n")

    def test_optional_absent_credential_and_absent_cleanup_path_never_connect(self):
        def forbidden(*args, **kwargs):
            self.fail("unexpected SSH call")

        env = {**self.env, "ISMD5_UPDATE_GITHUB_TOKEN": ""}
        self.assertEqual(stage.transfer(env, run=forbidden), "")
        self.assertEqual(stage.transfer(env, cleanup=True, run=forbidden), "")

    def test_wrong_target_or_injected_cleanup_path_never_connects(self):
        def forbidden(*args, **kwargs):
            self.fail("unexpected SSH call")

        with self.assertRaises(Exception):
            stage.transfer({**self.env, "SERVER_HOST": "unapproved"}, run=forbidden)
        for path in (
            "/tmp/foreign",
            REMOTE + ";touch /tmp/foreign",
            "/tmp/ismd5-ci-token.ABCD1234/../token",
        ):
            with self.assertRaises(stage.Blocked):
                stage.transfer({**self.env, "ISMD5_CI_CREDENTIAL_PATH": path}, cleanup=True, run=forbidden)

    def test_ssh_error_does_not_publish_unknown_path_or_expose_diagnostics(self):
        def failed(args, **kwargs):
            self.ssh(args, **kwargs)
            return subprocess.CompletedProcess(args, 1, TOKEN.encode(), TOKEN.encode())

        with self.assertRaises(stage.Blocked) as error:
            stage.transfer(self.env, run=failed)
        self.assertNotIn(TOKEN, str(error.exception))
        self.assertFalse((self.root / "output").exists())
        self.assertFalse(self.key_path.exists())

    def test_cleanup_only_removes_validated_owned_candidate_over_same_pinned_transport(self):
        def cleanup(args, **kwargs):
            self.assertIsNone(kwargs["input"])
            self.assertNotIn(TOKEN, repr(args))
            self.assertIn("StrictHostKeyChecking=yes", args)
            self.assertIn("stat -c %u", args[-1])
            self.assertIn('rmdir -- "$d"', args[-1])
            self.assertNotIn("rm -rf", args[-1])
            return subprocess.CompletedProcess(args, 0, b"", b"")

        env = {**self.env, "ISMD5_CI_CREDENTIAL_PATH": REMOTE}
        self.assertEqual(stage.transfer(env, cleanup=True, run=cleanup), REMOTE)


if __name__ == "__main__":
    unittest.main()
