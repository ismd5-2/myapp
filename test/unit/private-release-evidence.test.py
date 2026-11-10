import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location(
    "private_evidence", ROOT / "scripts/ci/private-release-evidence.py"
)
evidence = importlib.util.module_from_spec(spec)
spec.loader.exec_module(evidence)
SHA = "a" * 40
RUN = 910
DIGEST = "sha256:" + "b" * 64


def manifest(kind):
    value = {name: RUN for name in evidence.KINDS[kind][3]}
    value.update(sha=SHA, digest=DIGEST)
    for name in ("production_activated", "activation_authorized"):
        if name in value:
            value[name] = False
    if "admitted" in value:
        value["admitted"] = True
    return value


class Api:
    def __init__(self, kind):
        self.kind = kind
        self.repo = {"id": evidence.REPO_ID, "private": True}
        self.main = SHA
        self.run = {
            "id": RUN,
            "head_sha": SHA,
            "head_branch": "main",
            "event": "workflow_dispatch",
            "path": ".github/workflows/" + evidence.KINDS[kind][0],
            "run_attempt": 2,
            "actor": {"login": "github-actions[bot]"},
            "status": "completed",
            "conclusion": "success",
        }
        self.jobs = [
            {
                "name": evidence.KINDS[kind][4],
                "status": "completed",
                "conclusion": "success",
                "steps": [{"name": n, "conclusion": "success"} for n in evidence.KINDS[kind][5]],
            },
            {
                "name": "Retain private GHCR evidence",
                "status": "completed",
                "conclusion": "success",
                "steps": [{"name": "Publish run-bound private evidence", "conclusion": "success"}],
            },
        ]
        self.raw = json.dumps(manifest(kind)).encode()
        self.tag = "ghcr-evidence-" + kind + "-" + SHA + "-910-2"
        self.release = {
            "id": 12,
            "draft": True,
            "tag_name": self.tag,
            "target_commitish": SHA,
            "author": {"login": "github-actions[bot]"},
        }
        self.set_asset()
        self.calls = []

    def set_asset(self):
        self.release["assets"] = [
            {
                "id": 13,
                "name": evidence.KINDS[self.kind][1],
                "size": len(self.raw),
                "digest": "sha256:" + hashlib.sha256(self.raw).hexdigest(),
                "state": "uploaded",
            }
        ]

    def __call__(self, *args, raw=False):
        self.calls.append(args)
        if args[:3] == ("api", "--method", "POST"):
            body = json.loads(Path(args[args.index("--input") + 1]).read_text())
            if body["tag_name"] != self.tag:
                raise AssertionError("unexpected tag")
            return self.release
        if args[:2] == ("release", "upload"):
            assert "--clobber" not in args
            self.raw = Path(args[3]).read_bytes()
            self.set_asset()
            return {}
        path = args[1]
        if path.endswith("/git/ref/heads/main"):
            return {"object": {"sha": self.main}}
        if path.endswith("/actions/runs/910"):
            return self.run
        if path.endswith("/jobs?per_page=100"):
            return {"jobs": self.jobs}
        if path.endswith("/releases?per_page=100"):
            return [self.release]
        if path.endswith("/releases/12"):
            return self.release
        if path.endswith("/releases/assets/13"):
            assert raw
            return self.raw
        if path == "repos/" + evidence.REPO:
            return self.repo
        raise AssertionError("unexpected API shape")


class PrivateEvidenceTests(unittest.TestCase):
    def env(self, kind, directory):
        return {
            "GITHUB_ACTIONS": "true",
            "RUNNER_ENVIRONMENT": "github-hosted",
            "GITHUB_REPOSITORY": evidence.REPO,
            "GITHUB_REPOSITORY_ID": str(evidence.REPO_ID),
            "GITHUB_REF": "refs/heads/main",
            "GITHUB_EVENT_NAME": "workflow_dispatch",
            "GITHUB_SHA": SHA,
            "GITHUB_WORKFLOW_REF": evidence.REPO
            + "/.github/workflows/"
            + evidence.KINDS[kind][0]
            + "@refs/heads/main",
            "GITHUB_RUN_ID": str(RUN),
            "GITHUB_RUN_ATTEMPT": "2",
            "RUNNER_TEMP": directory,
            "EVIDENCE_JSON": json.dumps(manifest(kind)),
        }

    def fetch(self, call):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "download.json"
            evidence.fetch(call.kind, SHA, RUN, p, call=call)
            self.assertEqual(p.read_bytes(), call.raw)
            self.assertEqual(p.stat().st_mode & 0o777, 0o600)

    def test_all_four_kinds_retain_and_download_exact_private_bytes(self):
        for kind in evidence.KINDS:
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as tmp:
                call = Api(kind)
                result = evidence.publish(kind, SHA, self.env(kind, tmp), call=call)
                self.assertEqual(result["transport"], "private-draft-release")
                self.assertTrue(call.release["draft"])
                self.fetch(call)

    def test_docker_builder_or_untrusted_event_cannot_publish(self):
        for key, value in [
            ("RUNNER_ENVIRONMENT", "self-hosted"),
            ("GITHUB_EVENT_NAME", "pull_request"),
            ("GITHUB_REPOSITORY_ID", "1"),
            ("GITHUB_REF", "refs/heads/other"),
            ("GITHUB_WORKFLOW_REF", "other/workflow"),
            ("GITHUB_SHA", "f" * 40),
        ]:
            with tempfile.TemporaryDirectory() as tmp:
                env = self.env("build", tmp)
                env[key] = value
                call = Api("build")
                with self.assertRaises(evidence.EvidenceError):
                    evidence.publish("build", SHA, env, call=call)
                self.assertFalse(call.calls)

    def test_private_canonical_id_and_current_main_are_mandatory(self):
        for field in ("id", "private", "main"):
            call = Api("build")
            if field == "main":
                call.main = "f" * 40
            else:
                call.repo[field] = 0
            with self.assertRaises(evidence.EvidenceError):
                self.fetch(call)

    def test_source_workflow_actor_branch_and_attempt_are_bound(self):
        for key, value in [
            ("head_sha", "f" * 40),
            ("head_branch", "other"),
            ("path", "other.yml"),
            ("actor", {"login": "untrusted"}),
            ("event", "push"),
            ("run_attempt", 0),
        ]:
            call = Api("build")
            call.run[key] = value
            with self.assertRaises(evidence.EvidenceError):
                self.fetch(call)

    def test_failed_running_or_skipped_run_cannot_be_consumed(self):
        for key, value in [("status", "in_progress"), ("conclusion", "failure"), ("conclusion", "skipped")]:
            call = Api("build")
            call.run[key] = value
            with self.assertRaises(evidence.EvidenceError):
                self.fetch(call)

    def test_missing_or_failed_prerequisite_step_and_duplicate_job_block(self):
        for mode in ("step", "job", "duplicate", "retention"):
            call = Api("build")
            if mode == "step":
                call.jobs[0]["steps"][3]["conclusion"] = "skipped"
            if mode == "job":
                call.jobs[0]["conclusion"] = "failure"
            if mode == "duplicate":
                call.jobs.append(call.jobs[0])
            if mode == "retention":
                call.jobs[1]["conclusion"] = "failure"
            with self.assertRaises(evidence.EvidenceError):
                self.fetch(call)

    def test_published_wrong_owner_or_wrong_source_release_is_rejected(self):
        for field, value in [
            ("draft", False),
            ("target_commitish", "f" * 40),
            ("tag_name", "other"),
            ("author", {"login": "ismd5"}),
        ]:
            call = Api("build")
            call.release[field] = value
            with self.assertRaises(evidence.EvidenceError):
                self.fetch(call)

    def test_wrong_asset_inventory_filename_size_digest_or_state_is_rejected(self):
        for key, value in [
            ("name", "other.json"),
            ("size", 99999),
            ("digest", "sha256:" + "0" * 64),
            ("state", "new"),
        ]:
            call = Api("build")
            call.release["assets"][0][key] = value
            with self.assertRaises(evidence.EvidenceError):
                self.fetch(call)
        call = Api("build")
        call.release["assets"].append(call.release["assets"][0])
        with self.assertRaises(evidence.EvidenceError):
            self.fetch(call)

    def test_download_bytes_are_hashed_before_json_is_trusted(self):
        call = Api("build")
        call.raw = b"changed after asset digest was recorded"
        with self.assertRaisesRegex(evidence.EvidenceError, "download_digest_mismatch"):
            self.fetch(call)

    def test_private_manifest_cannot_change_run_digest_schema_or_activation(self):
        for kind in evidence.KINDS:
            for key, value in [
                ("sha", "f" * 40),
                ("digest", "latest"),
                (evidence.KINDS[kind][2], RUN + 1),
                ("unrequestedSecret", "never-log-this"),
            ]:
                data = manifest(kind)
                data[key] = value
                with self.assertRaises(evidence.EvidenceError):
                    evidence.validate(json.dumps(data).encode(), kind, SHA, RUN)
            for key in ("production_activated", "activation_authorized"):
                if key in manifest(kind):
                    data = manifest(kind)
                    data[key] = True
                    with self.assertRaises(evidence.EvidenceError):
                        evidence.validate(json.dumps(data).encode(), kind, SHA, RUN)

    def test_unsafe_or_existing_fetch_destination_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "existing"
            p.write_bytes(b"keep")
            with self.assertRaises(evidence.EvidenceError):
                evidence.fetch("build", SHA, RUN, p, call=Api("build"))
            self.assertEqual(p.read_bytes(), b"keep")
            link = Path(tmp) / "link"
            link.symlink_to(p)
            with self.assertRaises(evidence.EvidenceError):
                evidence.fetch("build", SHA, RUN, link, call=Api("build"))

    def test_publisher_retry_does_not_clobber_existing_runner_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            call = Api("build")
            env = self.env("build", tmp)
            evidence.publish("build", SHA, env, call=call)
            with self.assertRaises(FileExistsError):
                evidence.publish("build", SHA, env, call=call)


if __name__ == "__main__":
    unittest.main(verbosity=2)
