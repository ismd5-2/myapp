#!/usr/bin/env python3
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("guest",Path(__file__).with_name("ci-lab-guest-probe.py"))
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class Tests(unittest.TestCase):
    def test_no_network_no_host_mount(self):
        args=m.qemu_args(Path("/tmp/ldr-private"))
        self.assertEqual(args[args.index("-nic")+1],"none")
        self.assertEqual(args[args.index("-monitor")+1],"none")
        self.assertIn("-nodefaults",args)
        self.assertIn("-no-user-config",args)
        self.assertIn("-sandbox",args)
        self.assertNotIn("-virtfs",args)
        self.assertNotIn("-fsdev",args)
        self.assertNotIn("-netdev",args)
        self.assertEqual(args.count("-drive"),3)
        self.assertEqual(sum("readonly=on" in a for a in args),2)
    def test_cloud_config_has_no_credentials(self):
        config=m.cloud_config("a"*32,"b"*40)
        self.assertFalse(config["ssh_pwauth"])
        self.assertTrue(config["disable_root"])
        self.assertTrue(config["users"][0]["lock_passwd"])
        self.assertFalse(config["users"][0]["sudo"])
        self.assertNotIn("ssh_authorized_keys",json.dumps(config))
        self.assertEqual(config["write_files"][0]["content"],"admission\n")
        script=config["write_files"][1]["content"]
        self.assertIn("LDR_OFFLINE_PASS "+"a"*32,script)
        self.assertIn("Runner.Listener\" --version",script)
        self.assertNotIn("config.sh",script)
    def test_invalid_probe_identity(self):
        with self.assertRaises(ValueError): m.cloud_config("bad","b"*40)
        with self.assertRaises(ValueError): m.cloud_config("a"*32,"bad")
    def test_bad_pin(self):
        with self.assertRaises(ValueError): m.signed_image("/tmp","latest","b"*64)
        with self.assertRaises(ValueError): m.signed_image("/tmp","20261017","bad")
    def test_wrong_signed_image_digest(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)
            (p/m.IMAGE).write_bytes(b"synthetic")
            (p/"SHA256SUMS.gpg").write_bytes(b"mock signature")
            (p/"SHA256SUMS").write_text("b"*64+" *"+m.IMAGE+"\n")
            with patch.object(m,"command",return_value=b""):
                with self.assertRaisesRegex(ValueError,"image_digest_mismatch"):
                    m.signed_image(p,"20261017","b"*64)
    def test_backing_file_rejected(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)
            (p/m.IMAGE).write_bytes(b"synthetic")
            (p/"SHA256SUMS.gpg").write_bytes(b"mock signature")
            digest=m.sha(p/m.IMAGE)
            (p/"SHA256SUMS").write_text(digest+" *"+m.IMAGE+"\n")
            with patch.object(m,"command",side_effect=[b"",json.dumps({"format":"qcow2","virtual-size":1,"backing-filename":"/other.img"}).encode()]):
                with self.assertRaisesRegex(ValueError,"image_format_invalid"):
                    m.signed_image(p,"20261017",digest)
    def test_cleanup_only_disposable_disks(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)
            for n in ("base.qcow2","disk.qcow2","seed.img","serial.log","tools.iso","unrelated.txt"):
                (p/n).write_text("test")
            with patch.object(m.os,"fchown"),patch.object(m.os,"chown"):
                m.cleanup_workspace(p)
            self.assertFalse((p/"base.qcow2").exists())
            self.assertFalse((p/"disk.qcow2").exists())
            self.assertTrue((p/"serial.log").exists())
            self.assertTrue((p/"unrelated.txt").exists())
    def test_cleanup_rejects_symlink_workspace(self):
        with tempfile.TemporaryDirectory() as t:
            root=Path(t)
            (root/"real").mkdir()
            (root/"real"/"disk.qcow2").write_text("keep")
            (root/"link").symlink_to(root/"real")
            with self.assertRaises(OSError): m.cleanup_workspace(root/"link")
            self.assertTrue((root/"real"/"disk.qcow2").exists())
    def test_ui_isolation_and_memory(self):
        args=m.qemu_args(Path("/tmp/ldr-private"),"ui")
        self.assertEqual(args[args.index("-m")+1],"3072")
        self.assertEqual(args[args.index("-nic")+1],"none")
        config=m.cloud_config("a"*32,"b"*40,"ui","154.0.8037.57")
        self.assertEqual(config["write_files"][0]["content"],"ui\n")
        script=config["write_files"][1]["content"]
        self.assertIn("--no-download",script)
        self.assertIn("LDR_BROWSER_SMOKE_PASS",script)
        self.assertIn("154.0.8037.57",script)
        self.assertIn("--dump-dom",script)
        self.assertNotIn("--no-sandbox",script)
        self.assertNotIn("--remote-debugging-port",script)
        self.assertNotIn("ROLE",script)
    def test_ui_requires_valid_browser_version(self):
        with self.assertRaises(ValueError): m.cloud_config("a"*32,"b"*40,"ui","bad; command")
        with self.assertRaises(ValueError): m.qemu_args(Path("/tmp/ldr-private"),"shared")
    def test_fixture_is_ui_only_and_requires_distinct_proof(self):
        with self.assertRaises(ValueError):m.cloud_config("a"*32,"b"*40,"admission",fixture=True)
        script=m.cloud_config("a"*32,"b"*40,"ui","154.0.8037.57",True)["write_files"][1]["content"]
        self.assertIn("LDR_NATIVE_FIXTURE_PASS",script)
        self.assertIn("ci-lab-native-fixture.py",script)
        self.assertNotIn("EXPECTED",script)
        self.assertNotIn("FIXTURE_CHECK",script)
    def test_full_ci_requires_docker_and_reserved_memory(self):
        args=m.qemu_args(Path("/tmp/ldr-private"),"full-ci")
        self.assertEqual(args[args.index("-m")+1],"6144")
        self.assertEqual(args[args.index("-smp")+1],"4")
        self.assertEqual(args[args.index("-nic")+1],"none")
        self.assertEqual(m.PROFILES["full-ci"][:3],(4,6144,50))
        with self.assertRaises(ValueError):m.cloud_config("a"*32,"b"*40,"full-ci","154.0.8037.57")
        with self.assertRaises(ValueError):m.cloud_config("a"*32,"b"*40,"ui","154.0.8037.57",docker=True)
        c=m.cloud_config("a"*32,"b"*40,"full-ci","154.0.8037.57",docker=True)
        self.assertIn("LDR_GUEST_DOCKER_SMOKE_PASS",c["write_files"][1]["content"])
        self.assertIn("--nonce "+"a"*32,c["write_files"][1]["content"])
        self.assertEqual(c["write_files"][2]["content"],"a"*32+"\n")
        self.assertEqual(c["write_files"][2]["permissions"],"0600")
if __name__=="__main__": unittest.main(verbosity=2)
