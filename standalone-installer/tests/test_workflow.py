"""Mock-backed workflow control-flow tests: never call Docker or host package managers."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import types
import unittest
from unittest.mock import patch
import zipfile

HERE = Path(__file__).resolve().parents[1]
COMMIT = "a" * 40
IMAGE = {name: f"example.com/qit/{name}@sha256:" + (str(i) * 64)
         for i, name in enumerate(("app", "mongodb", "redis"), 1)}


def sha(data):
    return hashlib.sha256(data).hexdigest()


class FakeSystem:
    def __init__(self):
        self.host_calls = 0
        self.plan_calls = 0
        self.prepare_calls = 0
        self.developer_calls = 0
        self.download_calls = 0
        self.changed_host_at = 0
        self.changed_stage = False
        self.image_tar = False
        self.developer_wrong = False
        self.broken_compose = False
        self.online_payload: bytes | None = None

    def fake_modules(self):
        s = self
        dist = types.ModuleType("distribution")
        deploy = types.ModuleType("deploy_engine")
        dist.COMMIT_RE = __import__("re").compile(r"^[a-f0-9]{40}$")
        dist.SHA_RE = __import__("re").compile(r"^[a-f0-9]{64}$")
        dist.MAX_FETCH_BYTES = 12 * 1024**3
        dist.DistributionError = type("DistributionError", (Exception,), {})
        dist.digest_file = lambda p: sha(p.read_bytes())

        def reject(target):
            if not target.is_absolute() or target.exists() or target.is_symlink():
                raise dist.DistributionError("Unsafe or existing target")
            if not target.parent.is_dir() or target.parent.is_symlink() or target.parent.resolve() != target.parent:
                raise dist.DistributionError("Unsafe parent")
            if any(parent == Path("/etc") for parent in (target, *target.parents)):
                raise dist.DistributionError("Protected directory")

        def verify(path):
            with zipfile.ZipFile(path) as z:
                manifest = json.loads(z.read("manifest.json"))
                for n, meta in manifest["files"].items():
                    if sha(z.read(n)) != meta["sha256"]:
                        raise dist.DistributionError("Payload checksum mismatch")
                return manifest

        def bundle(path, target):
            reject(target)
            m = verify(path)
            target.mkdir(mode=0o700)
            with zipfile.ZipFile(path) as z:
                for name in m["files"]:
                    dst = target / name.removeprefix("payload/")
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    dst.write_bytes(z.read(name))
            (target / "release-manifest.json").write_text(json.dumps(m))
            return m

        def developer(repo, commit, target):
            s.developer_calls += 1
            reject(target)
            target.mkdir(mode=0o700)
            (target / "source.txt").write_text("safe source only")
            return {"commit": ("b" * 40 if s.developer_wrong else commit)}

        def download(url, path):
            s.download_calls += 1
            if not url.startswith("https://"):
                raise dist.DistributionError("HTTPS only")
            path.write_bytes(s.online_payload if s.online_payload is not None else b"not a zip")

        dist.reject_unsafe_target = reject
        dist.verify_bundle = verify
        dist.prepare_bundle = bundle
        dist.prepare_developer = developer
        dist.download = download

        deploy.DeployPlanError = type("DeployPlanError", (Exception,), {})
        def fqdn(domain):
            if not domain.isascii() or not __import__("re").fullmatch(r"[a-z0-9-]+(?:\.[a-z0-9-]+)+", domain):
                raise deploy.DeployPlanError("Invalid domain")
            return domain

        def inspect(domain):
            s.host_calls += 1
            return {"domain": domain,
                    "host": {"os": "ubuntu", "version": "24.04", "arch": "x86_64",
                             "nginx": "system", "aaPanel": False,
                             "appPort": "39081" if s.host_calls >= s.changed_host_at > 0 else "39080"},
                    "fleetResourcesDetected": False, "existingInstallation": False}

        def validate(stage, commit):
            m = json.loads((stage / "release-manifest.json").read_text())
            if m["commit"] != commit or set(m.get("registryImages", {})) != {"app", "mongodb", "redis"}:
                raise deploy.DeployPlanError("Unsigned/mutable or incomplete staged release")
            for name, meta in m["files"].items():
                rel = name.removeprefix("payload/")
                if sha((stage / rel).read_bytes()) != meta["sha256"]:
                    raise deploy.DeployPlanError("Staged checksum mismatch")
            if s.changed_stage:
                raise deploy.DeployPlanError("Staging was changed")
            return m

        def make(manifest, report):
            s.plan_calls += 1
            return {"schemaVersion": 1, "project": "quangit-standalone",
                    "appBinding": "127.0.0.1:" + report["host"]["appPort"],
                    "domain": report["domain"], "host": report["host"],
                    "ingress": {"kind": "system-nginx-preview", "writesExistingSites": False},
                    "installationEnabled": False, "hostServicesChanged": False}

        def prepare(plan, path):
            s.prepare_calls += 1
            reject(path)
            path.mkdir(mode=0o700)
            (path / "plan.json").write_text(json.dumps({"wrong": True} if s.broken_compose else plan))
            (path / "secrets").mkdir(mode=0o700)
            (path / "secrets/app.env").write_text("JWT_SECRET=VERY_SECRET_KEEP_PRIVATE")

        deploy.fqdn = fqdn
        deploy.inspect_host = inspect
        deploy.validate_staged_release = validate
        deploy.make_plan = make
        deploy.prepare = prepare
        return dist, deploy


@contextmanager
def load_workflow(fake):
    dist, deploy = fake.fake_modules()
    with patch.dict(sys.modules, {"distribution": dist, "deploy_engine": deploy}):
        spec = importlib.util.spec_from_file_location("quangit_workflow_under_test", HERE / "workflow.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        yield module


def make_zip(path, *, commit=COMMIT, registry=True, images=False, payload=b"valid-source"):
    m = {"schemaVersion": 1, "version": "1.0.0", "commit": commit,
         "files": {"payload/foo.txt": {"sha256": sha(payload), "bytes": len(payload)}},
         "registryImages": IMAGE if registry else {}, "images": {"app": "local.tar"} if images else {}}
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("manifest.json", json.dumps(m))
        z.writestr("payload/foo.txt", payload)
    return sha(path.read_bytes())


class WorkflowFixtures(unittest.TestCase):
    def setUp(self):
        self.sandbox = tempfile.TemporaryDirectory(prefix="quangit-wf-tests-")
        self.addCleanup(self.sandbox.cleanup)
        self.root = Path(self.sandbox.name)
        self.parent = self.root / "private"
        self.parent.mkdir(mode=0o700)
        self.bundle = self.root / "bundle.zip"
        self.pin = make_zip(self.bundle)
        self.fake = FakeSystem()

    def args(self, **kw):
        obj = {"source": "offline", "domain": "lab.example.com", "commit": COMMIT,
               "bundle": self.bundle, "sha256": self.pin, "url": None, "repo": None,
               "dry_run": True, "prepare": False, "workspace": None}
        obj.update(kw)
        return argparse.Namespace(**obj)

    def test_offline_dry_run_verifies_release_without_persistent_files(self):
        with load_workflow(self.fake) as wf:
            before = sorted(self.parent.iterdir())
            result = wf.build_workflow(self.args())
            self.assertFalse(result["prepared"])
            self.assertTrue(result["readyForComposePreview"])
            self.assertEqual(result["zipSha256"], self.pin)
            self.assertEqual(result["project"], "quangit-standalone")
            self.assertFalse(result["packagesInstalled"])
            self.assertFalse(result["productionCertified"])
            self.assertEqual(sorted(self.parent.iterdir()), before)
            self.assertEqual(self.fake.prepare_calls, 0)

    def test_prepared_workspace_is_private_and_receipt_has_no_secrets(self):
        target = self.parent / "new"
        with load_workflow(self.fake) as wf:
            r = wf.build_workflow(self.args(dry_run=False, prepare=True, workspace=target))
        self.assertTrue(r["prepared"])
        self.assertTrue((target / "release/foo.txt").is_file())
        self.assertTrue((target / "config/plan.json").is_file())
        self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE((target / "workflow-receipt.json").stat().st_mode), 0o600)
        receipt = (target / "workflow-receipt.json").read_text()
        self.assertNotIn("VERY_SECRET", receipt)
        self.assertTrue(json.loads(receipt)["readyForComposePreview"])
        self.assertEqual(self.fake.prepare_calls, 1)

    def test_refuses_occupied_workspace_without_clobbering(self):
        target = self.parent / "new"
        target.mkdir()
        (target / "preserve.txt").write_text("do not overwrite")
        with load_workflow(self.fake) as wf:
            with self.assertRaisesRegex(Exception, "existing target"):
                wf.build_workflow(self.args(dry_run=False, prepare=True, workspace=target))
        self.assertEqual((target / "preserve.txt").read_text(), "do not overwrite")

    def test_invalid_zip_pin_refused_before_extraction(self):
        with load_workflow(self.fake) as wf:
            with self.assertRaisesRegex(Exception, "ZIP SHA-256"):
                wf.build_workflow(self.args(sha256="0" * 64))
        self.assertEqual(self.fake.plan_calls, 0)

    def test_independent_commit_is_mandatory(self):
        with load_workflow(self.fake) as wf:
            with self.assertRaisesRegex(Exception, "independently trusted"):
                wf.build_workflow(self.args(commit="main"))
            with self.assertRaisesRegex(Exception, "Release commit"):
                wf.build_workflow(self.args(commit="b" * 40))

    def test_stage_mutation_aborts_without_published_workspace(self):
        self.fake.changed_stage = True
        target = self.parent / "new"
        with load_workflow(self.fake) as wf:
            with self.assertRaisesRegex(Exception, "Staging was changed"):
                wf.build_workflow(self.args(dry_run=False, prepare=True, workspace=target))
        self.assertFalse(target.exists())

    def test_host_network_change_aborts_before_publishing(self):
        self.fake.changed_host_at = 2
        target = self.parent / "new"
        with load_workflow(self.fake) as wf:
            with self.assertRaisesRegex(Exception, "Host environment changed"):
                wf.build_workflow(self.args(dry_run=False, prepare=True, workspace=target))
        self.assertFalse(target.exists())

    def test_tampered_compose_plan_never_published(self):
        self.fake.broken_compose = True
        target = self.parent / "new"
        with load_workflow(self.fake) as wf:
            with self.assertRaisesRegex(Exception, "Prepared Compose plan differs"):
                wf.build_workflow(self.args(dry_run=False, prepare=True, workspace=target))
        self.assertFalse(target.exists())

    def test_offline_tar_never_advertised_deployable(self):
        self.pin = make_zip(self.bundle, images=True)
        with load_workflow(self.fake) as wf:
            with self.assertRaisesRegex(Exception, "TAR loading is not certified"):
                wf.build_workflow(self.args())

    def test_missing_registry_digests_rejected(self):
        self.pin = make_zip(self.bundle, registry=False)
        with load_workflow(self.fake) as wf:
            with self.assertRaisesRegex(Exception, "incomplete staged release"):
                wf.build_workflow(self.args())

    def test_developer_does_not_make_compose_plan(self):
        with load_workflow(self.fake) as wf:
            result = wf.build_workflow(self.args(source="developer", repo="/tmp/pinned-repo",
                                                 bundle=None, sha256=None))
        self.assertTrue(result["sourceOnly"])
        self.assertFalse(result["readyForComposePreview"])
        self.assertEqual(self.fake.plan_calls, 0)
        self.assertEqual(self.fake.prepare_calls, 0)

    def test_developer_prepare_only_publishes_source_and_receipt(self):
        target = self.parent / "developer"
        with load_workflow(self.fake) as wf:
            r = wf.build_workflow(self.args(source="developer", repo="/tmp/pinned-repo",
                                            bundle=None, sha256=None, dry_run=False,
                                            prepare=True, workspace=target))
        self.assertTrue(r["prepared"])
        self.assertFalse((target / "config").exists())
        self.assertTrue((target / "source/source.txt").is_file())

    def test_developer_commit_mismatch_aborts(self):
        self.fake.developer_wrong = True
        with load_workflow(self.fake) as wf:
            with self.assertRaisesRegex(Exception, "commit does not match"):
                wf.build_workflow(self.args(source="developer", repo="/tmp/pinned-repo",
                                            bundle=None, sha256=None))

    def test_online_requires_https_and_sha_pin(self):
        self.fake.online_payload = self.bundle.read_bytes()
        with load_workflow(self.fake) as wf:
            result = wf.build_workflow(self.args(source="online", bundle=None,
                                                url="https://releases.example.org/quangit.zip"))
            self.assertEqual(result["source"], "online")
            self.assertEqual(self.fake.download_calls, 1)
            with self.assertRaisesRegex(Exception, "HTTPS"):
                wf.build_workflow(self.args(source="online", bundle=None, url="http://localhost/x.zip"))

    def test_inconsistent_source_and_mode_arguments_blocked(self):
        with load_workflow(self.fake) as wf:
            for args in [self.args(source="offline", url="https://x/evil.zip"),
                         self.args(source="developer", repo="x", sha256="b"*64),
                         self.args(workspace=self.parent / "new"),
                         self.args(dry_run=False, prepare=True)]:
                with self.assertRaises(Exception):
                    wf.build_workflow(args)

    def test_rejects_world_or_group_writable_parent(self):
        shared = self.root / "shared"
        shared.mkdir(mode=0o777)
        shared.chmod(0o777)
        with load_workflow(self.fake) as wf:
            with self.assertRaisesRegex(Exception, "not be writable"):
                wf.build_workflow(self.args(dry_run=False, prepare=True, workspace=shared / "new"))

    def test_atomic_publish_cannot_replace_empty_dir(self):
        with load_workflow(self.fake) as wf:
            src = self.parent / "source"
            src.mkdir()
            dst = self.parent / "occupied"
            dst.mkdir()
            with self.assertRaisesRegex(Exception, "appeared or cannot"):
                wf.atomic_publish(src, dst)
            self.assertTrue(src.is_dir())
            self.assertTrue(dst.is_dir())

    def test_cli_has_no_apply_flag(self):
        # User must not be able to turn --dry-run into package or Docker execution.
        with load_workflow(self.fake) as wf:
            with patch.object(sys, "argv", ["workflow.py", "--source", "offline",
                                            "--domain", "lab.example.com", "--commit", COMMIT,
                                            "--bundle", str(self.bundle), "--sha256", self.pin,
                                            "--dry-run", "--apply"]):
                with self.assertRaises(SystemExit) as ctx:
                    wf.main()
                self.assertEqual(ctx.exception.code, 2)


if __name__ == "__main__":
    unittest.main()
