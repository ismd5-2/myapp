import copy
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location("reservation",Path(__file__).with_name("ci-admission-reservation.py"))
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
SHA="a"*40
BASE="b"*40
NAME=m.life.PREFIX+"a"*16
JOURNAL={"phase":"registered","name":NAME,"id":24}

class API:
    def __init__(self):
        self.pr={"state":"open","draft":False,"user":{"id":9},"labels":[],
                 "head":{"sha":SHA,"ref":"feature","repo":{"id":m.life.REPO_ID,"private":True}},
                 "base":{"sha":BASE,"ref":"main","repo":{"id":m.life.REPO_ID}}}
        self.run={"id":100,"path":".github/workflows/ci.yml","event":"pull_request",
                  "head_sha":SHA,"head_branch":"feature","status":"completed","run_attempt":2}
        self.rows={"total_count":1,"workflow_runs":[self.run]}
        self.runner={"id":24,"name":NAME,"status":"online","busy":False,"labels":[{"name":m.life.LABEL}]}
        self.inventory=[self.runner]
        self.fresh=None
        self.calls=0
    def identity(self): pass
    def api(self,path=""):
        if not path:return {"owner":{"id":9}}
        if path=="/pulls/7":
            self.calls+=1
            return self.fresh if self.calls>1 and self.fresh else self.pr
        if path=="/actions/runs/100":return self.run
        if path.startswith("/actions/runs?"):return self.rows
        raise AssertionError(path)
    def runners(self):return self.inventory

class Tests(unittest.TestCase):
    def test_exact_next_attempt(self):
        lease=m.plan(API(),7,100,JOURNAL,1000)
        self.assertEqual(lease["attempt"],"3")
        self.assertEqual(lease["runner_id"],24)
        self.assertEqual(lease["base_sha"],BASE)
        self.assertEqual(lease["expires_at"],1900)
    def test_runner_offline_busy_wrong_id_or_ambiguous(self):
        for patch in [{"status":"offline"},{"busy":True},{"id":25},{"name":"other"}]:
            a=API();a.runner.update(patch)
            with self.assertRaises(m.life.LifecycleError):m.plan(a,7,100,JOURNAL,1000)
        a=API();a.inventory.append({**a.runner,"id":25})
        with self.assertRaises(m.life.LifecycleError):m.plan(a,7,100,JOURNAL,1000)
    def test_latest_complete_exact_head(self):
        for patch in [{"status":"in_progress"},{"head_sha":"c"*40},{"path":".github/workflows/full-ci.yml"}]:
            a=API();a.run.update(patch)
            with self.assertRaises(m.life.LifecycleError):m.plan(a,7,100,JOURNAL,1000)
        a=API();a.rows={"total_count":2,"workflow_runs":[a.run,{**a.run,"id":101}]}
        with self.assertRaises(m.life.LifecycleError):m.plan(a,7,100,JOURNAL,1000)
        a=API();a.rows["total_count"]=2
        with self.assertRaises(m.life.LifecycleError):m.plan(a,7,100,JOURNAL,1000)
    def test_pr_change_and_no_journal(self):
        a=API();a.fresh=copy.deepcopy(a.pr);a.fresh["base"]["sha"]="d"*40
        with self.assertRaises(m.life.LifecycleError):m.plan(a,7,100,JOURNAL,1000)
        for j in [None,{**JOURNAL,"phase":"provisioning"},{**JOURNAL,"name":"quangpro-ci-01"}]:
            with self.assertRaises(m.life.LifecycleError):m.plan(API(),7,100,j,1000)
    def test_runner_consumed_during_reservation(self):
        a=API()
        with patch.object(a, "runners", side_effect=[a.inventory, []]):
            with self.assertRaisesRegex(m.life.LifecycleError, "runner inventory changed"):
                m.plan(a,7,100,JOURNAL,1000)
    def test_ineligible_pr(self):
        for change in [lambda p:p.update(draft=True),lambda p:p["user"].update(id=2),
                       lambda p:p["head"]["repo"].update(private=False),
                       lambda p:p["head"].update(ref="editor/"+"a"*24)]:
            a=API();change(a.pr)
            with self.assertRaises(m.life.LifecycleError):m.plan(a,7,100,JOURNAL,1000)
if __name__=="__main__":unittest.main()
