#!/usr/bin/env python3
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("docker",Path(__file__).with_name("ci-lab-guest-docker.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.bundle=self.root/"bundle";self.bundle.mkdir(mode=0o700)
        self.work=self.root/"work";self.work.mkdir(mode=0o700)
        self.sha="a"*40;self.rows=[]
        for name in sorted(m.REQUIRED):
            p=self.bundle/(name+".deb");p.write_bytes(b"test")
            self.rows.append({"file":p.name,"package":name,"version":"1.0","arch":"amd64","sha256":hashlib.sha256(b"test").hexdigest(),"bytes":4,"source":"https://download.docker.com/linux/ubuntu/pool/"+p.name,"depends":""})
        self.lock={"schema":1,"repositoryId":m.REPO,"sourceSha":self.sha,"packages":self.rows}
    def fake_metadata(self,args,timeout=30):
        row=next(r for r in self.rows if r["file"]==Path(args[2]).name)
        return row[{"Package":"package","Version":"version","Architecture":"arch"}[args[3]]]
    def test_plan_verifies_without_start(self):
        with patch.object(m,"command",side_effect=self.fake_metadata),patch.object(m,"smoke") as start:
            self.assertEqual(m.run(self.lock,self.sha,self.bundle,self.work)["status"],"verified-docker-inputs-plan-only")
            start.assert_not_called()
        self.assertFalse(any(self.work.iterdir()))
    def test_bad_digest_and_untrusted_origin(self):
        self.rows[0]["sha256"]="b"*64
        with self.assertRaisesRegex(ValueError,"package_digest"):m.validate(self.bundle,self.lock,self.sha)
        self.rows[0]["source"]="https://example.invalid/pkg.deb"
        with self.assertRaisesRegex(ValueError,"source_invalid"):m.validate(self.bundle,self.lock,self.sha)
    def test_extra_package(self):
        (self.bundle/"unapproved.deb").write_bytes(b"test")
        with patch.object(m,"command",side_effect=self.fake_metadata):
            with self.assertRaisesRegex(ValueError,"extra_package"):m.validate(self.bundle,self.lock,self.sha)
    def test_guest_guard_precedes_install(self):
        with patch.object(m,"guest_guard",side_effect=ValueError("blocked")),patch.object(m,"command") as cmd:
            with self.assertRaisesRegex(ValueError,"blocked"):m.smoke([],self.work,"a"*32)
            cmd.assert_not_called()
    def test_local_daemon_and_offline_install_args(self):
        a=m.daemon_args(self.work)
        self.assertEqual(a[a.index("--host")+1],"unix://"+str(self.work/"docker.sock"))
        self.assertIn("--iptables=false",a);self.assertEqual(a[a.index("--bridge")+1],"none")
        self.assertNotIn("tcp://",str(a))
        self.assertIn("--no-download",m.install_args(["/tmp/a.deb"]))
        self.assertIn("-s",m.install_args(["/tmp/a.deb"],True))
if __name__=="__main__":unittest.main(verbosity=2)
