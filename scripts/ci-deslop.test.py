"""Offline contract checks for ci-deslop.py. No release download or external service."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location("deslop", Path(__file__).with_name("ci-deslop.py"))
ci = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ci)


class Advisory(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(tmp.name)
        ci.git("init", "-q", "-b", "main")
        ci.git("config", "user.name", "Local test")
        ci.git("config", "user.email", "local@example.invalid")
        self.out = io.StringIO()

    def commit(self, changes):
        for path, code in changes.items():
            file = Path(path)
            file.parent.mkdir(parents=True, exist_ok=True)
            if code is None:
                file.unlink()
            else:
                file.write_text(code)
        ci.git("add", ".")
        ci.git("commit", "-qm", "fixture")
        return ci.git("rev-parse", "HEAD").decode().strip()

    def test_exclusions_and_no_download(self):
        base = self.commit({"index.js": "x"})
        Path("link.js").symlink_to("index.js")
        head = self.commit({"README.md": "", "code.php": "", "android/main.js": "",
                            "public/plugins/a.js": "", "public/default/plugins/a.js": ""})
        with mock.patch.object(ci, "install") as download, contextlib.redirect_stdout(self.out):
            ci.run(base, head)
        download.assert_not_called()
        self.assertIn("no eligible", self.out.getvalue())

    def test_merge_base_and_group_selection(self):
        first = self.commit({"public/ui.js": "A", "test/unit/tool.test.js": "B", "api.js": "C"})
        base = self.commit({"api.js": "change only on main"})
        ci.git("switch", "-qc", "feature", first)
        head = self.commit({"test/unit/tool.test.js": None, "public/ui.js": "new content"})
        Path("public/ui.js").write_text("uncommitted")
        fake = Path("linter").resolve()
        fake.write_text("#!/bin/sh\n"
                        "test -f package.json || exit 2\n"
                        "if test -e public/ui.js && grep -q 'new content' public/ui.js; then\n"
                        " echo '{\"ok\":false,\"count\":1,\"diagnostics\":[{\"lint\":\"long-file\","
                        "\"file\":\"public/ui.js\",\"key\":\"public/ui.js\",\"line\":1}]}'\n exit 1\nfi\n"
                        "echo '{\"ok\":true,\"count\":0,\"diagnostics\":[]}'\n")
        fake.chmod(0o700)
        with mock.patch.object(ci, "install", return_value=fake), contextlib.redirect_stdout(self.out):
            ci.run(base, head)
        output = self.out.getvalue()
        self.assertIn(first + ".." + head, output)
        self.assertNotIn("backend", output)
        self.assertIn("deslop tests", output)
        self.assertIn("deslop ui | base=0 head=1 new=1", output)
        self.assertIn("long-file public/ui.js line 1", output)

    def test_stable_key_and_bounded_safe_annotations(self):
        key = ("time-in-test", "test/a.test.js", "clock", 1)
        old = {key: 2, ("long-file", "old.js", "old.js", 1): 1}
        new = {key: 100, ("wide-directory", "", "a\n::error::%0A", 1): None}
        new.update({("wide-directory", "", f"b{i}", 1): None for i in range(15)})
        with contextlib.redirect_stdout(self.out):
            ci.report("tests", old, new)
        log = self.out.getvalue()
        self.assertEqual(log.count("::warning"), 12)
        self.assertIn("new=16 removed=1", log)
        for token in ["::error", "%0A", "time-in-test"]:
            self.assertNotIn(token, log)

    def test_duplicate_clock_keys_remain_distinct(self):
        item = {"file": "a.test.js", "key": "same", "line": 1, "lint": "time-in-test"}
        rows = [item, dict(item, line=9)]
        raw = json.dumps({"diagnostics": rows, "count": 2, "ok": False})
        findings = ci.parse(subprocess.CompletedProcess([], 1, stdout=raw))
        self.assertEqual(list(findings.values()), [1, 9])

    def test_unavailable_is_not_clean(self):
        with self.assertRaises(RuntimeError):
            ci.parse(subprocess.CompletedProcess([], 2, stdout=b""))
        with self.assertRaises(ValueError):
            ci.parse(subprocess.CompletedProcess([], 1, stdout=json.dumps({"count": 0, "ok": True, "diagnostics": []})))
        with self.assertRaises(ValueError):
            ci.run("--help", "0" * 40)

    def test_archive_must_match_pin(self):
        with mock.patch.object(ci.urllib.request, "urlopen", return_value=io.BytesIO(b"wrong archive")):
            with self.assertRaisesRegex(ValueError, "checksum"):
                ci.install(Path.cwd())
        self.assertFalse(Path("deslop-please").exists())


    def test_scanner_failure_never_masks_required_status(self):
        source = Path(ci.__file__).parent
        Path("scripts").mkdir()
        Path("test/unit").mkdir(parents=True)
        for name in ["ci-fast.js", "ci-test-files.js"]:
            Path("scripts", name).write_bytes((source / name).read_bytes())
        Path("scripts/ci-deslop.py").write_text("raise SystemExit(2)\n")
        Path("scripts/release-hygiene.js").write_text("")
        Path("scripts/check-project.js").write_text("console.log('required ran');process.exit(+process.env.EXIT);")
        base = self.commit({"docs/example.md": "first"})
        head = self.commit({"docs/example.md": "second"})
        for status in (0, 7):
            result = subprocess.run(["node", "scripts/ci-fast.js", base, head], text=True, capture_output=True,
                                    env={"PATH": os.environ["PATH"], "GITHUB_ACTIONS": "true",
                                         "GITHUB_EVENT_NAME": "pull_request", "EXIT": str(status)})
            self.assertIn("deslop report incomplete", result.stdout)
            self.assertIn("required ran", result.stdout)
            self.assertEqual(result.returncode, status, result.stderr)

    def test_unreadable_group_is_not_reported_as_zero(self):
        base = self.commit({"test/a.js": "x"})
        head = self.commit({"test/a.js": "y", "app.js": "z"})
        with mock.patch.object(ci, "install"), mock.patch.object(ci, "scan", side_effect=[{}, {}, RuntimeError()]), \
                contextlib.redirect_stdout(self.out):
            ci.run(base, head)
        self.assertIn("deslop backend |", self.out.getvalue())
        self.assertIn("deslop tests incomplete", self.out.getvalue())
        self.assertNotIn("deslop tests |", self.out.getvalue())

if __name__ == "__main__":
    unittest.main()
