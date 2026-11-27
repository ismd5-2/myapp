#!/usr/bin/env python3
import datetime as dt
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("upstream",Path(__file__).with_name("ci-lab-upstream.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
    def test_release_freshness_and_index(self):
        now=dt.datetime(2026,11,27,tzinfo=dt.timezone.utc)
        text="Date: Thu, 26 Nov 2026 00:00:00 UTC\nSHA256:\n "+"a"*64+" 123 index.gz\nSHA512:\n"
        self.assertEqual(m.release_rows(text,"index.gz",now),("a"*64,123))
        with self.assertRaises(ValueError):m.release_rows(text,"index.gz",now+dt.timedelta(days=20))
        with self.assertRaises(ValueError):m.release_rows(text,"other",now)
    def test_exact_pins_and_path(self):
        pin={"package":"redis-tools","version":"8.0","sha256":"a"*64}
        row={"Package":"redis-tools","Version":"8.0","Architecture":"amd64","SHA256":"a"*64,"Size":"10","Filename":"pool/redis.deb"}
        self.assertEqual(m.select([row],[pin],"https://packages.redis.io/deb/")[0]["bytes"],10)
        for bad in ({**row,"SHA256":"b"*64},{**row,"Filename":"pool/../bad.deb"}):
            with self.assertRaises(ValueError):m.select([bad],[pin],"https://packages.redis.io/deb/")
        with self.assertRaises(ValueError):m.select([row,row],[pin],"https://packages.redis.io/deb/")
    def test_duplicate_index_field(self):
        with self.assertRaises(ValueError):m.parse_index("Package: foo\nPackage: bar\n")
    def test_plan_never_downloads(self):
        with tempfile.TemporaryDirectory() as t:
            root=Path(t);keys=root/"keys";out=root/"out";keys.mkdir(mode=0o700);out.mkdir(mode=0o700)
            sha="a"*40
            lock={"schema":1,"repositoryId":m.REPO,"sourceSha":sha,"repositories":[{"id":"redis","fingerprint":"A"*40,"pins":[{"package":"redis-tools","version":"8.0","sha256":"b"*64}]}]}
            with patch.object(m,"download") as d:
                self.assertEqual(m.run(lock,sha,keys,out)["status"],"upstream-plan-only")
                d.assert_not_called()
            self.assertFalse(any(out.iterdir()))
    def test_immutable_noble_base_only(self):
        now=dt.datetime(2026,11,27,tzinfo=dt.timezone.utc)
        text="Suite: noble\nCodename: noble\nDate: Thu, 25 Apr 2024 15:10:33 UTC\nSHA256:\n "+"a"*64+" 123 index.xz\nSHA512:\n"
        self.assertEqual(m.release_rows(text,"index.xz",now,True),("a"*64,123))
        with self.assertRaises(ValueError):m.release_rows(text,"index.xz",now)
        with self.assertRaises(ValueError):m.release_rows(text.replace("Suite: noble","Suite: noble-updates"),"index.xz",now,True)
if __name__=="__main__":unittest.main(verbosity=2)
