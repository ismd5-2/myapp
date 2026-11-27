#!/usr/bin/env python3
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
import zipfile
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("ui",Path(__file__).with_name("ci-lab-ui-inputs.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
    def test_manifest_validation(self):
        r={"file":"foo_1_amd64.deb","package":"foo","version":"1","arch":"amd64","sha256":"a"*64,"bytes":1}
        v={"schema":1,"repositoryId":m.REPO,"browserVersion":"1.2.3.4","browserSha256":"b"*64,"packages":[r]}
        self.assertEqual(m.rows(v),[r])
        with self.assertRaises(ValueError): m.rows({**v,"packages":[r,r]})
        with self.assertRaises(ValueError): m.rows({**v,"packages":[{**r,"file":"../foo.deb"}]})
    def makezip(self,p,name,mode=0o100755):
        with zipfile.ZipFile(p,"w") as z:
            info=zipfile.ZipInfo(name);info.create_system=3;info.external_attr=mode<<16
            z.writestr(info,b"fake executable")
        return m.digest(p,m.MAX_ARCHIVE)
    def test_safe_extract(self):
        with tempfile.TemporaryDirectory() as t:
            root=Path(t);z=root/"chrome.zip";d=root/"out";d.mkdir()
            digest=self.makezip(z,"chrome-headless-shell-linux64/chrome-headless-shell")
            self.assertTrue(m.extract_browser(z,d,digest).is_file())
            with self.assertRaises(ValueError): m.extract_browser(z,d,digest)
    def test_traversal_and_symlink(self):
        for name,mode in (("chrome-headless-shell-linux64/../bad",0o100644),
                          ("chrome-headless-shell-linux64/link",0o120777)):
            with tempfile.TemporaryDirectory() as t:
                root=Path(t);z=root/"chrome.zip";d=root/"out";d.mkdir()
                h=self.makezip(z,name,mode)
                with self.assertRaises(ValueError): m.extract_browser(z,d,h)
                self.assertFalse(any(d.iterdir()))
    def test_digest_mismatch(self):
        with tempfile.TemporaryDirectory() as t:
            root=Path(t);z=root/"chrome.zip";d=root/"out";d.mkdir()
            self.makezip(z,"chrome-headless-shell-linux64/chrome-headless-shell")
            with self.assertRaises(ValueError): m.extract_browser(z,d,"a"*64)
if __name__=="__main__": unittest.main(verbosity=2)
