#!/usr/bin/env python3
"""Read-only recovery planner. Never sends cancel/rerun or variable mutations."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import stat
import time

spec = importlib.util.spec_from_file_location("queue", Path(__file__).with_name("ci-admission-queue.py"))
q = importlib.util.module_from_spec(spec)
spec.loader.exec_module(q)
life = q.life
ROOT = life.ROOT / "recovery"
MAX_PLANS = 4096
PLAN_TTL = 120
STALL = 120


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def result(reason, category="review"):
    return {"category": category, "reason": reason, "action": "none"}


def classify(entry, snap, jobs, runners, remote_lease, now):
    """Conservative recommendation only; a failed assertion is never retryable."""
    original = entry["snapshot"]
    role = entry.get("role", "admission")
    spec = q.reservation.role_spec(role)
    lease = entry.get("lease")
    if not q.same_pr(original, snap) or snap["attempt"] != original["attempt"] + 1:
        return result("stale_attempt_or_policy", "stale")
    if snap["conclusion"] == "success":
        return result("successful_run", "no_action")
    if not lease or remote_lease != lease or any(
        lease.get(k) != v for k, v in {
            "schema": 1, "repository_id": life.REPO_ID, "label": spec["label"],
            "pr": str(snap["pr"]), "run_id": str(snap["run"]), "attempt": str(snap["attempt"]),
            "sha": snap["sha"], "base_sha": snap["base"]
        }.items()
    ) or not q.checked_id(lease.get("runner_id")):
        return result("lease_missing_or_mismatched")
    if type(lease.get("issued_at")) is not int or type(lease.get("expires_at")) is not int or not 0 < lease["expires_at"] - lease["issued_at"] <= 1800 or lease["issued_at"] > now:
        return result("invalid_lease_window")
    if not isinstance(jobs, list) or not jobs or len(jobs) > 100 or any(
        not q.checked_id(j.get("id")) or j.get("run_id") != snap["run"] or
        j.get("run_attempt") != snap["attempt"] for j in jobs
    ) or len({j["id"] for j in jobs}) != len(jobs):
        return result("job_inventory_incomplete")
    isolated = [j for j in jobs if j.get("name") == spec["job"]]
    if len(isolated) != 1:
        return result("isolated_job_ambiguous")
    job = isolated[0]
    siblings = [j for j in jobs if j["id"] != job["id"]]
    if any(j.get("status") != "completed" for j in siblings):
        return result("other_jobs_not_terminal")
    if any(j.get("conclusion") not in ("success", "skipped") for j in siblings):
        return result("other_job_failed_or_cancelled", "test_or_unknown_failure")
    if job.get("status") == "in_progress":
        return result("running_job_never_cancel")
    if job.get("conclusion") in ("failure", "timed_out", "cancelled"):
        return result("test_or_unknown_failure", "test_or_unknown_failure")
    if any(j.get("status") == "completed" and j.get("conclusion") == "failure" for j in jobs):
        return result("test_or_unknown_failure", "test_or_unknown_failure")
    if not isinstance(runners, list) or any(not q.checked_id(r.get("id")) for r in runners) or len({r["id"] for r in runners}) != len(runners):
        return result("runner_inventory_incomplete")
    matching = [r for r in runners if r["id"] == lease["runner_id"]]
    if matching:
        r = matching[0]
        if not q.re.fullmatch(spec["prefix"] + r"[a-f0-9]{16}", r.get("name", "")) or spec["label"] not in {x["name"] for x in r["labels"]}:
            return result("runner_identity_mismatch")
        if r.get("busy") is not False or r.get("status") != "offline":
            return result("runner_not_proven_unavailable")
    if job.get("runner_id") not in (None, 0, lease["runner_id"]):
        return result("job_runner_mismatch")
    # Only a never-started job. GitHub can supply null or a timestamp before
    # execution; a non-null timestamp is conservatively reviewed.
    if job.get("started_at") is not None or job.get("steps") != []:
        return result("job_may_have_executed")
    if snap["status"] in ("queued", "in_progress") and job.get("status") == "queued":
        since = entry.get("queued_since")
        if entry.get("phase") != "fallback_required" or type(since) is not int or now - since < STALL or type(entry.get("observed_at")) is not int or not 0 <= now-entry["observed_at"] <= 60:
            return result("watchdog_stall_not_confirmed")
        category = "queued_infrastructure"
        actions = ["review_whole_run_cancellation", "wait_terminal", "review_all_jobs_hosted_rerun"]
    elif snap["status"] == "completed" and snap["conclusion"] == "startup_failure" and job.get("status") == "completed" and job.get("conclusion") == "startup_failure":
        category = "startup_infrastructure"
        actions = ["review_all_jobs_hosted_rerun"]
    else:
        return result("unclassified_failure", "test_or_unknown_failure")
    # A recommendation includes the original identity, not executable API calls.
    return {"category": category, "reason": "reserved_runner_unavailable_before_execution",
            "action": "operator_review", "steps": actions,
            "role": role, "repository_id": life.REPO_ID, "pr": snap["pr"],
            "run": snap["run"], "attempt": snap["attempt"], "next_attempt": snap["attempt"] + 1,
            "head": snap["sha"], "base": snap["base"], "branch": snap["branch"],
            "labels": snap["labels"], "job_id": job["id"], "runner_id": lease["runner_id"],
            "lease_digest": digest(lease), "evidence_digest": digest([snap, jobs, runners, lease]),
            "issued_at": now, "expires_at": now + PLAN_TTL,
            "requires": ["fresh_exact_attempt_fence", "explicit_operator_approval",
                         "matching_lease_cleared_or_expired", "all_jobs_rerun",
                         "preserve_release_gates"]}


def simulate_step(plan, approval, checkpoint, evidence, now):
    """Advance a mock executor. Intents are fixture data. There is no write adapter."""
    plan_id = digest(plan)
    phase = checkpoint["phase"] if checkpoint else "initial"

    def transition(next_phase, intent=None):
        return {"plan_id": plan_id, "phase": next_phase, "intent": intent}

    if (plan.get("action") != "operator_review" or approval != plan_id
            or (checkpoint and checkpoint["plan_id"] != plan_id)):
        return transition("blocked")
    if phase in ("blocked", "verified"):
        return transition(phase)
    if not plan["issued_at"] <= now < plan["expires_at"]:
        return transition("blocked")
    snap = evidence["snapshot"]
    if (evidence["repository_id"] != plan["repository_id"] or evidence["role"] != plan["role"]
            or any(snap[k] != plan[v] for k, v in [("pr", "pr"), ("run", "run"), ("sha", "head"),
                                                  ("base", "base"), ("branch", "branch"), ("labels", "labels")])
            or evidence["observed_at"] != now or evidence["complete"] is not True):
        return transition("blocked")
    remote = evidence["remote_lease"]  # None models a verified absence.
    original = evidence["planned_lease"]
    if digest(original) != plan["lease_digest"] or remote not in (None, original):
        return transition("blocked")
    cleared = remote is None or now >= original["expires_at"]
    if phase == "rerun_pending":
        if not cleared:
            return transition("blocked")
        if snap["attempt"] == plan["next_attempt"]:
            if evidence["route"] == "hosted":
                return transition("verified")
            return transition(phase if evidence["route"] is None else "blocked")
        if snap["attempt"] == plan["attempt"]:
            return transition(phase)  # Ambiguous write. Do not issue a second intent.
        return transition("blocked")
    if snap["attempt"] != plan["attempt"]:
        return transition("blocked")
    if phase == "cancel_pending":
        if not cleared:
            return transition("blocked")
        jobs = evidence["jobs"]
        isolated = [j for j in jobs if j["id"] == plan["job_id"]]
        if len(isolated) != 1 or isolated[0].get("started_at") is not None or isolated[0].get("steps") != []:
            return transition("blocked")
        if snap["status"] == "completed":
            if (snap["conclusion"] == "cancelled" and isolated[0]["conclusion"] == "cancelled"
                    and all(j["status"] == "completed" and j["run_id"] == plan["run"]
                            and j["run_attempt"] == plan["attempt"] for j in jobs)
                    and all(j["conclusion"] in ("success", "skipped") for j in jobs if j["id"] != plan["job_id"])):
                return transition("rerun_pending", "rerun_all_jobs")
            return transition("blocked")
        return transition(phase if isolated[0]["status"] == "queued" else "blocked")
    if phase not in ("initial", "clear_pending") or digest([snap, evidence["jobs"], evidence["runners"], original]) != plan["evidence_digest"]:
        return transition("blocked")
    if not cleared:
        return transition("clear_pending", "clear_matching_lease" if phase == "initial" else None)
    if plan["category"] == "queued_infrastructure":
        return transition("cancel_pending", "cancel_run")
    if plan["category"] == "startup_infrastructure":
        return transition("rerun_pending", "rerun_all_jobs")
    return transition("blocked")


class Ledger:
    def __init__(self, file):
        self.db = sqlite3.connect(file, timeout=5)
        self.db.execute("PRAGMA synchronous=FULL")
        self.db.execute("CREATE TABLE IF NOT EXISTS plans (scope TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, plan TEXT NOT NULL)")
        self.db.commit()

    def close(self):
        self.db.close()

    def record(self, plan):
        if plan.get("action") != "operator_review":
            return plan
        scope = canonical([plan["repository_id"], plan["pr"], plan["head"], plan["role"]])
        fingerprint = digest({k:v for k,v in plan.items() if k not in ("issued_at","expires_at")})
        self.db.execute("BEGIN IMMEDIATE")
        try:
            old = self.db.execute("SELECT fingerprint, plan FROM plans WHERE scope=?", (scope,)).fetchone()
            if old:
                previous = json.loads(old[1])
                if old[0] == fingerprint and plan["issued_at"] < previous["expires_at"]:
                    return {**previous, "duplicate": True}
                return result("one_recovery_plan_per_head_role", "budget_exhausted")
            if self.db.execute("SELECT count(*) FROM plans").fetchone()[0] >= MAX_PLANS:
                return result("recovery_ledger_full", "budget_exhausted")
            self.db.execute("INSERT INTO plans VALUES(?,?,?)", (scope, fingerprint, canonical(plan)))
            return plan
        except Exception:
            self.db.rollback()
            raise
        finally:
            if self.db.in_transaction:
                self.db.commit()


def observe(api, entry, now):
    role = entry.get("role", "admission")
    spec = q.reservation.role_spec(role)
    old = entry["snapshot"]
    snap = q.snapshot(api, old["pr"], old["run"], old, role=role)
    catalog = api.api(f"/actions/runs/{snap['run']}/attempts/{snap['attempt']}/jobs?per_page=100")
    jobs = catalog["jobs"]
    if catalog["total_count"] != len(jobs):
        return result("job_inventory_incomplete")
    runners = api.runners()
    # Missing/denied variable is unknown, not proof of cleared lease.
    remote = json.loads(api.api("/actions/variables/" + spec["lease_var"])["value"])
    plan = classify(entry, snap, jobs, runners, remote, now)
    if plan["action"] != "operator_review":
        return plan
    fresh = q.snapshot(api, old["pr"], old["run"], old, role=role)
    again = api.api(f"/actions/runs/{snap['run']}/attempts/{snap['attempt']}/jobs?per_page=100")
    if fresh != snap or again != catalog or api.runners() != runners or json.loads(api.api("/actions/variables/" + spec["lease_var"])["value"]) != remote:
        return result("evidence_changed_during_review")
    return plan


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--credential-file", type=Path, required=True)
    p.add_argument("--key", required=True)
    a = p.parse_args()
    life.require(os.geteuid() == 0, "root required")
    os.umask(0o077)
    # Root-managed queue journal; read only. No scheduler or executor installed.
    st = (q.ROOT / "queue.json").lstat()
    life.require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o077, "private queue required")
    entries = q.load()
    life.require(entries and entries[0]["key"] == a.key, "exact FIFO head required")
    api = life.GitHub(life.read_token(a.credential_file))
    plan = observe(api, entries[0], int(time.time()))
    life.require(q.load() == entries, "queue changed during review")
    if plan.get("action") == "operator_review" and int(time.time()) >= plan["expires_at"]:
        plan = result("review_expired")
    ROOT.mkdir(mode=0o700, exist_ok=True)
    st = ROOT.lstat()
    life.require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o077, "private ledger required")
    db = ROOT / "plans.sqlite"
    if db.exists() or db.is_symlink():
        st = db.lstat()
        life.require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and st.st_nlink == 1 and not st.st_mode & 0o077, "unsafe ledger file")
    ledger = Ledger(db)
    try:
        print(canonical(ledger.record(plan)))
    finally:
        ledger.close()


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print(canonical(result("evidence_unavailable")))
        raise SystemExit(2)
