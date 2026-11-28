"""Admission/UI interoperability tests; no network, runner or host mutations."""
import copy
import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

def load(name, file):
    spec=importlib.util.spec_from_file_location(name,Path(__file__).with_name(file))
    mod=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

old=load("queue_fixture","ci-admission-queue.test.py")
fixture=load("reservation_fixture","ci-admission-reservation.test.py")
q=old.q
r=q.reservation
NOW=old.NOW
S=copy.deepcopy(old.S)
U={**S,"run":124}
UI_NAME="qit-ui-"+"b"*16
UI_J={"id":26,"name":UI_NAME,"phase":"registered","queue_key":"124:2"}
UI_R={"id":26,"name":UI_NAME,"status":"online","busy":False,
      "labels":[{"name":"quangit-ui-isolated"}]}
UI_L={**old.L,"run_id":"124","label":"quangit-ui-isolated","runner_id":26}

def ui_entry(lease=None):
    rows=[]
    q.enqueue(rows,U,NOW,role="ui")
    rows[0]["lease"]=lease
    return rows[0]


class Tests(unittest.TestCase):
    def test_mixed_fifo_single_slot_and_backward_compatibility(self):
        rows=[]
        q.enqueue(rows,S,NOW)
        q.enqueue(rows,U,NOW+1,role="ui")
        self.assertEqual([e["role"] for e in rows],["admission","ui"])
        self.assertEqual(q.enqueue(rows,U,NOW+2,role="ui"),"124:2")
        with self.assertRaises(q.life.LifecycleError):q.enqueue(rows,U,NOW+2,role="admission")
        with self.assertRaises(q.life.LifecycleError):q.enqueue(rows,{**U,"sha":"f"*40},NOW+2,role="ui")
        # v1 on-disk journals with no role remain Admission.
        rows[0].pop("role")
        rows[0]["lease"]=old.L
        rows[1]["lease"]=UI_L
        with tempfile.TemporaryDirectory() as t,patch.object(q,"ROOT",Path(t)):
            q.store(rows)
            self.assertEqual(q.load(),rows)
            rows[1]["lease"]=old.L
            q.store(rows)
            with self.assertRaises(q.life.LifecycleError):q.load()

    def test_full_ci_not_eligible(self):
        with self.assertRaises(q.life.LifecycleError):q.enqueue([],S,NOW,role="full-ci")
        with self.assertRaises(q.life.LifecycleError):r.role_spec("unknown")

    def test_readiness_is_role_specific(self):
        class API:
            def api(self,p):
                return {"value":"true" if p.endswith(("QUANGIT_LAB_DR_READY","QUANGIT_ADMISSION_RUNNER_READY")) else "false"}
        self.assertTrue(q.approved(API(),"admission"))
        self.assertFalse(q.approved(API(),"ui"))

    def test_ui_lease_and_workflow_binding(self):
        api=fixture.API()
        api.run["path"]=r.ROLES["ui"]["workflow"]
        api.runner.update(name=UI_NAME,labels=copy.deepcopy(UI_R["labels"]))
        journal={**UI_J,"id":24}
        lease=r.plan(api,7,100,journal,1000,role="ui")
        self.assertEqual(lease["label"],UI_L["label"])
        self.assertEqual(lease["run_id"],"100")
        with self.assertRaises(q.life.LifecycleError):r.plan(api,7,100,journal,1000)
        api.runner["labels"].append({"name":q.life.LABEL})
        with self.assertRaises(q.life.LifecycleError):r.plan(api,7,100,journal,1000,role="ui")

    def test_mismatched_runner_or_dual_label_denied(self):
        e=ui_entry(UI_L)
        def phase(j,rows):
            return q.decide(e,U,j,True,rows,None,NOW,True)[0]
        self.assertEqual(phase(UI_J,[UI_R]),"reserved")
        self.assertEqual(phase({**UI_J,"name":old.J["name"]},[UI_R]),"expired")
        self.assertEqual(phase(UI_J,[{**UI_R,"labels":UI_R["labels"]+old.R["labels"]}]),"expired")
        self.assertEqual(phase(UI_J,[old.R]),"expired")
        e["lease"]={**UI_L,"label":old.L["label"]}
        self.assertEqual(phase(UI_J,[UI_R]),"review")

    def test_only_correct_role_job_is_observed(self):
        class API:
            def api(self,path):
                self.path=path
                return {"total_count":2,"jobs":[
                    {"id":11,"name":r.ROLES["ui"]["job"],"run_id":124,"run_attempt":2},
                    {"id":12,"name":r.ROLES["admission"]["job"],"run_id":124,"run_attempt":2}]}
        api=API()
        snap={**U,"attempt":2}
        self.assertEqual(q.read_jobs(api,snap,"ui")["id"],11)
        self.assertEqual(q.read_jobs(api,snap,"admission")["id"],12)
        self.assertEqual(api.path,"/actions/runs/124/attempts/2/jobs?per_page=100")

    def test_ui_watchdog_pending_vs_running(self):
        e=ui_entry(UI_L)
        s={**U,"attempt":2,"status":"in_progress","conclusion":None}
        job={"status":"queued"}
        self.assertEqual(q.decide(e,s,UI_J,True,[UI_R],job,NOW,True)[0],"waiting_job")
        self.assertEqual(q.decide(e,s,UI_J,False,[],job,NOW,True)[0],"fallback_required")
        job={"status":"in_progress","runner_id":26,"started_at":"2027-01-15T08:00:00Z"}
        self.assertEqual(q.decide(e,s,UI_J,True,[UI_R],job,NOW+601,True)[0],"running")
        self.assertEqual(q.decide(e,s,UI_J,True,[UI_R],{**job,"runner_id":25},NOW,True)[0],"review")

    def test_role_bound_reservation_only_for_matching_worker(self):
        class VM:
            life=None
            def active(self):return True
            def assert_owned(self):pass
        class State:
            def __init__(self,root):pass
            def load(self):return UI_J
        class API:
            def runners(self):return [UI_R]
        e=ui_entry()
        with patch.object(q,"snapshot",return_value=U),patch.object(q.life,"State",State),patch.object(q,"approved",return_value=True),patch.object(q.reservation,"plan",return_value=UI_L) as plan,patch.object(q,"worker_active",side_effect=[False, True, True]):
            self.assertEqual(q.inspect(API(),[e],VM(),NOW)["phase"],"wait_runner")
            self.assertEqual(q.inspect(API(),[e],VM(),NOW)["phase"],"reserved")
            self.assertEqual(plan.call_args.kwargs["role"],"ui")
        e=ui_entry()
        with patch.object(q,"snapshot",return_value=U),patch.object(q.life,"State",State),patch.object(q,"approved",return_value=True),patch.object(q.reservation,"plan",return_value=old.L),patch.object(q,"worker_active",return_value=True):
            self.assertEqual(q.inspect(API(),[e],VM(),NOW)["phase"],"review")
            self.assertIsNone(e["lease"])

    def test_live_snapshot_checks_workflow_role(self):
        api=fixture.API()
        api.pr["number"]=7
        api.run.update(path=r.ROLES["ui"]["workflow"],conclusion="failure")
        self.assertEqual(q.snapshot(api,7,100,role="ui")["run"],100)
        with self.assertRaises(q.life.LifecycleError):q.snapshot(api,7,100,role="admission")


if __name__=="__main__":
    unittest.main()
