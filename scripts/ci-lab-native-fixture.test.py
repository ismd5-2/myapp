#!/usr/bin/env python3
import hashlib
import importlib.util
from pathlib import Path
import os
import socket
import tempfile
import unittest
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("fixtures",Path(__file__).with_name("ci-lab-native-fixture.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.bins=self.root/"bins";self.bins.mkdir(mode=0o700)
        self.work=self.root/"work";self.work.mkdir(mode=0o700)
        self.sha="a"*40;self.rows=[]
        for name in m.NAMES:
            p=self.bins/name;p.write_bytes(b"synthetic");p.chmod(0o700)
            self.rows.append({"name":name,"version":"1.0","sha256":hashlib.sha256(b"synthetic").hexdigest(),"source":"https://fastdl.mongodb.org/linux/input"})
        self.lock={"schema":1,"repositoryId":m.REPO,"sourceSha":self.sha,"binaries":self.rows}
    def test_plan_does_not_start_process(self):
        with patch.object(m.subprocess,"Popen") as popen:
            self.assertEqual(m.probe(self.lock,self.sha,self.bins,self.work)["status"],"fixture-plan-only")
            popen.assert_not_called()
        self.assertFalse(any(self.work.iterdir()))
    def test_corrupt_binary_and_wrong_source(self):
        (self.bins/"mongod").write_bytes(b"tamper")
        with self.assertRaisesRegex(ValueError,"binary_digest"):m.verified_binaries(self.bins,self.lock,self.sha)
        self.rows[0]["source"]="https://example.invalid/file"
        with self.assertRaisesRegex(ValueError,"pin_invalid"):m.validate(self.lock,self.sha)
    def test_duplicate_binary_and_wrong_repo(self):
        with self.assertRaises(ValueError):m.validate({**self.lock,"repositoryId":1},self.sha)
        with self.assertRaises(ValueError):m.validate({**self.lock,"binaries":[self.rows[0]]*4},self.sha)
    def test_guest_guard_precedes_mutation(self):
        with patch.object(m,"guest_guard",side_effect=ValueError("blocked")):
            with self.assertRaisesRegex(ValueError,"blocked"):m.probe(self.lock,self.sha,self.bins,self.work,True)
        self.assertFalse(any(self.work.iterdir()))
    def test_command_loopback_only_and_no_persistence(self):
        bins=m.verified_binaries(self.bins,self.lock,self.sha)
        mongo,redis=m.commands(bins,self.work,37017,36379)
        self.assertEqual(mongo[mongo.index("--bind_ip")+1],"127.0.0.1")
        self.assertEqual(redis[redis.index("--bind")+1],"127.0.0.1")
        self.assertEqual(redis[redis.index("--appendonly")+1],"no")
        with self.assertRaises(ValueError):m.commands(bins,self.work,37017,37017)
    def test_listener_owner_verification(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1",0));s.listen()
            port=s.getsockname()[1]
            self.assertTrue(m.owns_listener(os.getpid(),port))
            self.assertFalse(m.owns_listener(999999999,port))
if __name__=="__main__":unittest.main(verbosity=2)
