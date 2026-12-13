import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import os

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location(
    "private_evidence", ROOT / "scripts/ci/private-release-evidence.py"
)
evidence = importlib.util.module_from_spec(spec)
with patch.dict(os.environ, {"GITHUB_REPOSITORY": "Sample-Org/widget", "GITHUB_REPOSITORY_ID": "78102345",
                             "GITHUB_REPOSITORY_OWNER_ID": "540987"}):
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
        self.repo = {"id": evidence.REPO_ID, "private": True, "visibility": "private", "full_name": evidence.REPO}
        self.repo["owner"] = {"id": 540987, "login": "Sample-Org", "type": "Organization"}
        self.access = {"permission": "write", "user": {"id": 621}}
        self.main = SHA
        self.run = {
            "repository": {"id": evidence.REPO_ID}, "head_repository": {"id": evidence.REPO_ID},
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
                "id": 72,
                "run_id": RUN,
                "name": "Retain private GHCR evidence",
                "labels": ["ubuntu-24.04"],
                "runner_group_name": "GitHub Actions",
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
        self.visible = True
        self.logs = b""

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
        if path.endswith("/collaborators/authorized-user/permission"):
            return self.access
        if path.endswith("/git/ref/heads/main"):
            return {"object": {"sha": self.main}}
        if path.endswith("/actions/runs/910"):
            return self.run
        if path.endswith("/jobs?per_page=100"):
            return {"jobs": self.jobs}
        if path.endswith("/releases?per_page=100"):
            return [self.release] if self.visible else []
        if path.endswith("/actions/jobs/72/logs"):
            assert raw
            return self.logs
        if path.endswith("/releases/12"):
            return self.release
        if path.endswith("/releases/assets/13"):
            assert raw
            return self.raw
        if path == "repos/" + evidence.REPO:
            return self.repo
        raise AssertionError("unexpected API shape")


class PrivateEvidenceTests(unittest.TestCase):
    def receipt(self, call):
        return {"transport": "private-draft-release", "kind": call.kind, "sha": SHA, "run_id": RUN,
                "asset_id": 13, "digest": DIGEST, "tag": call.tag,
                "asset_digest": "sha256:" + hashlib.sha256(call.raw).hexdigest(),
                "manifest": call.raw.decode()}

    def log(self, receipt):
        return ("2026-11-10T21:26:18.1150488Z " + evidence.RECEIPT + json.dumps(receipt) + "\n").encode()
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

    def test_public_receipts_round_trip_without_reading_or_creating_drafts(self):
        for kind in evidence.KINDS:
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as tmp:
                call = Api(kind)
                call.repo.update(private=False, visibility="public")
                result = evidence.publish(kind, SHA, self.env(kind, tmp), call=call)
                self.assertEqual(result["transport"], "actions-log")
                self.assertEqual(json.loads(result["manifest"]), manifest(kind))
                call.logs = self.log(result)
                call.raw = result["manifest"].encode()
                self.fetch(call)
                self.assertFalse(any("release" == args[0] or "/releases" in args[1] for args in call.calls))

    def test_repository_owner_transfer_and_actor_permissions_are_checked_for_both_visibilities(self):
        for private in (True, False):
            call = Api("build")
            call.repo.update(private=private, visibility="private" if private else "public")
            call.run["actor"] = {"login": "authorized-user", "id": 621}
            def check():
                return evidence.identity("build", SHA, RUN, finished=True, call=call)
            self.assertEqual(check()[0], private)
            call.access["permission"] = "read"
            with self.assertRaises(evidence.EvidenceError):
                check()
            call.repo["owner"]["type"] = "User"
            call.run["actor"] = {"login": "Sample-Org", "id": 540987}
            self.assertEqual(check()[0], private)
            call.run["actor"]["id"] += 1
            with self.assertRaises(evidence.EvidenceError):
                check()
            call.repo["owner"]["id"] += 1
            with self.assertRaisesRegex(evidence.EvidenceError, "repository_owner_mismatch"):
                check()

    def test_actions_metadata_never_inherits_a_host_repository_id(self):
        with patch.dict(os.environ, {"GITHUB_REPOSITORY": "fresh/widget",
                                     "UPDATE_GITHUB_REPOSITORY_ID": "123456"}, clear=True):
            other = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(other)
            self.assertIsNone(other.REPO_ID)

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
            ("actor", {"login": "ismd5"}),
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

    def test_readonly_tokens_consume_hosted_receipts_when_drafts_are_invisible(self):
        for kind in evidence.KINDS:
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as tmp:
                call = Api(kind)
                receipt = evidence.publish(kind, SHA, self.env(kind, tmp), call=call)
                self.assertEqual(receipt, self.receipt(call))
                call.visible = False
                call.logs = self.log(receipt)
                self.fetch(call)
                self.assertFalse(any("/releases/assets/" in str(args) for args in call.calls))

    def test_hosted_receipt_binds_asset_hash_image_kind_sha_run_and_attempt(self):
        changes = [("asset_digest", "sha256:" + "0" * 64), ("digest", "sha256:" + "c" * 64),
                   ("kind", "independent"), ("sha", "f" * 40), ("run_id", RUN+1),
                   ("tag", "ghcr-evidence-build-" + SHA + "-910-1"), ("asset_id", True),
                   ("transport", "public-release"), ("manifest", "{}")]
        for key, value in changes:
            call = Api("build");call.visible = False
            receipt = self.receipt(call);receipt[key] = value;call.logs = self.log(receipt)
            with self.subTest(key=key), self.assertRaises(evidence.EvidenceError): self.fetch(call)

    def test_ansi_job_logs_are_captured_only_for_the_strict_receipt_parser(self):
        call = Api("build")
        call.visible = False
        call.logs = (b"2026-11-10T21:26:18Z \x1b[36;1mpython3 publish\x1b[0m\n"
                     + self.log(self.receipt(call))
                     + b"2026-11-10T21:26:19Z \x1b[32mComplete\x1b[0m\n")
        def cli(*args, raw=False):
            if args[1].endswith("/logs"):
                self.assertTrue(raw)
                self.assertIn("--allow-escape-sequences", args)
            else:
                self.assertNotIn("--allow-escape-sequences", args)
            return call(*args, raw=raw)
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "manifest.json"
            evidence.fetch("build", SHA, RUN, output, call=cli)
            self.assertEqual(output.read_bytes(), call.raw)
            self.assertNotIn(b"\x1b", output.read_bytes())
        call.logs = b"2026-11-10T21:26:18Z \x1b[32m" + evidence.RECEIPT.encode() + b"{}\x1b[0m\n"
        with self.assertRaisesRegex(evidence.EvidenceError, "retention_receipt_not_unique_or_missing"):
            self.fetch(call)

    def test_receipts_from_wrong_runner_run_or_failed_publish_are_rejected(self):
        for key, value in [("labels", ["self-hosted", "ubuntu-24.04"]),
                           ("runner_group_name", "builder"), ("run_id", RUN+1),
                           ("conclusion", "failure"), ("id", True)]:
            call = Api("build");call.visible = False;call.logs = self.log(self.receipt(call))
            call.jobs[1][key] = value
            with self.subTest(key=key), self.assertRaises(evidence.EvidenceError): self.fetch(call)

    def test_missing_duplicated_malformed_or_oversized_receipts_fail_closed(self):
        call = Api("build");valid = self.log(self.receipt(call))
        cases = [b"", b"no receipt", valid+valid, b"x"*(evidence.MAX_LOG_BYTES+1),
                 b"2026-11-10T21:26:18Z "+evidence.RECEIPT.encode()+b"{}\n",
                 b"2026-11-10T21:26:18Z "+evidence.RECEIPT.encode()+b"not-json\n"]
        for logs in cases:
            call = Api("build");call.visible = False;call.logs = logs
            with self.subTest(length=len(logs)), self.assertRaises(evidence.EvidenceError): self.fetch(call)

    def test_builder_logs_cannot_replace_missing_retention_receipt(self):
        call = Api("build");call.visible = False;call.logs = b"no retention receipt"
        with self.assertRaises(evidence.EvidenceError): self.fetch(call)
        paths = [args[1] for args in call.calls if args[0] == "api"]
        self.assertIn("repos/"+evidence.REPO+"/actions/jobs/72/logs", paths)
        self.assertFalse(any("/actions/jobs/71/logs" in p for p in paths))

    def test_visible_tampered_asset_never_falls_back_to_valid_log_receipt(self):
        call = Api("build");call.logs = self.log(self.receipt(call))
        call.raw = b"changed"
        with self.assertRaisesRegex(evidence.EvidenceError, "download_digest_mismatch"): self.fetch(call)
        self.assertFalse(any("/logs" in str(args) for args in call.calls))

    def test_ambiguous_drafts_never_fall_back_to_a_log_receipt(self):
        call = Api("build");call.logs = self.log(self.receipt(call))
        def duplicated(*args, **kwargs):
            if args[1].endswith("/releases?per_page=100"):return [call.release,call.release]
            return call(*args, **kwargs)
        with tempfile.TemporaryDirectory() as tmp, self.assertRaises(evidence.EvidenceError):
            evidence.fetch("build",SHA,RUN,Path(tmp)/"evidence.json",call=duplicated)
        self.assertFalse(any("/logs" in str(args) for args in call.calls))

    def test_valid_log_hash_never_authorizes_production_activation(self):
        call = Api("preactivation");call.visible = False
        raw = manifest("preactivation");raw["production_activated"] = True
        call.raw = json.dumps(raw).encode();call.set_asset();call.logs = self.log(self.receipt(call))
        with self.assertRaisesRegex(evidence.EvidenceError, "production_activation_forbidden"):
            self.fetch(call)


if __name__ == "__main__":
    unittest.main(verbosity=2)
