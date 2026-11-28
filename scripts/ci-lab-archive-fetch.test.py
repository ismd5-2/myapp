#!/usr/bin/env python3
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("fetch",Path(__file__).with_name("ci-lab-archive-fetch.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
    def setUp(self):
        self.sha="a"*40
        self.lock={"schema":1,"repositoryId":m.REPO,"sourceSha":self.sha,"inputs":[
            {"id":"runner","version":"1.2.3","sha256":"b"*64,"source":"https://github.com/actions/runner/releases/download/v1.2.3/actions-runner-linux-x64-1.2.3.tar.gz"},
            {"id":"gh","version":"1.2.3","sha256":"b"*64,"source":"https://github.com/cli/cli/releases/download/v1.2.3/gh_1.2.3_linux_amd64.tar.gz"},
            {"id":"node","version":"1.2.3","sha256":"b"*64,"source":"https://nodejs.org/dist/v1.2.3/node-v1.2.3-linux-x64.tar.xz"}]}
    def test_origin(self):
        for url in ("http://github.com/a","https://github.com.evil.invalid/a","https://user@github.com/a","https://github.com:8443/a"):
            with self.assertRaises(ValueError):m.safe_url(url)
        self.assertEqual(m.safe_url("https://release-assets.githubusercontent.com/a?token=example"),"https://release-assets.githubusercontent.com/a?token=example")
    def test_plan_no_network(self):
        with tempfile.TemporaryDirectory() as t,patch.object(m,"download") as d:
            self.assertEqual(m.run(self.lock,self.sha,t)["files"],3);d.assert_not_called()
    def test_invalid_browser_and_extra_input(self):
        self.lock["inputs"].append({"id":"browser","version":"1.2.3.4","sha256":"b"*64,"source":"https://example.invalid/browser.zip"})
        with self.assertRaises(ValueError):m.rows(self.lock,self.sha)
    def test_failure_never_publishes(self):
        with tempfile.TemporaryDirectory() as t,patch.object(m,"download",side_effect=ValueError("ldr_archive_digest")):
            with self.assertRaises(ValueError):m.run(self.lock,self.sha,t,True)
            self.assertFalse((Path(t)/"verified").exists())
if __name__=="__main__":unittest.main(verbosity=2)
