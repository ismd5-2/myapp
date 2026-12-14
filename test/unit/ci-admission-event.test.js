"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const { classify, current, catalogFingerprint } = require("../../scripts/ci-admission-event.cjs");
const { run } = require("../../scripts/ci-admission-shadow.cjs");
const sha = "a".repeat(40),
  base = "b".repeat(40),
  repo = "sample-lab/widget";
function fixture(publicSource = false) {
  const owner = publicSource ? { id: 540987, login: "sample-team", type: "User" } : { id: 540990, login: "sample-lab" };
  const identity = {
    id: 78102345,
    private: !publicSource,
    full_name: publicSource ? "sample-team/widget" : repo,
    default_branch: "main",
    visibility: publicSource ? "public" : "private",
    archived: false,
    fork: false,
    owner
  };
  const pr = {
    number: 7,
    state: "open",
    draft: false,
    changed_files: 1,
    user: owner,
    head: { sha, ref: "feature", repo: identity },
    base: { sha: base, ref: "main", repo: identity },
    labels: []
  };
  const fast = {
    id: 10,
    run_attempt: 2,
    path: ".github/workflows/ci.yml",
    event: "pull_request",
    head_sha: sha,
    head_branch: "feature",
    status: "completed",
    conclusion: "success",
    repository: identity,
    head_repository: identity,
    pull_requests: [pr]
  };
  const lab = { ...fast, id: 20, path: ".github/workflows/quangpro-lab-ci.yml", display_title: "Lab CI " + sha };
  const job = (r, name, steps, id) => ({
    id,
    run_id: r.id,
    run_attempt: r.run_attempt,
    name,
    status: "completed",
    conclusion: "success",
    steps: steps.map(name => ({ name, conclusion: "success" }))
  });
  const fastJobs = [
    job(
      fast,
      "Fast checks",
      ["Run targeted PR checks", "Verify checked-in Test Registry", "Verify required exact-head feature suites"],
      1
    ),
    job(fast, "Native contract tests", ["Run native Kotlin contract and TLS tests"], 2),
    job(
      fast,
      "AI Assistant / Assistant integration and browser",
      ["Assistant unit and real HTTP MongoDB contracts", "Actual Admin browser vi en light dark 320 390 1280"],
      3
    )
  ];
  const labJobs = [
    job(
      lab,
      "Quangpro system validation",
      [
        "Verify exact PR head and normalize tracked file modes",
        "Unit and static checks",
        "Verify dedicated disposable MongoDB replica set",
        "Database-transfer unit and MongoDB integration",
        "Database-transfer real Chromium regression"
      ],
      4
    )
  ];
  const payload = { action: "completed", repository: identity, workflow_run: fast };
  return { identity, pr, fast, lab, fastJobs, labJobs, payload };
}
test("only a unique canonical PR completion wakes the shadow", () => {
  const f = fixture();
  const e = classify(f.payload);
  assert.equal(e.key, "78102345:10:2:7");
  assert.equal(Object.hasOwn(e, "public_source"), false);
  assert.equal(current(e, f.fast, f.pr), true);
  for (const patch of [
    p => (p.action = "requested"),
    p => (p.repository.private = false),
    p => (p.workflow_run.event = "push"),
    p => (p.workflow_run.path = ".github/workflows/unknown.yml"),
    p => (p.workflow_run.pull_requests = []),
    p => p.workflow_run.pull_requests.push(p.workflow_run.pull_requests[0]),
    p => (p.workflow_run.head_repository = { id: 2 }),
    p => (p.workflow_run.run_attempt = 0),
    p => (p.workflow_run.head_sha = base)
  ]) {
    const x = structuredClone(f.payload);
    patch(x);
    assert.equal(classify(x), null);
  }
});
test("lab synthetic merge SHA uses exact run title and PR head", () => {
  const f = fixture();
  f.lab.head_sha = "c".repeat(40);
  const event = classify({ ...f.payload, workflow_run: f.lab });
  assert.equal(event.sha, sha);
  assert.equal(current(event, f.lab, f.pr), true);
  assert.equal(classify({ ...f.payload, workflow_run: { ...f.lab, display_title: "Lab CI " + base } }), null);
});
test("public wake-up and replay verify the pinned repository, the live owner PR and the hosted attempt", () => {
  const f = fixture(true);
  assert.equal(classify(f.payload), null);
  const { id, full_name, private: isPrivate, owner } = f.identity;
  const event = classify(
    { ...f.payload, repository: { id, full_name, private: isPrivate, owner } },
    { allowPublic: true }
  );
  assert.equal(event.public_source, true);
  assert.equal(replay(f).result.ready, true);
  assert.equal(
    classify(
      { ...f.payload, repository: { ...f.identity, owner: { ...f.identity.owner, id: 42 } } },
      { allowPublic: true }
    ),
    null
  );
  assert.equal(current(event, f.fast, { ...f.pr, user: { ...f.pr.user, id: 42 } }), false);
  assert.equal(
    current(event, f.fast, { ...f.pr, base: { ...f.pr.base, repo: { ...f.identity, private: true } } }),
    false
  );
  assert.equal(replay(f, { stale: true }).result.ready, false);
});
test("failed and cancelled events can wake the evaluator; stale attempts cannot", () => {
  const f = fixture();
  for (const conclusion of ["failure", "cancelled", "timed_out"]) {
    const r = { ...f.fast, conclusion };
    assert.equal(classify({ ...f.payload, workflow_run: r }).conclusion, conclusion);
  }
  const e = classify(f.payload);
  assert.equal(current(e, { ...f.fast, run_attempt: 3 }, f.pr), false);
  assert.equal(current(e, { ...f.fast, status: "in_progress" }, f.pr), false);
  assert.equal(current(e, f.fast, { ...f.pr, state: "closed" }), false);
  assert.equal(current(e, f.fast, { ...f.pr, head: { ...f.pr.head, sha: base } }), false);
});
test("canonical fingerprint is order-independent and changes for reruns and failures", () => {
  const f = fixture();
  const key = catalogFingerprint([f.fast, f.lab]);
  assert.equal(key, catalogFingerprint([f.lab, f.fast]));
  assert.notEqual(key, catalogFingerprint([{ ...f.fast, run_attempt: 3 }, f.lab]));
  assert.notEqual(key, catalogFingerprint([{ ...f.fast, conclusion: "cancelled" }, f.lab]));
  assert.throws(() => catalogFingerprint([f.fast, f.fast]));
});
function replay(f, { stale = false, change = false, latePR = false, duplicateJob = false, fail = false } = {}) {
  let catalogReads = 0,
    prReads = 0,
    checks = 0;
  const api = route => {
    if (route === "") return f.identity;
    if (route === "pulls/7")
      return ++prReads >= 3 && latePR ? { ...f.pr, labels: [{ name: "full-ci-required" }] } : f.pr;
    if (route === "actions/runs/10") return stale ? { ...f.fast, run_attempt: 3 } : f.fast;
    if (route.startsWith("pulls/7/files")) return [[{ filename: "services/auth.js" }]];
    if (route.startsWith("actions/workflows/ci.yml/runs")) {
      const rows = [
        ++catalogReads > 1 && change ? { ...f.fast, run_attempt: 3, status: "in_progress", conclusion: null } : f.fast
      ];
      return [{ total_count: rows.length, workflow_runs: rows }];
    }
    if (route.startsWith("actions/workflows/quangpro-lab-ci.yml/runs"))
      return [{ total_count: 1, workflow_runs: [f.lab] }];
    if (route.startsWith("actions/runs?")) return [{ total_count: 2, workflow_runs: [f.fast, f.lab] }];
    if (route.includes("/attempts/2/jobs")) {
      const jobs = route.includes("/10/") ? f.fastJobs : f.labJobs;
      return [{ total_count: jobs.length + (duplicateJob ? 1 : 0), jobs: duplicateJob ? [...jobs, jobs[0]] : jobs }];
    }
    throw Error("unexpected fixture route " + route);
  };
  const result = run({
    env: { REPO: f.identity.full_name, GITHUB_EVENT_NAME: "workflow_run", CI_SHADOW_EVENT: "true" },
    payload: f.payload,
    apiOverride: api,
    requiredCheck: () => {
      checks++;
      return fail ? 2 : 0;
    }
  });
  return { result, checks };
}
test("event replay evaluates current evidence and produces stable event and evidence identities", () => {
  const f = fixture(),
    a = replay(f),
    b = replay(f);
  assert.equal(a.result.ready, true);
  assert.equal(a.checks, 1);
  assert.equal(a.result.event_key, b.result.event_key);
  assert.equal(a.result.evidence_fingerprint, b.result.evidence_fingerprint);
});
test("stale event is rejected before expensive evaluation", () => {
  const { result, checks } = replay(fixture(), { stale: true });
  assert.equal(result.ready, false);
  assert.deepEqual(result.reasons, ["stale_event"]);
  assert.equal(checks, 0);
});
test("final fence rejects changed catalog, PR labels, and missing required suites", () => {
  for (const [patch, reason] of [
    [{ change: true }, "run_catalog_changed"],
    [{ latePR: true }, "pr_changed"],
    [{ fail: true }, "required_feature_suites"]
  ]) {
    const { result } = replay(fixture(), patch);
    assert.equal(result.ready, false);
    assert.ok(result.reasons.includes(reason));
  }
  assert.throws(() => replay(fixture(), { duplicateJob: true }), /job catalog incomplete/);
});
