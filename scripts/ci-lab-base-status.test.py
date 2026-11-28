#!/usr/bin/env python3
import base64
import hashlib
import importlib.util
from pathlib import Path
import unittest
spec=importlib.util.spec_from_file_location("status",Path(__file__).with_name("ci-lab-base-status.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
    def setUp(self):
        self.nonce="a"*32
        self.data=b"Package: test\nStatus: install ok installed\nVersion: 1\nArchitecture: amd64\n\n"
        self.raw=b"LDR_STATUS "+self.nonce.encode()+b" "+hashlib.sha256(self.data).hexdigest().encode()+b" "+base64.b64encode(self.data)+b"\nLDR_STATUS_END "+self.nonce.encode()+b"\n"
    def test_exact_status(self):self.assertEqual(m.parse(self.raw,self.nonce),self.data)
    def test_missing_and_duplicate(self):
        for raw in (self.raw.splitlines()[0],self.raw+self.raw):
            with self.assertRaises(ValueError):m.parse(raw,self.nonce)
    def test_wrong_nonce_and_hash(self):
        with self.assertRaises(ValueError):m.parse(self.raw,"b"*32)
        with self.assertRaises(ValueError):m.parse(self.raw.replace(hashlib.sha256(self.data).hexdigest().encode(),b"b"*64),self.nonce)
    def test_config_no_host_data_or_package_install(self):
        c=m.config(self.nonce)
        self.assertFalse(c["package_update"])
        self.assertFalse(c["package_upgrade"])
        s=c["bootcmd"][0][2]
        self.assertIn("/var/lib/dpkg/status",s)
        self.assertIn("/dev/ttyS1",s)
        self.assertNotIn("apt-get",s)
        self.assertNotIn("ssh",s)
if __name__=="__main__":unittest.main(verbosity=2)
