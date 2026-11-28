#!/usr/bin/env python3
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("guest",Path(__file__).with_name("ci-lab-guest-probe.py"))
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
RELEASE_ROW = "a"*64 + " *" + m.IMAGE.removesuffix(".img") + ".release.20260926.20261017.image_changelog.json\n"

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
            (p/"SHA256SUMS").write_text("b"*64+" *"+m.IMAGE+"\n"+RELEASE_ROW)
            with patch.object(m,"command",return_value=b""):
                with self.assertRaisesRegex(ValueError,"image_digest_mismatch"):
                    m.signed_image(p,"20261017","b"*64)
    def test_backing_file_rejected(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)
            (p/m.IMAGE).write_bytes(b"synthetic")
            (p/"SHA256SUMS.gpg").write_bytes(b"mock signature")
            digest=m.sha(p/m.IMAGE)
            (p/"SHA256SUMS").write_text(digest+" *"+m.IMAGE+"\n"+RELEASE_ROW)
            with patch.object(m,"command",side_effect=[b"",json.dumps({"format":"qcow2","virtual-size":1,"backing-filename":"/other.img"}).encode()]):
                with self.assertRaisesRegex(ValueError,"image_format_invalid"):
                    m.signed_image(p,"20261017",digest)
    def test_release_date_must_match_signed_changelog_for_exact_image(self):
        with tempfile.TemporaryDirectory() as t:
            p = Path(t)
            (p/m.IMAGE).write_bytes(b"synthetic")
            (p/"SHA256SUMS.gpg").write_bytes(b"mock signature")
            digest = m.sha(p/m.IMAGE)
            image_row = digest + " *" + m.IMAGE + "\n"
            sums = p/"SHA256SUMS"
            qemu_info = json.dumps({"format": "qcow2", "virtual-size": 1}).encode()
            sums.write_text(image_row + RELEASE_ROW + RELEASE_ROW.replace(".release.", ".daily."))
            with patch.object(m, "command", side_effect=[b"", qemu_info]):
                self.assertEqual(m.signed_image(p, "20261017", digest), p/m.IMAGE)
            for signed_rows, requested_release in (
                (RELEASE_ROW, "20261127"),
                (RELEASE_ROW.replace(".release.", ".daily."), "20261017"),
                (RELEASE_ROW.replace("-amd64.", "-arm64."), "20261017"),
                (RELEASE_ROW + RELEASE_ROW.replace("20261017", "20261018"), "20261017"),
                (RELEASE_ROW * 2, "20261017"),
            ):
                with self.subTest(requested_release=requested_release, signed_rows=signed_rows):
                    sums.write_text(image_row + signed_rows)
                    with patch.object(m, "command", return_value=b"") as command:
                        with self.assertRaisesRegex(ValueError, "image_release_mismatch"):
                            m.signed_image(p, requested_release, digest)
                        self.assertEqual(command.call_count, 1, "inconsistent release must fail before qemu-img")
    def test_cleanup_only_disposable_disks(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)
            for n in ("base.qcow2","disk.qcow2","seed.img","serial.log","tools.iso","unrelated.txt"):
                (p/n).write_text("test")
            with patch.object(m.host,"ROOT_UID",os.geteuid()),patch.object(m.os,"fchown"):
                m.host.cleanup_workspace(p,m.MEDIA,m.SERIAL)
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
            with self.assertRaises(OSError): m.host.cleanup_workspace(root/"link",m.MEDIA,m.SERIAL)
            self.assertTrue((root/"real"/"disk.qcow2").exists())

    def test_shared_lock_busy_journal_and_transition(self):
        idle = SimpleNamespace(stdout="LoadState=not-found\nActiveState=inactive\nMainPID=0\nControlPID=0\n")
        with tempfile.TemporaryDirectory() as t:
            life, vm = Path(t)/"life", Path(t)/"vm"
            life.mkdir(mode=0o700)
            vm.mkdir(mode=0o700)
            (life/"lock").touch(mode=0o600)
            with patch.object(m.host,"ROOT_UID",os.geteuid()),patch.object(m.subprocess,"run",return_value=idle) as is_idle:
                with m.host.lifecycle_slot(life,vm) as verify:
                    with self.assertRaises(BlockingIOError):
                        with m.host.lifecycle_slot(life,vm):
                            self.fail("competing process acquired the lock")
                    (life/"state.json").touch()
                    with self.assertRaisesRegex(ValueError,"lifecycle_busy"):verify()
                    (life/"state.json").unlink()
                    is_idle.return_value=SimpleNamespace(stdout=idle.stdout.replace("inactive","activating"))
                    with self.assertRaisesRegex(ValueError,"unit_busy"):verify()
                os.link(life/"lock",Path(t)/"alias")
                with self.assertRaisesRegex(ValueError,"lock_invalid"):
                    with m.host.lifecycle_slot(life,vm):self.fail("accepted a hard link")

    def test_evidence_rejects_foreign_symlink_hardlink_and_oversize(self):
        with tempfile.TemporaryDirectory() as t:
            p=Path(t)
            (p/"serial.log").write_bytes(b"1234")
            with patch.object(m.host,"ROOT_UID",os.geteuid()+1):
                with self.assertRaisesRegex(ValueError,"unsafe_file"):m.host.read_evidence(p,"serial.log")
            with patch.object(m.host,"ROOT_UID",os.geteuid()):
                with self.assertRaisesRegex(ValueError,"evidence_size"):m.host.read_evidence(p,"serial.log",3)
                os.link(p/"serial.log",p/"duplicate")
                with self.assertRaisesRegex(ValueError,"unsafe_file"):m.host.read_evidence(p,"serial.log")
                (p/"symlink").symlink_to(p/"serial.log")
                with self.assertRaises(OSError):m.host.read_evidence(p,"symlink")

    def test_launch_recheck_denies_capacity_loss_and_uid_collision(self):
        for cause in ("capacity", "uid"):
            with tempfile.TemporaryDirectory() as t:
                p=Path(t)
                for name in (*m.MEDIA,"disk.qcow2"):(p/name).write_text("test")
                error=ValueError("capacity") if cause=="capacity" else None
                launch=unittest.mock.Mock(side_effect=error)
                with patch.object(m.host,"ROOT_UID",os.geteuid()),patch.object(m.os,"fchown"), \
                     patch.object(m.host,"qemu_uid_in_use",side_effect=[True,False] if cause=="uid" else [False]), \
                     patch.object(m.subprocess,"Popen") as start:
                    with self.assertRaisesRegex(ValueError,cause):m.host.run_guest(p,64931,108,[],15,m.MEDIA,m.SERIAL,launch)
                    start.assert_not_called()
                self.assertEqual(p.stat().st_mode & 0o777,0o700)
                self.assertFalse((p/"disk.qcow2").exists())

    def test_interrupted_or_timed_out_qemu_is_reaped_before_cleanup(self):
        for failure in (InterruptedError(),subprocess.TimeoutExpired("qemu",1)):
            with tempfile.TemporaryDirectory() as t:
                p=Path(t)
                for name in (*m.MEDIA,"disk.qcow2"):(p/name).write_text("test")
                proc=unittest.mock.Mock(pid=4242)
                proc.wait.side_effect=[failure,-9]
                proc.poll.return_value=None
                with patch.object(m.host,"ROOT_UID",os.geteuid()),patch.object(m.os,"fchown"), \
                     patch.object(m.host,"qemu_uid_in_use",return_value=False),patch.object(m.subprocess,"Popen",return_value=proc), \
                     patch.object(m.os,"killpg") as kill:
                    with self.assertRaises(type(failure)):m.host.run_guest(p,64931,108,[],1,m.MEDIA,m.SERIAL,lambda:None)
                    kill.assert_called_once_with(4242,m.signal.SIGKILL)
                    self.assertEqual(proc.wait.call_count,2)
                self.assertFalse((p/"disk.qcow2").exists())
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
