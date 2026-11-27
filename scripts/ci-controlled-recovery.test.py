import copy
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location("recovery",Path(__file__).with_name("ci-controlled-recovery.py"))
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
NOW=1800000000
S={"pr":7,"run":123,"sha":"a"*40,"base":"b"*40,"branch":"feature","labels":[],
   "attempt":2,"status":"in_progress","conclusion":None}
L={"schema":1,"repository_id":1414460988,"label":"quangit-admission-isolated","pr":"7",
   "run_id":"123","attempt":"2","sha":S["sha"],"base_sha":S["base"],"runner_id":25,
   "issued_at":NOW-300,"expires_at":NOW+600}
E={"role":"admission","snapshot":{**S,"attempt":1,"status":"completed","conclusion":"failure"},
   "lease":L,"phase":"fallback_required","queued_since":NOW-121,"observed_at":NOW-1}
J={"id":30,"run_id":123,"run_attempt":2,"name":"Exact-head feature admission (isolated)",
   "status":"queued","conclusion":None,"runner_id":None,"started_at":None,"steps":[]}
H={"id":31,"run_id":123,"run_attempt":2,"name":"Fast checks","status":"completed","conclusion":"success"}
R={"id":25,"name":"qit-admission-"+"a"*16,"status":"offline","busy":False,"labels":[{"name":L["label"]}]}

def plan(e=E,s=S,jobs=None,runners=None,lease=L,now=NOW):
    return m.classify(e,s,[J,H] if jobs is None else jobs,[R] if runners is None else runners,lease,now)

class Tests(unittest.TestCase):
    def test_confirmed_queued_infrastructure(self):
        p=plan()
        self.assertEqual(p["category"],"queued_infrastructure")
        self.assertEqual(p["action"],"operator_review")
        self.assertEqual(p["next_attempt"],3)
        self.assertEqual(p["expires_at"],NOW+120)
        self.assertEqual(plan(runners=[])["action"],"operator_review")

    def test_live_or_busy_runner_denied(self):
        for patch in [{"status":"online"},{"busy":True},{"name":"other-runner"}]:
            self.assertEqual(plan(runners=[{**R,**patch}])["action"],"none")

    def test_never_cancel_running_or_retry_test_failures(self):
        for patch in [{"status":"in_progress"},{"conclusion":"failure"},{"conclusion":"timed_out"},{"conclusion":"cancelled"},
                      {"started_at":"2027-01-15T08:00:00Z"},{"steps":[{"name":"test","conclusion":"failure"}]}]:
            self.assertEqual(plan(jobs=[{**J,**patch},H])["action"],"none")
        for patch in [{"status":"queued"},{"status":"in_progress"},{"conclusion":"failure"},{"conclusion":"cancelled"}]:
            self.assertEqual(plan(jobs=[J,{**H,**patch}])["action"],"none")

    def test_snapshot_attempt_and_lease_fences(self):
        for patch in [{"attempt":3},{"sha":"c"*40},{"base":"d"*40},{"labels":["ci-standard"]}]:
            self.assertEqual(plan(s={**S,**patch})["category"],"stale")
        self.assertEqual(plan(lease=None)["action"],"none")
        self.assertEqual(plan(lease={**L,"runner_id":27})["action"],"none")
        self.assertEqual(plan(s={**S,"status":"completed","conclusion":"success"})["category"],"no_action")

    def test_complete_inventory_and_fresh_watchdog(self):
        for jobs in [[],[J,J],[{**J,"run_attempt":1},H],[H],[{**J,"runner_id":24},H]]:
            self.assertEqual(plan(jobs=jobs)["action"],"none")
        for patch in [{"queued_since":NOW-119},{"observed_at":NOW-61},{"phase":"review"}]:
            self.assertEqual(plan(e={**E,**patch})["action"],"none")
        self.assertEqual(plan(runners=[R,R])["action"],"none")

    def test_startup_failure_requires_no_execution(self):
        s={**S,"status":"completed","conclusion":"startup_failure"}
        j={**J,"status":"completed","conclusion":"startup_failure"}
        self.assertEqual(plan(s=s,jobs=[j,H])["category"],"startup_infrastructure")
        self.assertEqual(plan(s={**s,"conclusion":"failure"},jobs=[j,H])["action"],"none")
        self.assertEqual(plan(s=s,jobs=[{**j,"steps":[{"name":"test"}]},H])["action"],"none")

    def test_ui_role_requires_own_identity(self):
        lease={**L,"label":"quangit-ui-isolated"}
        e={**E,"role":"ui","lease":lease}
        j={**J,"name":"UI isolated lab checks"}
        r={**R,"name":"qit-ui-"+"a"*16,"labels":[{"name":lease["label"]}]}
        self.assertEqual(plan(e=e,lease=lease,jobs=[j,H],runners=[r])["role"],"ui")
        self.assertEqual(plan(e=e,lease=L,jobs=[j,H],runners=[r])["action"],"none")

    def test_persistent_budget_and_replay(self):
        with tempfile.TemporaryDirectory() as t:
            file=Path(t)/"plans.sqlite"
            db=m.Ledger(file)
            p=plan()
            self.assertEqual(db.record(p),p)
            db.close()
            db=m.Ledger(file)
            self.assertTrue(db.record(plan(now=NOW+1))["duplicate"])
            self.assertEqual(db.record(plan())["expires_at"],NOW+120)
            self.assertEqual(db.record({**p,"issued_at":NOW+121})["category"],"budget_exhausted")
            self.assertEqual(db.record({**p,"attempt":3})["category"],"budget_exhausted")
            self.assertEqual(db.record({**p,"head":"f"*40})["action"],"operator_review")
            db.close()

    def test_observe_rechecks_snapshot_jobs_inventory_and_lease(self):
        class API:
            def api(self,route):
                if route.startswith("/actions/variables/"):return {"value":m.canonical(L)}
                return {"total_count":2,"jobs":[J,H]}
            def runners(self):return [R]
        with patch.object(m.q,"snapshot",side_effect=[S,S]):
            self.assertEqual(m.observe(API(),E,NOW)["action"],"operator_review")
        with patch.object(m.q,"snapshot",side_effect=[S,{**S,"attempt":3}]):
            self.assertEqual(m.observe(API(),E,NOW)["reason"],"evidence_changed_during_review")

    def test_mock_executor_observes_writes_without_resending_on_ambiguity(self):
        p = plan()
        approval = m.digest(p)
        ev = {"repository_id": p["repository_id"], "role": "admission", "snapshot": S,
              "observed_at": NOW, "complete": True, "jobs": [J, H], "runners": [R],
              "remote_lease": L, "planned_lease": L, "route": None}
        first = m.simulate_step(p, approval, None, ev, NOW)
        self.assertEqual(first["intent"], "clear_matching_lease")
        self.assertIsNone(m.simulate_step(p, approval, first, ev, NOW)["intent"])
        ev["remote_lease"] = None
        cancel = m.simulate_step(p, approval, first, ev, NOW)
        self.assertEqual(cancel["intent"], "cancel_run")
        self.assertIsNone(m.simulate_step(p, approval, cancel, ev, NOW)["intent"])
        ev["snapshot"] = {**S, "status": "completed", "conclusion": "cancelled"}
        ev["jobs"] = [{**J, "status": "completed", "conclusion": "cancelled"}, H]
        rerun = m.simulate_step(p, approval, cancel, ev, NOW)
        self.assertEqual(rerun["intent"], "rerun_all_jobs")
        self.assertIsNone(m.simulate_step(p, approval, rerun, ev, NOW)["intent"])
        ev["snapshot"] = {**S, "attempt": 3}
        self.assertEqual(m.simulate_step(p, approval, rerun, ev, NOW)["phase"], "rerun_pending")
        ev["route"] = "isolated"
        self.assertEqual(m.simulate_step(p, approval, rerun, ev, NOW)["phase"], "blocked")
        ev["route"] = "hosted"
        verified = m.simulate_step(p, approval, rerun, ev, NOW)
        self.assertEqual(verified["phase"], "verified")
        self.assertIsNone(m.simulate_step(p, approval, verified, ev, NOW)["intent"])

    def test_mock_executor_blocks_expiry_approval_drift_and_new_execution(self):
        p = plan()
        approval = m.digest(p)
        ev = {"repository_id": p["repository_id"], "role": "admission", "snapshot": S,
              "observed_at": NOW, "complete": True, "jobs": [J, H], "runners": [R],
              "remote_lease": None, "planned_lease": L, "route": None}
        for mutation in [{"snapshot": {**S, "attempt": 3}}, {"snapshot": {**S, "labels": ["ci-standard"]}},
                         {"complete": False}, {"observed_at": NOW - 1}, {"remote_lease": {**L, "runner_id": 33}},
                         {"jobs": [{**J, "status": "in_progress"}, H]}]:
            self.assertEqual(m.simulate_step(p, approval, None, {**ev, **mutation}, NOW)["phase"], "blocked")
        self.assertEqual(m.simulate_step(p, None, None, ev, NOW)["phase"], "blocked")
        self.assertEqual(m.simulate_step(p, approval, None, ev, p["expires_at"])["phase"], "blocked")
        cancel = m.simulate_step(p, approval, None, ev, NOW)
        ev["jobs"] = [{**J, "started_at": "2027-01-15T08:00:00Z"}, H]
        self.assertEqual(m.simulate_step(p, approval, cancel, ev, NOW)["phase"], "blocked")

    def test_mock_executor_startup_failure_with_expired_lease_skips_cancel(self):
        snap = {**S, "status": "completed", "conclusion": "startup_failure"}
        jobs = [{**J, "status": "completed", "conclusion": "startup_failure"}, H]
        expired = {**L, "expires_at": NOW}
        p = plan(e={**E, "lease": expired}, s=snap, jobs=jobs, lease=expired)
        ev = {"repository_id": p["repository_id"], "role": "admission", "snapshot": snap,
              "observed_at": NOW, "complete": True, "jobs": jobs, "runners": [R],
              "remote_lease": expired, "planned_lease": expired, "route": None}
        self.assertEqual(m.simulate_step(p, m.digest(p), None, ev, NOW)["intent"], "rerun_all_jobs")

if __name__=="__main__":
    unittest.main()
