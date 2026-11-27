#!/usr/bin/env python3
"""Read-only reservation planner for an explicitly authorized all-jobs rerun."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import time

spec = importlib.util.spec_from_file_location(
    "lifecycle", Path(__file__).with_name("ci-admission-lifecycle.py"))
life = importlib.util.module_from_spec(spec)
spec.loader.exec_module(life)
SHA = re.compile(r"^[a-f0-9]{40}$")


# Only roles with live non-main guest acceptance are supported.
ROLES = {
    "admission": {"workflow": ".github/workflows/ci.yml", "prefix": "qit-admission-",
                  "label": "quangit-admission-isolated", "ready": "QUANGIT_ADMISSION_RUNNER_READY",
                  "lease_var": "QUANGIT_ADMISSION_RUNNER_LEASE",
                  "job": "Exact-head feature admission (isolated)", "script": "ci-admission-lifecycle.py"},
    "ui": {"workflow": ".github/workflows/ui-ci.yml", "prefix": "qit-ui-",
           "label": "quangit-ui-isolated", "ready": "QUANGIT_UI_LAB_READY",
           "lease_var": "QUANGIT_UI_RUNNER_LEASE",
           "job": "UI isolated lab checks", "script": "ci-ui-lifecycle.py"},
}


def role_spec(role):
    life.require(role in ROLES, "unsupported runner role")
    return ROLES[role]


def plan(api, pr_number, run_id, journal, now, ttl=900, role="admission"):
    """No writes, dispatches, or actual registration are performed."""
    spec = role_spec(role)
    life.require(type(pr_number) is int and pr_number > 0 and
                 type(run_id) is int and run_id > 0 and 60 <= ttl <= 1800,
                 "invalid reservation input")
    api.identity()
    identity = api.api()
    pr = api.api(f"/pulls/{pr_number}")
    head, base = pr["head"], pr["base"]
    life.require(pr["state"] == "open" and pr["draft"] is False and base["ref"] == "main" and
                 head["repo"]["id"] == life.REPO_ID and head["repo"]["private"] is True and
                 base["repo"]["id"] == life.REPO_ID and pr["user"]["id"] == identity["owner"]["id"] and
                 not re.fullmatch(r"editor/[a-f0-9]{24}", head["ref"]) and
                 SHA.fullmatch(head["sha"]) and SHA.fullmatch(base["sha"]), "ineligible PR")
    run = api.api(f"/actions/runs/{run_id}")
    life.require(run["id"] == run_id and run["path"] == spec["workflow"] and
                 run["event"] == "pull_request" and run["head_sha"] == head["sha"] and
                 run["head_branch"] == head["ref"] and run["status"] == "completed" and
                 type(run["run_attempt"]) is int and run["run_attempt"] >= 1, "run not eligible for full rerun")
    # Exact-head catalog must be complete. Reject ambiguity rather than selecting old evidence.
    rows = api.api("/actions/runs?event=pull_request&head_sha=" + head["sha"] + "&per_page=100")
    ci = [r for r in life.exact_catalog(rows, "workflow_runs") if r["path"] == spec["workflow"] and
          r["head_branch"] == head["ref"] and r["head_sha"] == head["sha"] and r["event"] == "pull_request"]
    life.require(ci and max(ci, key=lambda r: r["id"])["id"] == run_id and
                 all(r["status"] == "completed" for r in ci), "newer or active CI run")
    life.require(journal and journal["phase"] == "registered" and
                 re.fullmatch(spec["prefix"] + r"[a-f0-9]{16}", journal["name"]) and
                 type(journal["id"]) is int and journal["id"] > 0, "no managed registered runner")
    def role_runners():
        return sorted((r for r in api.runners() if spec["label"] in {x["name"] for x in r["labels"]}),
                      key=lambda r: r["id"])

    runners = role_runners()
    # Only one online runner with the common label may receive the reserved job.
    online = [r for r in runners if r["status"] == "online"]
    life.require(len(online) == 1 and online[0]["id"] == journal["id"] and
                 online[0]["name"] == journal["name"] and online[0]["busy"] is False and
                 not any(x["name"] in {v["label"] for k,v in ROLES.items() if k != role} for x in online[0]["labels"]),
                 "reserved runner unavailable or ambiguous")
    fresh = api.api(f"/pulls/{pr_number}")
    life.require(fresh["state"] == "open" and fresh["draft"] is False and
                 fresh["head"]["sha"] == head["sha"] and fresh["base"]["sha"] == base["sha"] and
                 fresh["head"]["ref"] == head["ref"] and fresh["base"]["ref"] == base["ref"] and
                 fresh["head"]["repo"]["id"] == life.REPO_ID and fresh["head"]["repo"]["private"] is True and
                 fresh["base"]["repo"]["id"] == life.REPO_ID and
                 fresh["user"]["id"] == pr["user"]["id"] and
                 sorted(x["name"] for x in fresh["labels"]) == sorted(x["name"] for x in pr["labels"]),
                 "PR changed during reservation")
    latest = max(ci, key=lambda r: r["id"])
    life.require(latest["run_attempt"] == run["run_attempt"] and latest["status"] == run["status"],
                 "run attempt changed during reservation")
    life.require(api.api(f"/actions/runs/{run_id}") == run, "run changed during reservation")
    life.require(role_runners() == runners, "runner inventory changed during reservation")
    return {"schema": 1, "repository_id": life.REPO_ID, "label": spec["label"],
            "pr": str(pr_number), "sha": head["sha"], "base_sha": base["sha"],
            "run_id": str(run_id), "attempt": str(run["run_attempt"] + 1),
            "runner_id": journal["id"], "issued_at": now, "expires_at": now + ttl}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--credential-file", required=True, type=Path)
    p.add_argument("--pr", required=True, type=int)
    p.add_argument("--run-id", required=True, type=int)
    p.add_argument("--ttl", default=900, type=int)
    p.add_argument("--role", choices=tuple(ROLES), default="admission")
    a = p.parse_args()
    life.require(os.geteuid() == 0, "root required")
    vm = life.VM()
    state = life.State(vm.life)
    before = state.load()
    life.require(vm.active(), "managed VM inactive")
    vm.assert_owned()
    lease = plan(life.GitHub(life.read_token(a.credential_file)), a.pr, a.run_id,
                 before, int(time.time()), a.ttl, role=a.role)
    life.require(vm.active() and before == state.load(), "lifecycle changed during reservation")
    print(json.dumps(lease, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("Reservation denied: " + (str(exc) if isinstance(exc, life.LifecycleError)
                                        else type(exc).__name__), file=sys.stderr)
        sys.exit(1)
