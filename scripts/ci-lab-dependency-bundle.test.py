import copy
import importlib.util
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("bundle", Path(__file__).with_name("ci-lab-dependency-bundle.py"))
bundle = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bundle)
S = "b" * 40
IMAGE = "c" * 64


class BundleTests(unittest.TestCase):
    def setUp(self):
        capacity = patch.object(bundle.shutil, "disk_usage", return_value=SimpleNamespace(free=2 * bundle.BUDGET))
        capacity.start()
        self.addCleanup(capacity.stop)

    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix="ldr-bundle-test-")
        cls.addClassCleanup(cls.temp.cleanup)
        cls.root = Path(cls.temp.name)
        observed = cls.root / "observed.json"
        archives = cls.root / "archives"
        upstream = cls.root / "upstream"
        for d in (archives, upstream):
            d.mkdir(mode=0o700)
        upstream_repos = {}
        ui_names = [f"ui-fixture-{i}" for i in range(26)]
        docker_names = sorted(bundle.docker_tool.REQUIRED)
        for repo, source, names in (
            ("ubuntu-base-main", "https://archive.ubuntu.com/ubuntu/pool/", ui_names),
            ("docker", "https://download.docker.com/linux/ubuntu/pool/", docker_names)
        ):
            dest = upstream / repo / "debs"
            dest.mkdir(parents=True, mode=0o700)
            (upstream / repo).chmod(0o700)
            rows = []
            pkg = cls.root / "pkg"
            (pkg / "DEBIAN").mkdir(parents=True, exist_ok=True)
            (pkg / "DEBIAN").chmod(0o755)
            for name in names:
                control = f"Package: {name}\nVersion: 1\nArchitecture: amd64\nMaintainer: Test <example@example.com>\nDescription: fixture\n"
                (pkg / "DEBIAN/control").write_text(control)
                file = dest / (name + "_1_amd64.deb")
                subprocess.run(["dpkg-deb", "--build", str(pkg), str(file)], check=True, stdout=subprocess.DEVNULL)
                rows.append({"file": file.name, "package": name, "version": "1", "arch": "amd64",
                             "sha256": bundle.closure.sha(file), "bytes": file.stat().st_size, "source": source + file.name, "depends": ""})
            upstream_repos[repo] = rows
        upstream_receipt = {"repositoryId": bundle.REPO, "status": "upstream-pins-verified-not-closure",
                            "repositories": upstream_repos}
        bundle.write_json(upstream / "receipt.json", upstream_receipt)
        artifacts = [
            ("runner", "2.338.2", "runner.tar.gz", "https://github.com/actions/runner/releases/download/v2.338.2/actions-runner-linux-x64-2.338.2.tar.gz"),
            ("node", "22.23.5", "node.tar.xz", "https://nodejs.org/dist/v22.23.5/node-v22.23.5-linux-x64.tar.xz"),
            ("gh", "2.106.0", "gh.tar.gz", "https://github.com/cli/cli/releases/download/v2.106.0/gh_2.106.0_linux_amd64.tar.gz"),
            ("browser", "154.0.8037.57", "chrome.zip", "https://storage.googleapis.com/chrome-for-testing-public/154.0.8037.57/linux64/chrome-headless-shell-linux64.zip")
        ]
        pins = []
        for name, version, filename, url in artifacts:
            file = archives / filename
            file.write_bytes(name.encode())
            pins.append({"id": name, "version": version, "file": filename, "source": url,
                         "sha256": bundle.closure.sha(file), "bytes": file.stat().st_size})
        receipt = {"status": "archive-pins-verified-not-approved-lock", "repositoryId": bundle.REPO, "artifacts": pins}
        bundle.write_json(archives / "receipt.json", receipt)
        status = cls.root / "status"
        status.write_text("Package: fixture-base\nStatus: install ok installed\nArchitecture: amd64\nVersion: 1\nMaintainer: Test <example@example.com>\nDescription: base\n\n")
        base = {"repositoryId": bundle.REPO, "status": "offline-signed-image-boot-status-exported",
                "imageSha256": IMAGE, "statusSha256": bundle.closure.sha(status), "statusBytes": status.stat().st_size}
        cls.observation = {"repositoryId": bundle.REPO, "baseStatusReceipt": base, "toolchainReceipt": receipt,
                           "packages": [r for rows in upstream_repos.values() for r in rows],
                           "profiles": {"ui": {"packages": ui_names}, "full-ci": {"packages": ui_names + docker_names}}}
        bundle.write_json(observed, cls.observation)
        cls.inputs = (observed, archives, [upstream], None, status)
        cls.review = {"schema": 1, "repositoryId": bundle.REPO, "sourceSha": S, "role": "ui",
                      "baseImageSha256": IMAGE, "statusSha256": base["statusSha256"],
                      "observedSha256": bundle.closure.sha(observed), "archiveReceiptSha256": bundle.closure.sha(archives / "receipt.json"),
                      "upstreamReceiptSha256": [bundle.closure.sha(upstream / "receipt.json")], "nativeSha256": None}

    def output(self):
        return Path(tempfile.mkdtemp(dir=self.root))

    def test_plan_is_read_only_and_role_bound(self):
        out = self.output()
        for role, count in (("ui", 26), ("full-ci", 31)):
            review = {**self.review, "role": role}
            result = bundle.materialize(review, IMAGE, S, self.inputs, out)
            self.assertEqual((result["packages"], result["readinessAuthorized"]), (count, False))
        self.assertEqual(list(out.iterdir()), [])
        with patch.object(bundle.shutil, "disk_usage", return_value=SimpleNamespace(free=0)):
            with self.assertRaisesRegex(ValueError, "ldr_bundle_capacity"):
                bundle.materialize(self.review, IMAGE, S, self.inputs, out, apply=True)
        for change in ({"role": "admission"}, {"sourceSha": "a" * 40}, {"baseImageSha256": "a" * 64},
                       {"statusSha256": "a" * 64}, {"upstreamReceiptSha256": ["a" * 64]}):
            with self.assertRaises(ValueError):
                bundle.materialize({**self.review, **change}, IMAGE, S, self.inputs, out)

    def test_materialize_and_reverify_exact_full_bundle(self):
        out = self.output()
        review = {**self.review, "role": "full-ci"}
        result = bundle.materialize(review, IMAGE, S, self.inputs, out, apply=True)
        ref = result["receiptSha256"]
        root = out / "verified"
        self.assertEqual(result["solver"]["installCount"], 31)
        self.assertEqual(len(list((root / "ui/debs").iterdir())), 26)
        self.assertEqual(len(list((root / "docker").iterdir())), 5)
        self.assertEqual(bundle.materialize(review, IMAGE, S, self.inputs, out, True, ref)["status"],
                         "dependency-bundle-already-verified")
        with self.assertRaisesRegex(ValueError, "ldr_bundle_review_pin"):
            bundle.materialize(review, IMAGE, S, self.inputs, out, True)
        with self.assertRaisesRegex(ValueError, "ldr_bundle_invalid"):
            bundle.verify(root, ref, S, "ui", IMAGE)
        (root / "unexpected").mkdir(mode=0o700)
        with self.assertRaisesRegex(ValueError, "ldr_bundle_invalid"):
            bundle.verify(root, ref, S, "full-ci", IMAGE)
        (root / "unexpected").rmdir()
        (root / "ui/chrome.zip").write_text("tampered")
        with self.assertRaisesRegex(ValueError, "ldr_bundle_invalid"):
            bundle.verify(root, ref, S, "full-ci", IMAGE)

    def test_failed_solver_leaves_no_publication(self):
        out = self.output()
        with patch.object(bundle.closure, "solver", return_value=subprocess.CompletedProcess([], 2, "", "")):
            with self.assertRaisesRegex(ValueError, "ldr_bundle_closure"):
                bundle.materialize(self.review, IMAGE, S, self.inputs, out, apply=True)
        self.assertEqual(list(out.iterdir()), [])
        result = bundle.materialize(self.review, IMAGE, S, self.inputs, out, apply=True)
        self.assertEqual(result["solver"]["installCount"], 26)

    def test_duplicate_candidate_and_unexpected_upstream_file_denied(self):
        observed = copy.deepcopy(self.observation)
        observed["packages"].append(observed["packages"][0])
        bad = self.root / "duplicate.json"
        bundle.write_json(bad, observed)
        with self.assertRaisesRegex(ValueError, "ldr_bundle_duplicate"):
            bundle.materialize({**self.review, "observedSha256": bundle.closure.sha(bad)}, IMAGE, S,
                               (bad, *self.inputs[1:]), self.output())
        file = self.inputs[2][0] / "ubuntu-base-main/debs/extra"
        file.touch()
        try:
            with self.assertRaisesRegex(ValueError, "ldr_bundle_upstream_extra"):
                bundle.materialize(self.review, IMAGE, S, self.inputs, self.output())
        finally:
            file.unlink()

    def test_reviewed_fresh_base_profile_can_change_closure_size(self):
        current = copy.deepcopy(self.observation)
        departed = current["profiles"]["ui"]["packages"].pop()
        current["profiles"]["full-ci"]["packages"].remove(departed)
        current["packages"].remove(next(row for row in current["packages"] if row["package"] == departed))
        observed = self.root / "fresh-profile.json"
        bundle.write_json(observed, current)
        review = {**self.review, "observedSha256": bundle.closure.sha(observed), "role": "full-ci"}
        inputs = (observed, *self.inputs[1:])
        result = bundle.materialize(review, IMAGE, S, inputs, self.output(), apply=True)
        self.assertEqual(result["solver"]["installCount"], 30)
        current["profiles"]["full-ci"]["packages"].remove("docker-ce")
        observed.unlink()
        bundle.write_json(observed, current)
        with self.assertRaisesRegex(ValueError, "ldr_bundle_profile"):
            bundle.materialize({**review, "observedSha256": bundle.closure.sha(observed)}, IMAGE, S, inputs, self.output())


if __name__ == "__main__":
    unittest.main()
