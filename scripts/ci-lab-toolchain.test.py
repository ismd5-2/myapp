#!/usr/bin/env python3
import io
import importlib.util
from pathlib import Path
import tarfile
import tempfile
import unittest
import os
import hashlib
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("toolchain",Path(__file__).with_name("ci-lab-toolchain.py"))
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class Tests(unittest.TestCase):
    def setUp(self):
        os.umask(0o077)
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.src=self.root/"archives"
        self.dst=self.root/"prefix"
        self.src.mkdir(mode=0o700)
        self.dst.mkdir(mode=0o700)
        self.sha="a"*40
        self.rows=[]
        for name,file in m.FILES.items():
            p=self.src/file
            self.tar(p,[("bin/tool",b"synthetic",None),("bin/alias",None,"tool")])
            v="1.2.3"
            urls={"runner":m.HOSTS["runner"]+f"v{v}/actions-runner-linux-x64-{v}.tar.gz",
                  "node":m.HOSTS["node"]+f"v{v}/node-v{v}-linux-x64.tar.xz",
                  "gh":m.HOSTS["gh"]+f"v{v}/gh_{v}_linux_amd64.tar.gz"}
            self.rows.append({"id":name,"version":v,"sha256":m.hash_file(p),"source":urls[name]})
        self.lock={"schema":1,"repositoryId":m.REPO,"sourceSha":self.sha,"inputs":self.rows}
    def tar(self,p,items):
        with tarfile.open(p,"w:gz") as t:
            for name,data,link in items:
                x=tarfile.TarInfo(name)
                if link is not None:
                    x.type=tarfile.SYMTYPE
                    x.linkname=link
                    t.addfile(x)
                else:
                    x.size=len(data)
                    x.mode=0o755
                    t.addfile(x,io.BytesIO(data))
    def run_install(self,apply=True):
        with patch.object(m.shutil,"disk_usage",return_value=type("Disk",(),{"free":10*1024**3})()):
            return m.materialize(self.lock,self.sha,self.src,self.dst,apply)
    def test_dry_run(self):
        self.assertEqual(self.run_install(False)["status"],"plan-only")
        self.assertEqual(list(self.dst.iterdir()),[])
    def test_install_and_idempotent(self):
        first=self.run_install()
        self.assertEqual(first["status"],"materialized-unregistered")
        self.assertEqual(self.run_install()["status"],"already-verified")
        p=self.dst/first["destination"]/"node/bin/alias"
        self.assertEqual(p.read_bytes(),b"synthetic")
        self.assertFalse(first["readinessAuthorized"])
    def test_tamper_rejected(self):
        first=self.run_install()
        p=self.dst/first["destination"]/"node/bin/tool"
        p.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError,"existing_tree_mismatch"):
            self.run_install()
        self.assertEqual(p.read_bytes(),b"changed")
    def test_bad_digest(self):
        self.rows[0]["sha256"]="b"*64
        with self.assertRaisesRegex(ValueError,"digest_mismatch"):
            self.run_install()
        self.assertEqual(list(self.dst.iterdir()),[])
    def test_traversal(self):
        p=self.root/"bad.tar.gz"
        self.tar(p,[("../escape",b"bad",None)])
        with self.assertRaises(ValueError): m.extract(p,self.dst)
        self.assertFalse((self.root/"escape").exists())
    def test_link_escape(self):
        p=self.root/"bad.tar.gz"
        self.tar(p,[("bin/escape",None,"../../outside")])
        with self.assertRaises(ValueError): m.extract(p,self.dst)
    def test_link_parent(self):
        p=self.root/"bad.tar.gz"
        self.tar(p,[("bin",None,"file"),("bin/tool",b"bad",None),("file",b"x",None)])
        with self.assertRaises(ValueError): m.extract(p,self.dst)
    def test_wrong_origin(self):
        self.rows[0]["source"]="https://example.invalid/file"
        with self.assertRaisesRegex(ValueError,"origin_invalid"): self.run_install()
    def test_lock_blocks_parallel(self):
        (self.dst/".materialize-lock").touch()
        with self.assertRaises(FileExistsError): self.run_install()
        self.assertTrue((self.dst/".materialize-lock").exists())
if __name__=="__main__": unittest.main(verbosity=2)
