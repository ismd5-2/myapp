import copy
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("queue", Path(__file__).with_name("ci-admission-queue.py"))
q = importlib.util.module_from_spec(spec)
spec.loader.exec_module(q)
NOW=1800000000
S={"pr":7,"run":123,"sha":"a"*40,"base":"b"*40,"branch":"feature","labels":[],
   "attempt":1,"status":"completed","conclusion":"failure"}
L={"schema":1,"repository_id":q.life.REPO_ID,"label":q.life.LABEL,"pr":"7","run_id":"123",
   "attempt":"2","sha":S["sha"],"base_sha":S["base"],"runner_id":25,"issued_at":NOW,"expires_at":NOW+600}
J={"id":25,"name":q.life.PREFIX+"a"*16,"phase":"registered","queue_key":"123:2"}
R={"id":25,"name":J["name"],"status":"online","busy":False,"labels":[{"name":q.life.LABEL}]}

def entry(lease=None):
    rows=[]
    q.enqueue(rows,copy.deepcopy(S),NOW)
    rows[0]["lease"]=lease
    return rows[0]

def active_snap(**patches):
    return {**S,"attempt":2,"status":"in_progress","conclusion":None,**patches}

def check(e,s=S,j=None,active=False,rows=None,job=None,now=NOW,dr=True):
    return q.decide(e,s,j,active,rows or [],job,now,dr)[0]

class Tests(unittest.TestCase):
    def test_fifo_dedup_limit(self):
        rows=[]
        self.assertEqual(q.enqueue(rows,S,NOW),"123:2")
        self.assertEqual(q.enqueue(rows,S,NOW+1),"123:2")
        self.assertEqual(len(rows),1)
        for n in range(q.MAX_QUEUE-1): q.enqueue(rows,{**S,"run":200+n},NOW+n)
        self.assertEqual(rows[0]["key"],"123:2")
        with self.assertRaises(q.life.LifecycleError):q.enqueue(rows,{**S,"run":999},NOW)
    def test_only_unsuccessful_terminal(self):
        for s in [{**S,"status":"queued"},{**S,"conclusion":"success"},{**S,"conclusion":None}]:
            with self.assertRaises(q.life.LifecycleError):q.enqueue([],s,NOW)
    def test_readiness_and_single_slot(self):
        e=entry()
        self.assertEqual(check(e,dr=False),"blocked")
        self.assertEqual(check(e),"provision")
        self.assertEqual(check(e,j=J,active=True,rows=[R]),"wait_runner")
        self.assertEqual(check(e,j=J),"wait_runner")
        self.assertEqual(check(e,now=e["deadline"]),"expired")
    def test_stale_policy_and_attempt(self):
        for s in [{**S,"sha":"c"*40},{**S,"base":"c"*40},{**S,"labels":["ci-standard"]},{**S,"attempt":3}]:
            self.assertEqual(check(entry(),s=s),"stale")
        self.assertEqual(check(entry(),s={**S,"conclusion":"success"}),"blocked")
    def test_lease_fenced_by_owner_and_expiry(self):
        e=entry(L)
        self.assertEqual(check(e,j=J,active=True,rows=[R]),"reserved")
        self.assertEqual(check(e,j={**J,"queue_key":"124:2"},active=True,rows=[R]),"expired")
        self.assertEqual(check(e,j=J,active=True,rows=[R],now=L["expires_at"]),"expired")
        self.assertEqual(check(e,j=J,active=True,rows=[{**R,"status":"offline"}]),"expired")
        self.assertEqual(check(e,j=J,active=True,rows=[R],dr=False),"expired")
    def test_pending_fallback_and_grace(self):
        e=entry(L);s=active_snap();job={"status":"queued"}
        self.assertEqual(check(e,s,J,True,[R],job),"waiting_job")
        q.apply_decision(e,"waiting_job","pending",NOW)
        q.apply_decision(e,"review","api unavailable",NOW+100)
        self.assertEqual(check(e,s,J,True,[R],job,NOW+120),"fallback_required")
        self.assertEqual(check(e,s,J,True,[{**R,"status":"offline"}],job),"fallback_required")
        self.assertEqual(check(e,s,J,True,[R],job,L["expires_at"]),"fallback_required")
        self.assertEqual(check(e,s,J,True,[R],job,dr=False),"fallback_required")
    def test_missing_job_never_cancel(self):
        e=entry(L)
        self.assertEqual(check(e,active_snap(),None,False,[],None,NOW+900),"wait_ci")
        self.assertEqual(check(entry(),active_snap()),"wait_ci")
    def test_running_lease_expiry_does_not_cancel(self):
        e=entry(L);s=active_snap()
        job={"status":"in_progress","runner_id":25,"started_at":"2027-01-15T08:00:00Z"}
        # Timestamp is NOW, and the expired lease cannot cancel a running job.
        self.assertEqual(check(e,s,J,True,[R],job,NOW+601),"running")
        self.assertEqual(check(e,s,J,True,[R],{**job,"runner_id":24}),"review")
        self.assertEqual(check(e,s,J,True,[R],job,NOW+q.JOB_LIMIT),"review")
        self.assertEqual(check(e,s,None,False,[],job),"review")
        self.assertEqual(check(e,s,J,True,[R],{**job,"started_at":None}),"review")
    def test_completed_job_not_workflow_pass(self):
        e=entry(L)
        self.assertEqual(check(e,active_snap(),job={"status":"completed"}),"wait_ci")
        for conclusion in ("success","failure","cancelled"):
            self.assertEqual(check(e,active_snap(status="completed",conclusion=conclusion)),"finished")
    def test_attempt_catalog(self):
        class API:
            def api(self,path):return self.data
        a=API()
        job={"id":9,"run_id":123,"run_attempt":2,"name":q.JOB_NAME}
        a.data={"total_count":1,"jobs":[job]}
        self.assertEqual(q.read_jobs(a,active_snap()),job)
        for data in [{"total_count":2,"jobs":[job]},{"total_count":2,"jobs":[job,job]},
                     {"total_count":1,"jobs":[{**job,"run_attempt":1}]},
                     {"total_count":True,"jobs":[job]},
                     {"total_count":1,"jobs":[{**job,"id":True}]},
                     {"total_count":1,"jobs":[{**job,"run_attempt":2.0}]},
                     {"total_count":2,"jobs":[job,{**job,"id":10}]}]:
            a.data=data
            with self.assertRaises(q.life.LifecycleError):q.read_jobs(a,active_snap())
    def test_atomic_persistence_and_restart(self):
        with tempfile.TemporaryDirectory() as t,patch.object(q,"ROOT",Path(t)):
            rows=[entry(L)]
            q.store(rows)
            self.assertEqual(q.load(),rows)
            self.assertFalse((Path(t)/"queue.tmp").exists())
            self.assertEqual((Path(t)/"queue.json").stat().st_mode & 0o777,0o600)
    def test_api_error_never_synthesizes_offline(self):
        e=entry(L)
        with patch.object(q,"worker_active",return_value=False), patch.object(q,"snapshot",side_effect=RuntimeError("unavailable")):
            r=q.inspect(None,[e],None,NOW)
        self.assertEqual(r["phase"],"review")
        self.assertEqual(r["lease"],L)
    def test_verified_stale_request(self):
        e=entry(L)
        with patch.object(q,"worker_active",return_value=False), patch.object(q,"snapshot",side_effect=q.StaleRequest("changed")):
            r=q.inspect(None,[e],None,NOW)
        self.assertEqual(r["phase"],"stale")
    def test_corrupt_lease_fails_closed(self):
        with tempfile.TemporaryDirectory() as t,patch.object(q,"ROOT",Path(t)):
            e=entry({**L,"runner_id":0})
            q.store([e])
            with self.assertRaises(q.life.LifecycleError):q.load()

    def test_inspect_only_reserves_worker_owned_journal(self):
        class VM:
            life=None
            def active(self):return True
            def assert_owned(self):pass
        class State:
            def __init__(self,root):pass
            def load(self):return J
        class API:
            def runners(self):return [R]
        e=entry()
        with patch.object(q,"snapshot",return_value=S),patch.object(q.life,"State",State),patch.object(q,"approved",return_value=True),patch.object(q.reservation,"plan",return_value=L) as plan, patch.object(q,"worker_active",side_effect=[False, True, True]):
            r=q.inspect(API(),[e],VM(),NOW)
            self.assertEqual(r["phase"],"wait_runner")
            plan.assert_not_called()
            r=q.inspect(API(),[e],VM(),NOW)
            self.assertEqual(r["phase"],"reserved")
            self.assertEqual(r["lease"],L)
            plan.assert_called_once()
    def test_inspect_mismatched_worker_journal(self):
        class VM:
            life=None
            def active(self):return True
        class State:
            def __init__(self,root):pass
            def load(self):return {**J,"queue_key":"999:2"}
        class API:
            def runners(self):return [R]
        e=entry()
        with patch.object(q,"snapshot",return_value=S),patch.object(q.life,"State",State),patch.object(q,"approved",return_value=True),patch.object(q.reservation,"plan") as plan, patch.object(q,"worker_active",return_value=True):
            r=q.inspect(API(),[e],VM(),NOW)
            self.assertEqual(r["phase"],"wait_runner")
            plan.assert_not_called()

    def test_ack_checks_role_variable_and_remote_cleanup(self):
        class API:
            catalog = {"total_count": 0, "variables": []}
            inventory = []
            def identity(self): pass
            def runners(self): return self.inventory
            def api(self, route):
                self.route = route
                return self.catalog

        api = API()
        with tempfile.TemporaryDirectory() as root, patch.object(q, "worker_active", return_value=False):
            vm = q.life.VM(Path(root))
            with patch.object(vm, "active", return_value=False):
                e = entry(L)
                after = L["expires_at"] + 1
                q.verify_ack(api, e, vm, after)
                self.assertEqual(api.route, "/actions/variables?per_page=100")
                name = q.reservation.ROLES["admission"]["lease_var"]
                for value in ["malformed", json.dumps({**L, "issued_at": after, "expires_at": after + 60})]:
                    api.catalog = {"total_count": 1, "variables": [{"name": name, "value": value}]}
                    with self.assertRaises((q.life.LifecycleError, ValueError)):
                        q.verify_ack(api, e, vm, after)
                api.catalog = {"total_count": 1, "variables": [{"name": name, "value": json.dumps(L)}]}
                q.verify_ack(api, e, vm, after)
                api.inventory = [R]
                with self.assertRaisesRegex(q.life.LifecycleError, "runner still exists"):
                    q.verify_ack(api, e, vm, after)
                vm.life.mkdir()
                vm.key.symlink_to(vm.life / "missing")
                with self.assertRaisesRegex(q.life.LifecycleError, "finish lifecycle cleanup"):
                    q.verify_ack(api, e, vm, after)

    def test_missing_dr_flag_denied(self):
        class API:
            def api(self,path):raise RuntimeError("denied")
        self.assertFalse(q.approved(API()))

if __name__=="__main__":unittest.main()
