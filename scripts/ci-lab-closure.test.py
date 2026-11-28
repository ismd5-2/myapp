#!/usr/bin/env python3
import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
spec=importlib.util.spec_from_file_location("closure",Path(__file__).with_name("ci-lab-closure.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.bundle=self.root/"debs";self.bundle.mkdir(mode=0o700)
        self.work=self.root/"work";self.work.mkdir(mode=0o700)
        self.status=self.root/"status";self.status.write_text("Package: ldr-base\nStatus: install ok installed\nPriority: optional\nSection: misc\nInstalled-Size: 1\nMaintainer: LDR Test <test@example.invalid>\nArchitecture: all\nVersion: 1.0\nDescription: synthetic base\n\n")
        self.sha="a"*40;self.lock={"schema":1,"repositoryId":m.REPO,"sourceSha":self.sha,"baseImageSha256":"b"*64,"statusSha256":m.sha(self.status),"packages":[]}
    def package(self,name,depends=""):
        p=self.root/name;(p/"DEBIAN").mkdir(parents=True);(p/"DEBIAN").chmod(0o755)
        (p/"DEBIAN/control").write_text(f"Package: {name}\nVersion: 1.0\nArchitecture: all\nMaintainer: LDR Test <test@example.invalid>\nDescription: synthetic\n"+(f"Depends: {depends}\n" if depends else ""))
        deb=self.bundle/(name+".deb");subprocess.run(["dpkg-deb","--build",str(p),str(deb)],check=True,stdout=subprocess.DEVNULL)
        self.lock["packages"].append({"file":deb.name,"package":name,"version":"1.0","arch":"all","sha256":m.sha(deb),"bytes":deb.stat().st_size})
    def run_plan(self):return m.run(self.lock,self.sha,self.bundle,self.status,self.work)
    def test_real_apt_solver_pass(self):
        self.package("ldr-fixture","ldr-base (>= 1.0)")
        r=self.run_plan();self.assertEqual(r["status"],"solver-closure-pass-on-supplied-snapshot");self.assertFalse(r["snapshotProvenanceVerified"]);self.assertFalse(r["readinessAuthorized"])
        self.assertFalse(any(self.work.iterdir()))
    def test_missing_dependency_blocks(self):
        self.package("ldr-fixture","ldr-nonexistent")
        self.assertEqual(self.run_plan()["status"],"dependency-closure-blocked")
    def test_snapshot_tamper_and_extra_package(self):
        self.package("ldr-fixture");self.status.write_text("tampered")
        with self.assertRaisesRegex(ValueError,"closure_lock"):self.run_plan()
        self.lock["statusSha256"]=m.sha(self.status);(self.bundle/"extra.deb").write_bytes(b"not approved")
        with self.assertRaisesRegex(ValueError,"closure_set"):self.run_plan()
if __name__=="__main__":unittest.main(verbosity=2)
