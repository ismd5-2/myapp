#!/usr/bin/env python3
"""Bounded Admission/UI queue and read-only watchdog. No GitHub writes."""
import argparse
from datetime import datetime
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import sys
import time

spec = importlib.util.spec_from_file_location("reservation", Path(__file__).with_name("ci-admission-reservation.py"))
reservation = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reservation)
life = reservation.life
ROOT = life.ROOT / "queue"
MAX_QUEUE = 32
MAX_WAIT = 3600
QUEUE_STALL = 120
JOB_LIMIT = 25 * 60
WORKER = "quangit-ci-admission-queue-worker"
JOB_NAME = "Exact-head feature admission (isolated)"
TERMINAL = {"success", "failure", "cancelled", "timed_out", "action_required", "startup_failure", "skipped", "neutral", "stale"}


class StaleRequest(life.LifecycleError):
    pass


def checked_id(v):
    return type(v) is int and v > 0 and v < 10**16


def snapshot(api, pr_number, run_id, expected=None, role="admission"):
    spec = reservation.role_spec(role)
    life.require(checked_id(pr_number) and checked_id(run_id), "invalid PR/run ID")
    api.identity()
    repo = api.api()
    pr = api.api(f"/pulls/{pr_number}")
    h, b = pr["head"], pr["base"]
    if expected is not None:
        if (pr["state"] != "open" or pr["draft"] is not False or b["ref"] != "main"
            or h["repo"] is None or h["repo"]["id"] != life.REPO_ID
            or b["repo"]["id"] != life.REPO_ID or h["repo"]["private"] is not True
            or pr["user"]["id"] != repo["owner"]["id"]
            or h["sha"] != expected["sha"] or b["sha"] != expected["base"]
            or h["ref"] != expected["branch"]
            or sorted(x["name"] for x in pr["labels"]) != expected["labels"]):
            raise StaleRequest("PR identity or policy changed")
    life.require(pr["number"] == pr_number and pr["state"] == "open" and pr["draft"] is False
                 and b["ref"] == "main" and h["repo"]["id"] == life.REPO_ID
                 and b["repo"]["id"] == life.REPO_ID and h["repo"]["private"] is True
                 and pr["user"]["id"] == repo["owner"]["id"]
                 and not re.fullmatch(r"editor/[a-f0-9]{24}", h["ref"])
                 and reservation.SHA.fullmatch(h["sha"]) and reservation.SHA.fullmatch(b["sha"]),
                 "ineligible PR")
    run = api.api(f"/actions/runs/{run_id}")
    life.require(run["id"] == run_id and run["path"] == spec["workflow"]
                 and run["event"] == "pull_request" and run["head_sha"] == h["sha"]
                 and run["head_branch"] == h["ref"] and checked_id(run["run_attempt"]), "wrong CI run")
    catalog = api.api("/actions/runs?event=pull_request&head_sha=" + h["sha"] + "&per_page=100")
    rows = life.exact_catalog(catalog, "workflow_runs")
    ci = [r for r in rows if r["path"] == run["path"] and r["event"] == "pull_request"
          and r["head_sha"] == h["sha"] and r["head_branch"] == h["ref"]]
    latest = max(ci, key=lambda r: r["id"], default=None)
    if expected is not None and latest and latest["id"] != run_id:
        raise StaleRequest("newer CI run superseded request")
    life.require(latest and latest["id"] == run_id and latest["run_attempt"] == run["run_attempt"]
                 and latest["status"] == run["status"] and latest["conclusion"] == run["conclusion"],
                 "newer or changing CI run")
    return {"pr": pr_number, "run": run_id, "sha": h["sha"], "base": b["sha"],
            "branch": h["ref"], "labels": sorted(x["name"] for x in pr["labels"]),
            "attempt": run["run_attempt"], "status": run["status"], "conclusion": run["conclusion"]}


def enqueue(queue, snap, now, role="admission"):
    reservation.role_spec(role)
    life.require(snap["status"] == "completed" and snap["conclusion"] in TERMINAL - {"success"},
                 "only a completed unsuccessful CI run may be queued")
    key = f"{snap['run']}:{snap['attempt']+1}"
    for r in queue:
        if r["key"] == key:
            life.require(r.get("role","admission") == role and r["snapshot"] == snap, "conflicting duplicate request")
            return key
    life.require(len(queue) < MAX_QUEUE, "queue full")
    queue.append({"key": key, "role": role, "snapshot": snap, "created": now, "deadline": now + MAX_WAIT,
                  "phase": "queued", "lease": None, "queued_since": None})
    return key


def same_pr(expected, actual):
    return all(expected[k] == actual[k] for k in ("pr", "run", "sha", "base", "branch", "labels"))


def read_jobs(api, snap, role="admission"):
    spec = reservation.role_spec(role)
    rows = api.api(f"/actions/runs/{snap['run']}/attempts/{snap['attempt']}/jobs?per_page=100")
    jobs = life.exact_catalog(rows, "jobs")
    life.require(all(checked_id(j["run_id"]) and checked_id(j["run_attempt"]) and
                     j["run_id"] == snap["run"] and j["run_attempt"] == snap["attempt"] for j in jobs),
                 "incomplete attempt job catalog")
    matches = [j for j in jobs if j["name"] == spec["job"]]
    life.require(len(matches) <= 1, "duplicate admission jobs")
    return matches[0] if matches else None


def decide(entry, snap, journal, active, runners, job, now, dr_ready=False):
    """Pure transition decision; recommendations never cancel/merge/rerun by themselves."""
    expected = entry["snapshot"]
    role = entry.get("role", "admission")
    spec = reservation.role_spec(role)
    lease = entry["lease"]
    if not same_pr(expected, snap):
        return "stale", "PR or policy changed; discard reservation, no rerun"
    target = expected["attempt"] + 1
    if snap["attempt"] not in (target - 1, target):
        return "stale", "CI attempt changed; no rerun"
    if snap["attempt"] == target and snap["status"] == "completed":
        return "finished", "CI attempt finished; inspect actual conclusion, not queue state"
    if snap["attempt"] == target - 1 and (snap["status"] != "completed" or snap["conclusion"] != expected["conclusion"]):
        return "blocked", "original attempt no longer terminal"
    if lease is not None:
        if lease.get("label") != spec["label"]:
            return "review", "lease role mismatch; do not trust reservation"
        matching = [r for r in runners if r["id"] == lease["runner_id"]]
        online = len(matching) == 1 and matching[0]["status"] == "online"
        owned = bool(active and journal and journal.get("id") == lease["runner_id"]
                     and journal.get("phase") == "registered"
                     and journal.get("queue_key") == entry["key"]
                     and re.fullmatch(spec["prefix"] + r"[a-f0-9]{16}", journal.get("name",""))
                     and len(matching) == 1 and matching[0]["name"] == journal.get("name")
                     and spec["label"] in {x["name"] for x in matching[0]["labels"]}
                     and not any(x["name"] in {v["label"] for k,v in reservation.ROLES.items() if k != role} for x in matching[0]["labels"]))
        if snap["attempt"] == target and job:
            if job["status"] == "completed":
                return "wait_ci", "isolated job completed; await entire CI conclusion"
            if job["status"] == "in_progress":
                if job.get("runner_id") != lease["runner_id"]:
                    return "review", "wrong runner assignment; do not trust result"
                # Lease controls starting a route, not the duration of a running job.
                if not owned or not online:
                    return "review", "running job lost runner; verify/cancel exact attempt manually"
                try:
                    started = datetime.fromisoformat(job["started_at"].replace("Z", "+00:00")).timestamp()
                except (KeyError, TypeError, ValueError, AttributeError):
                    return "review", "running job timestamp unavailable"
                if now - started >= JOB_LIMIT:
                    return "review", "isolated job exceeded runtime budget; inspect exact attempt"
                return "running", "reserved runner executing"
            if job["status"] in ("queued", "waiting", "pending", "requested"):
                if not dr_ready or not owned or not online or now >= lease["expires_at"] or now >= entry["deadline"]:
                    return "fallback_required", "isolated job pending with lost/expired reservation; clear lease and review cancel/rerun hosted"
                if entry.get("queued_since") is not None and now - entry["queued_since"] >= QUEUE_STALL:
                    return "fallback_required", "isolated job queued beyond budget; review cancel/rerun hosted"
                return "waiting_job", "waiting for reserved runner"
            return "review", "unrecognized isolated job status"
        if snap["attempt"] == target:
            # No job evidence yet: route may be hosted or native still running.
            # Never cancel a run based solely on missing job metadata.
            return "wait_ci", "isolated job not yet observable; no cancellation"
        if not dr_ready or not owned or not online or now >= lease["expires_at"] or now >= entry["deadline"]:
            return "expired", "unused reservation expired or lost; use hosted, no rerun performed"
        return "reserved", "lease ready for explicit approved all-jobs rerun"
    if snap["attempt"] == target:
        return "wait_ci", "attempt started without managed lease; no intervention"
    if now + 60 > entry["deadline"]:
        return "expired", "request expired before reservation"
    if not dr_ready:
        return "blocked", "LDR/role readiness not signed off; hosted remains default"
    if active or journal:
        return "wait_runner", "managed lifecycle occupied or requires recovery"
    return "provision", "eligible FIFO request; provision one ephemeral guest"


def apply_decision(entry, phase, reason, now):
    if phase == "waiting_job" and entry.get("queued_since") is None:
        entry["queued_since"] = now
    entry["phase"] = phase
    entry["reason"] = reason
    entry["observed_at"] = now


def approved(api, role="admission"):
    spec = reservation.role_spec(role)
    # A denied/absent variable is not permission to provision. This helper only reads.
    try:
        a = api.api("/actions/variables/QUANGIT_LAB_DR_READY")
        b = api.api("/actions/variables/" + spec["ready"])
        return a["value"] == "true" and b["value"] == "true"
    except Exception:
        return False


def worker_active():
    return life.unit_active(WORKER)


def verify_ack(api, entry, vm, now):
    life.require(not worker_active() and not vm.active() and life.State(vm.life).load() is None
                 and not any(p.exists() or p.is_symlink() for p in vm.temporary_assets()),
                 "finish lifecycle cleanup before acknowledging")
    lease = entry["lease"]
    api.identity()
    if lease is not None:
        life.require(now >= lease["expires_at"], "wait for lease expiry before acknowledging")
        life.require(all(r["id"] != lease["runner_id"] for r in api.runners()), "reserved runner still exists")
    # A successful complete catalog distinguishes absence from denied lookup.
    spec = reservation.role_spec(entry.get("role", "admission"))
    catalog = api.api("/actions/variables?per_page=100")
    rows = catalog["variables"]
    life.require(type(catalog["total_count"]) is int and isinstance(rows, list)
                 and catalog["total_count"] == len(rows) <= 100
                 and all(isinstance(r["name"], str) and isinstance(r["value"], str) for r in rows)
                 and len({r["name"] for r in rows}) == len(rows), "incomplete variables catalog")
    for row in rows:
        if row["name"] != spec["lease_var"] or row["value"] == "":
            continue
        published = json.loads(row["value"])
        life.require(isinstance(published, dict) and type(published.get("schema")) is int and published["schema"] == 1
                     and published.get("repository_id") == life.REPO_ID and published.get("label") == spec["label"]
                     and checked_id(published.get("runner_id"))
                     and all(isinstance(published.get(k), str) and re.fullmatch(r"[1-9][0-9]{0,15}", published[k])
                             for k in ("pr", "run_id", "attempt"))
                     and all(isinstance(published.get(k), str) and reservation.SHA.fullmatch(published[k])
                             for k in ("sha", "base_sha"))
                     and type(published.get("issued_at")) is int and type(published.get("expires_at")) is int
                     and 0 < published["expires_at"] - published["issued_at"] <= 1800
                     and published["expires_at"] <= now, "published role lease has not cleared or expired")


def inspect(api, entries, vm, now):
    if not entries:
        return {"phase": "empty"}
    e = entries[0]  # Single active slot; terminal entries require explicit acknowledgement.
    role = e.get("role", "admission")
    spec = reservation.role_spec(role)
    if e["phase"] in ("finished", "stale", "expired"):
        return {"key": e["key"], "role": role, "phase": e["phase"], "reason": e.get("reason"), "lease": e["lease"], "ci_conclusion": e.get("ci_conclusion")}
    try:
        worker = worker_active()
        s = snapshot(api, e["snapshot"]["pr"], e["snapshot"]["run"], e["snapshot"], role=role)
        journal = life.State(vm.life).load()
        active = vm.active()
        runners = api.runners()
        dr = approved(api, role)
        job = read_jobs(api, s, role) if s["attempt"] == e["snapshot"]["attempt"] + 1 and s["status"] != "completed" else None
        if e["lease"] is None and dr and worker and active and journal and journal.get("phase") == "registered" and journal.get("queue_key") == e["key"] and re.fullmatch(spec["prefix"] + r"[a-f0-9]{16}", journal.get("name","")) and same_pr(e["snapshot"], s) and s["attempt"] == e["snapshot"]["attempt"] and now + 60 <= e["deadline"] and s["status"] == "completed" and s["conclusion"] == e["snapshot"]["conclusion"]:
            vm.assert_owned()
            lease = reservation.plan(api, s["pr"], s["run"], journal, now, ttl=min(900, e["deadline"]-now), role=role)
            life.require(worker_active() and vm.active() and journal == life.State(vm.life).load(),
                         "lifecycle changed during reservation")
            life.require(lease["label"] == spec["label"] and lease["runner_id"] == journal["id"]
                         and lease["pr"] == str(s["pr"]) and lease["run_id"] == str(s["run"])
                         and lease["attempt"] == str(s["attempt"]+1)
                         and lease["sha"] == s["sha"] and lease["base_sha"] == s["base"],
                         "reservation disagrees with queue snapshot")
            e["lease"] = lease
        phase, reason = decide(e, s, journal, active, runners, job, now, dr)
        if phase == "provision" and worker:
            phase, reason = "wait_runner", "managed worker starting"
        apply_decision(e, phase, reason, now)
        if phase == "finished":
            e["ci_conclusion"] = s["conclusion"]
    except StaleRequest:
        apply_decision(e, "stale", "verified PR or CI identity changed; no intervention", now)
    except Exception:
        # Do not overwrite a prior lease or infer offline from a failed API call.
        apply_decision(e, "review", "evidence unavailable or inconsistent; no mutation permitted", now)
    return {"key": e["key"], "role": role, "phase": e["phase"], "reason": e.get("reason"), "lease": e["lease"], "ci_conclusion": e.get("ci_conclusion")}


def store(entries):
    temp = ROOT / "queue.tmp"
    with temp.open("w") as f:
        json.dump({"schema": 1, "entries": entries}, f)
        f.flush()
        os.fsync(f.fileno())
    temp.chmod(0o600)
    os.replace(temp, ROOT / "queue.json")
    fd = os.open(ROOT, os.O_DIRECTORY)
    try: os.fsync(fd)
    finally: os.close(fd)


def load():
    p = ROOT / "queue.json"
    if not p.exists():
        return []
    d = json.loads(p.read_text())
    life.require(d["schema"] == 1 and isinstance(d["entries"], list) and len(d["entries"]) <= MAX_QUEUE,
                 "invalid queue journal")
    seen = set()
    for e in d["entries"]:
        s = e["snapshot"]
        spec = reservation.role_spec(e.get("role", "admission"))
        life.require(checked_id(s["pr"]) and checked_id(s["run"]) and checked_id(s["attempt"])
                     and reservation.SHA.fullmatch(s["sha"]) and reservation.SHA.fullmatch(s["base"])
                     and e["key"] == f"{s['run']}:{s['attempt']+1}" and e["key"] not in seen
                     and type(e["created"]) is int and e["deadline"] == e["created"] + MAX_WAIT,
                     "invalid queue entry")
        seen.add(e["key"])
        if e["lease"] is not None:
            l = e["lease"]
            life.require(l["schema"] == 1 and l["repository_id"] == life.REPO_ID and l["label"] == spec["label"]
                         and l["pr"] == str(s["pr"]) and l["run_id"] == str(s["run"])
                         and l["attempt"] == str(s["attempt"]+1) and l["sha"] == s["sha"]
                         and l["base_sha"] == s["base"] and checked_id(l["runner_id"])
                         and type(l["issued_at"]) is int and type(l["expires_at"]) is int
                         and 0 < l["expires_at"] - l["issued_at"] <= 1800 and l["expires_at"] <= e["deadline"],
                         "invalid queue lease")
    return d["entries"]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("mode", choices=["enqueue", "tick", "status", "ack", "provision"])
    p.add_argument("--credential-file", type=Path)
    p.add_argument("--management-file", type=Path)
    p.add_argument("--pr", type=int)
    p.add_argument("--run-id", type=int)
    p.add_argument("--key")
    p.add_argument("--role", choices=tuple(reservation.ROLES))
    a = p.parse_args()
    life.require(a.role is None or a.mode == "enqueue", "role applies only to enqueue")
    life.require(os.geteuid() == 0, "root required")
    os.umask(0o077)
    ROOT.mkdir(mode=0o700, exist_ok=True)
    st = ROOT.lstat()
    life.require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o077, "unsafe queue directory")
    with (ROOT / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        entries = load()
        if a.mode == "status":
            print(json.dumps({"entries": entries}))
            return
        if a.mode == "ack":
            life.require(entries and entries[0]["key"] == a.key and entries[0]["phase"] in ("finished","stale","expired"),
                         "only matching terminal head may be acknowledged")
            vm = life.VM()
            life.require(a.credential_file is not None, "dedicated read credential required")
            api = life.GitHub(life.read_token(a.credential_file))
            with life.lifecycle_lock(vm):
                verify_ack(api, entries[0], vm, int(time.time()))
                entries.pop(0)
                store(entries)
            print("ACKNOWLEDGED")
            return
        life.require(a.credential_file is not None, "dedicated read credential required")
        api = life.GitHub(life.read_token(a.credential_file))
        if a.mode == "enqueue":
            role = a.role or "admission"
            key = enqueue(entries, snapshot(api, a.pr, a.run_id, role=role), int(time.time()), role=role)
            store(entries)
            print(json.dumps({"key":key}))
            return
        vm = life.VM()
        result = inspect(api, entries, vm, int(time.time()))
        store(entries)
        if a.mode == "provision":
            life.require(result["phase"] == "provision" and result["key"] == a.key
                         and a.management_file is not None, "no approved FIFO provisioning request")
            # Check the management credential before launching; no secret in subprocess argv.
            life.GitHub(life.read_token(a.management_file)).identity()
            current = snapshot(api, entries[0]["snapshot"]["pr"], entries[0]["snapshot"]["run"], entries[0]["snapshot"], role=entries[0].get("role","admission"))
            life.require(current == entries[0]["snapshot"] and int(time.time()) + 60 <= entries[0]["deadline"],
                         "request changed or expired before provisioning")
            life.require(approved(api, entries[0].get("role","admission")) and not worker_active() and not vm.active() and life.State(vm.life).load() is None,
                         "readiness or lifecycle changed")
            role = entries[0].get("role","admission")
            script = Path(__file__).with_name(reservation.role_spec(role)["script"])
            st = script.lstat()
            life.require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o022, "unsafe lifecycle script")
            # Transient bounded worker. No persistent timer, no variables/Actions mutation.
            life.command("systemd-run", "--unit="+WORKER,
                         "--property=RuntimeMaxSec=2400", "--property=Restart=no",
                         "--property=UMask=0077", "/usr/bin/python3", "-B", str(script),
                         "run", "--credential-file", str(a.management_file), "--wait-seconds", "1800", "--queue-key", a.key, "--queue-role", role)
            result["phase"] = "worker_started"
        print(json.dumps(result, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("Queue denied: " + (str(exc) if isinstance(exc, life.LifecycleError) else type(exc).__name__),
              file=sys.stderr)
        sys.exit(1)
