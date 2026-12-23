"""No host package, service or configuration changes."""
from pathlib import Path
import sys
import subprocess
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import nginx_update as njs


class NjsSetup(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.root = Path(home.name)
        self.target = self.root / "conf" / "selector.mjs"
        self.module = self.root / njs.MODULE
        self.original_trusted = njs.trusted
        for name, value in (("TARGET", self.target), ("trusted", lambda path: path)):
            mock = patch.object(njs, name, value)
            mock.start()
            self.addCleanup(mock.stop)

    @patch.object(njs, "probe")
    @patch.object(njs, "install_deb")
    @patch.object(njs, "run")
    def test_missing_installs_once_then_probes_existing_module(self, run, install, probe):
        with patch.object(njs, "module_for", side_effect=[None, self.module, self.module]), \
                patch.object(njs, "APT", sys.executable):
            self.assertEqual(njs.provision(njs.SYSTEM), "ready")
            before = self.target.stat()
            self.assertEqual(njs.provision(njs.SYSTEM), "ready")
        install.assert_called_once()
        self.assertEqual(probe.call_count, 2)
        self.assertEqual(self.target.stat().st_ino, before.st_ino)
        self.assertEqual(self.target.read_bytes(), njs.SELECTOR.read_bytes())
        self.assertEqual(before.st_mode & 0o777, 0o644)
        self.assertEqual(run.call_count, 4)

    @patch.object(njs, "run")
    @patch.object(njs, "module_for", return_value=None)
    def test_no_foreign_module_on_panel_or_network_in_offline_mode(self, modules, run):
        for binary, online in [(njs.PANEL, True), (njs.SYSTEM, False)]:
            self.assertEqual(njs.provision(binary, online=online), "custom-or-offline")
        self.assertFalse(self.target.exists())
        self.assertEqual(run.call_count, 2)

    @patch.object(njs, "run")
    @patch.object(njs, "module_for", return_value=Path("/module"))
    def test_mismatched_abi_and_unowned_script(self, modules, run):
        with patch.object(njs, "probe", side_effect=njs.SetupError("bad ABI")), self.assertRaises(njs.SetupError):
            njs.provision(njs.SYSTEM)
        self.assertEqual(list(self.target.parent.iterdir()), [])
        self.target.write_text("other")
        with self.assertRaisesRegex(njs.SetupError, "existing selector"):
            njs.provision(njs.SYSTEM)
        self.assertEqual(self.target.read_text(), "other")

    @patch.object(njs, "module_for", return_value=Path("/module"))
    @patch.object(njs, "probe")
    @patch.object(njs, "run")
    def test_restored_vhost_recovers_only_its_missing_selector(self, run, probe, modules):
        def check(args):
            if not self.target.exists():
                cause = subprocess.CalledProcessError(1, args, stderr=f"Cannot find module {self.target}")
                raise njs.SetupError("nginx -t failed") from cause
            self.assertEqual(self.target.read_bytes(), njs.SELECTOR.read_bytes())
        run.side_effect = check
        self.assertEqual(njs.provision(njs.SYSTEM), "ready")
        self.assertEqual(run.call_count, 2)

    @patch.object(njs, "module_for", return_value=Path("/module"))
    @patch.object(njs, "probe")
    @patch.object(njs, "run")
    def test_final_config_error_removes_only_a_new_selector(self, run, probe, modules):
        for previous in [False, True]:
            if previous:
                self.target.write_bytes(njs.SELECTOR.read_bytes())
            run.side_effect = ["", njs.SetupError("bad config")]
            with self.assertRaises(njs.SetupError):
                njs.provision(njs.SYSTEM)
            self.assertEqual(self.target.exists(), previous)

    @patch.object(njs, "module_for", return_value=None)
    @patch.object(njs, "install_deb")
    @patch.object(njs, "run", side_effect=njs.SetupError("bad TLS"))
    def test_unrelated_config_failure_blocks_install(self, run, install, modules):
        with self.assertRaises(njs.SetupError):
            njs.provision(njs.SYSTEM)
        install.assert_not_called()

    def test_reject_symlink(self):
        self.module.symlink_to(njs.SELECTOR)
        with self.assertRaises(njs.SetupError):
            self.original_trusted(self.module)

    @patch.object(njs, "run")
    def test_repository_without_module_does_not_replace_nginx(self, run):
        run.side_effect = [njs.SetupError("no candidate"), "", njs.SetupError("no candidate"), ""]
        self.assertFalse(njs.install_deb(njs.SYSTEM, njs.SELECTOR))
        self.assertFalse(any("-y" in call.args[0] for call in run.call_args_list))

    @patch.object(njs, "run")
    def test_no_nginx_upgrade_or_replacement(self, run):
        run.return_value = "Inst nginx [1] (2 Ubuntu)\nInst libnginx-mod-http-js (1 Ubuntu)"
        with self.assertRaisesRegex(njs.SetupError, "other host software"):
            njs.install_deb(njs.SYSTEM, njs.SELECTOR)
        run.assert_called_once()

    @patch.object(njs, "run")
    def test_preflight_precedes_install_and_candidate_is_pinned(self, run):
        def command(args, cwd=None):
            if "-s" in args:
                return "Inst libnginx-mod-stream (1 Ubuntu)\nInst libnginx-mod-http-js (0.8.2-1 Ubuntu)"
            if "download" in args:
                (Path(cwd) / "module.deb").touch()
            return ""
        run.side_effect = command
        with patch.object(njs, "probe", side_effect=njs.SetupError("bad ABI")), self.assertRaises(njs.SetupError):
            njs.install_deb(njs.SYSTEM, njs.SELECTOR)
        self.assertFalse(any("-y" in call.args[0] for call in run.call_args_list))
        with patch.object(njs, "probe"):
            njs.install_deb(njs.SYSTEM, njs.SELECTOR)
        self.assertEqual(run.call_args.args[0][-1], "libnginx-mod-http-js=0.8.2-1")
        self.assertIn("--no-remove", run.call_args.args[0])

    @patch.object(njs, "run")
    def test_minimal_host_installs_only_missing_libraries_before_probe(self, run):
        def command(args, cwd=None):
            if "-s" in args:
                return "Inst libicu74 (74.2 Ubuntu)\nInst libxml2 (2.9 Ubuntu)\nInst libnginx-mod-http-js (0.8 Ubuntu)"
            if "download" in args:
                (Path(cwd) / "module.deb").touch()
            return ""
        run.side_effect = command
        with patch.object(njs, "probe", side_effect=njs.SetupError("bad ABI")), self.assertRaises(njs.SetupError):
            njs.install_deb(njs.SYSTEM, njs.SELECTOR)
        self.assertEqual(run.call_args.args[0][-2:], ["libicu74=74.2", "libxml2=2.9"])

    @patch.object(njs.os, "geteuid", return_value=1000)
    @patch.object(njs, "run")
    def test_unprivileged_does_not_install(self, run, uid):
        self.assertEqual(njs.ensure(), "requires-root")
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
