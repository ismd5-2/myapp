"""Offline state-machine tests; never call the actual host, GitHub or QEMU."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("lifecycle", Path(__file__).with_name("ci-admission-lifecycle.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
NAME = m.PREFIX + "a" * 16
ROW = {"id": 42, "name": NAME, "busy": False, "status": "online", "labels": [{"name": m.LABEL}]}


class VM:
    def __init__(self, failure=None):
        self.calls = []
        self.failure = failure
    def preflight(self): self.calls.append("preflight")
    def boot(self, name):
        self.calls.append("boot")
        if self.failure == "boot": raise m.LifecycleError("boot")
    def install(self):
        self.calls.append("install")
        if self.failure == "install": raise m.LifecycleError("install")
    def register(self, name, token):
        self.calls.append("register")
        if self.failure == "register": raise m.LifecycleError("register")
    def local_finished(self): return self.failure != "local"
    def cleanup(self):
        self.calls.append("cleanup")
        if self.failure == "cleanup": raise m.LifecycleError("cleanup")


class API:
    def __init__(self, rows, fail_remove=False):
        self.rows = iter(rows)
        self.calls = []
        self.fail_remove = fail_remove
    def identity(self): self.calls.append("identity")
    def find(self, name):
        self.calls.append("find")
        return next(self.rows, None)
    def registration_token(self):
        self.calls.append("token")
        return "test-only-registration"
    def remove_owned(self, name, expected):
        self.calls.append(("remove", name, expected))
        if self.fail_remove: raise m.LifecycleError("busy")


class LifecycleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.state = m.State(Path(self.tmp.name))
        self.patch = patch.object(m.secrets, "token_hex", return_value="a"*16)
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def test_probe_no_registration(self):
        v = VM()
        self.assertEqual(m.execute(v, self.state), "probe_pass")
        self.assertEqual(v.calls, ["preflight","boot","install","cleanup"])
        self.assertIsNone(self.state.load())

    def test_one_job_and_cleanup(self):
        v, a = VM(), API([None, ROW, None])
        self.assertEqual(m.execute(v, self.state, a, wait=1, tick=0), "one_job_consumed")
        self.assertIn(("remove", NAME,42), a.calls)
        self.assertEqual(v.calls[-1], "cleanup")
        self.assertIsNone(self.state.load())

    def test_failure_before_registration(self):
        for stage in ["boot","install"]:
            v, a = VM(stage), API([])
            with self.assertRaises(m.LifecycleError):
                m.execute(v,self.state,a)
            self.assertEqual(v.calls[-1],"cleanup")
            self.assertNotIn("token",a.calls)
            self.assertIsNone(self.state.load())

    def test_registration_uncertain_remove_only_own_name(self):
        v, a = VM("register"), API([None])
        with self.assertRaises(m.LifecycleError):
            m.execute(v,self.state,a)
        self.assertIn(("remove",NAME,None),a.calls)
        self.assertIsNone(self.state.load())

    def test_collision_never_delete_existing_runner(self):
        v,a=VM(),API([ROW])
        with self.assertRaises(m.LifecycleError):
            m.execute(v,self.state,a)
        self.assertNotIn("token",a.calls)
        self.assertFalse(any(isinstance(x,tuple) for x in a.calls))

    def test_local_cleanup_failure_retains_journal(self):
        v,a=VM("cleanup"),API([None,ROW,None])
        with self.assertRaises(m.LifecycleError):
            m.execute(v,self.state,a,wait=1,tick=0)
        self.assertEqual(self.state.load()["id"],42)
        self.assertFalse(any(isinstance(x,tuple) for x in a.calls))

    def test_remote_cleanup_failure_retains_journal(self):
        v,a=VM(),API([None,ROW,None],fail_remove=True)
        with self.assertRaises(m.LifecycleError):
            m.execute(v,self.state,a,wait=1,tick=0)
        self.assertEqual(self.state.load()["phase"],"registered")
        b=API([])
        m.recover(VM(),self.state,b)
        self.assertIn(("remove",NAME,42),b.calls)
        self.assertIsNone(self.state.load())

    def test_no_remote_recovery_without_credential(self):
        self.state.save({"name":NAME,"phase":"registration_pending","id":None})
        with self.assertRaises(m.LifecycleError):
            m.recover(VM(),self.state)
        self.assertIsNotNone(self.state.load())

    def test_timeout(self):
        v,a=VM(),API([None,ROW])
        with self.assertRaises(m.LifecycleError):
            m.execute(v,self.state,a,wait=0,tick=0)
        self.assertIn(("remove",NAME,None),a.calls)
        self.assertIsNone(self.state.load())

    def test_remove_identity_and_busy_guards(self):
        g=m.GitHub("fake")
        for row,expected in [(ROW,41),({**ROW,"busy":True},42),({**ROW,"labels":[]},42)]:
            with patch.object(g,"find",return_value=row),patch.object(g,"api") as call:
                with self.assertRaises(m.LifecycleError): g.remove_owned(NAME,expected)
                call.assert_not_called()
        with patch.object(g,"find",return_value=ROW),patch.object(g,"api") as call:
            self.assertTrue(g.remove_owned(NAME,42))
            call.assert_called_once_with("/actions/runners/42","DELETE",missing_ok=True)

    def test_queue_key_persisted_and_invalid_key_rejected(self):
        class InspectVM(VM):
            def boot(inner, name):
                self.assertEqual(self.state.load()["queue_key"],"123:2")
                super().boot(name)
        self.assertEqual(m.execute(InspectVM(),self.state,queue_key="123:2"),"probe_pass")
        with self.assertRaises(m.LifecycleError):
            m.execute(VM(),self.state,queue_key="bad")

    def test_wrong_repository(self):
        g=m.GitHub("fake")
        for row in [{"id":1,"private":True,"full_name":m.REPO},
                    {"id":m.REPO_ID,"private":False,"full_name":m.REPO}]:
            with patch.object(g,"api",return_value=row):
                with self.assertRaises(m.LifecycleError):g.identity()

    def test_inventory_inconsistent(self):
        g=m.GitHub("fake")
        with patch.object(g,"api",return_value={"total_count":1,"runners":[ROW,ROW]}):
            with self.assertRaises(m.LifecycleError):g.runners()

if __name__=="__main__":
    unittest.main()
