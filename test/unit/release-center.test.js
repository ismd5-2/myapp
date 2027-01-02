"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync, execFileSync } = require("node:child_process");
const rules = require("../../services/releasePolicy");
const center = require("../../services/releaseCenter");
const a = "a".repeat(40),
  b = "b".repeat(40),
  now = Date.parse("2026-12-18T19:20:00Z");
const candidate = {
  current: { sha: a, version: "1.2.3" },
  latest: { sha: b, version: "1.2.4" },
  ci: { verified: true, sha: b },
  canFastForward: true,
  dispatchDelegated: true,
  updateAvailable: true,
  release: {
    state: "UPDATE_AVAILABLE",
    remoteSha: b,
    runtime: { state: "VERIFIED", deployedSha: a },
    analysis: { complete: true, targetSha: b, baselineSha: a, groups: { backend: 2, version: 2 }, fileCount: 4 }
  }
};
const state = { capacity: true, online: 10, firstSeen: now - 60000 };
const policy = rules.policy({ mode: "patch" });
test("release policy is opt-in, strictly typed and does not accept unknown fields", () => {
  assert.equal(rules.defaults.mode, "workflow");
  assert.equal(rules.defaults.autoRollback, false);
  for (const value of [
    null,
    [],
    { autoRollback: "true" },
    { mode: "all" },
    { samples: -1 },
    { seconds: 3601 },
    { watch: 29 },
    { skip: "x" },
    { blackouts: "2026-02-30" },
    { days: "1238" },
    { zone: "Mars" },
    { start: "30:12" },
    { command: "test" }
  ])
    assert.throws(() => rules.policy(value));
});
test("Vietnam local weekdays, overnight window, end boundary, blackout and equal times", () => {
  const p = rules.policy({ start: "23:30", end: "03:00", days: "5" });
  assert.ok(rules.windowOpen(p, now));
  assert.ok(!rules.windowOpen({ ...p, blackouts: "2026-12-19" }, now));
  assert.ok(!rules.windowOpen({ ...p, days: "6" }, now));
  assert.ok(!rules.windowOpen(p, Date.parse("2026-12-18T20:00:00Z")));
  assert.ok(rules.windowOpen({ ...p, days: "6", start: p.end }, now));
});
test("exact patch requires delegation, CI, capacity, fresh source, matching runtime and low risk", () => {
  const check = (data = {}, context = {}, p = {}) =>
    rules.checkDispatch({ ...policy, ...p }, { ...candidate, ...data }, { ...state, ...context }, now);
  assert.equal(check(), "ready");
  assert.equal(check({ dispatchDelegated: false }), "workflow");
  assert.equal(check({ ci: { verified: true, sha: a } }), "ci");
  assert.equal(check({ latest: { sha: b, version: "1.3.0" } }), "notPatch");
  assert.equal(check({ latest: { sha: b, version: "1.3.0" } }, {}, { mode: "scheduled" }), "ready");
  assert.equal(check({ current: { sha: b } }), "unverified");
  for (const key of ["dependencies", "migration", "infrastructure"]) {
    const release = structuredClone(candidate.release);
    release.analysis.groups = { [key]: 4 };
    assert.equal(check({ release }), "review");
  }
  assert.equal(check({}, { online: 11 }), "users");
  assert.equal(check({}, { firstSeen: now - 86400000 }), "expired");
  assert.equal(check({}, { locked: b }), "locked");
  assert.equal(check({}, { requested: b }), "locked");
  assert.equal(check({}, {}, { skip: "1.2.4" }), "locked");
  assert.equal(check({}, { capacity: false }), "busy");
  assert.equal(check({}, { busy: true }), "busy");
  assert.equal(check({}, {}, { days: "2" }), "outside");
});
test("monitor needs sustained breaches or enough requests and cannot clear a bad version", () => {
  const run = { end: now, key: "2-1" };
  const normal = { ready: true, worker: true, cpu: 13, ram: 42, errors: 0, requests: 100, baseline: 200, p95: 250 };
  const sample = (prior, input = {}, time = now) => center.nextWatch(prior, run, policy, { ...normal, ...input }, time);
  for (const [reason, signals] of [
    ["worker", { worker: false }],
    ["readiness", { ready: false }],
    ["resources", { ram: 91 }]
  ]) {
    let m = sample(null, signals);
    assert.equal(sample(m, signals).status, "watching");
    assert.equal(sample(m, signals).reason, reason);
    assert.equal(sample(m).status, "review");
  }
  assert.equal(sample(null, { requests: 49, errors: 10 }).status, "watching");
  assert.equal(sample(null, { errors: 2 }).status, "watching");
  assert.equal(sample(null, { errors: 3 }).reason, "errors");
  assert.equal(sample(null, { p95: 301 }).reason, "latency");
  assert.equal(sample(sample(null), {}, now + 610000).status, "review");
  let stable = sample(null);
  for (let t = 30000; t <= 630000; t += 30000) stable = sample(stable, {}, now + t);
  assert.equal(stable.status, "stable");
  assert.equal(rules.incident(policy, { restarts: 3 }), "restarts");
});
test("journal aggregates only bound attempts and numeric metrics, with no credentials", () => {
  const run = {
    sha: b,
    runId: 2,
    attempt: 1,
    startedAt: new Date(now - 50000).toISOString(),
    host: { baselineSha: a },
    status: "completed",
    assessment: { bound: true, eligibleHistory: true, status: "success", observedAt: new Date(now).toISOString() },
    journal: [
      { phase: "start_app", at: new Date(now - 31000).toISOString() },
      { phase: "start_manager", at: new Date(now - 2000).toISOString() },
      { metrics: { peakCpu: 72, peakRam: "secret", authorization: "secret", downtimeMs: 0 } },
      { buildStep: 1, status: "cached" },
      { buildStep: 2, status: "done" }
    ]
  };
  const rows = center.mergeHistory({ runs: [run, { ...run, assessment: { bound: false } }] }, {});
  assert.equal(rows.length, 1);
  assert.equal(rows[0].stages.start_app, 29000);
  assert.equal(JSON.stringify(rows).includes("secret"), false);
  const stats = rules.summary(rows);
  assert.equal(stats.cache, 50);
  assert.equal(stats.eta, 50000);
  assert.equal(stats.downtime, 0);
  assert.equal(rules.summary([]).downtime, null);
  assert.equal(rules.summary([]).success, null);
  assert.equal(
    rules.summary([{ ...rows[0], success: false, rollback: true, metrics: { recoveryMs: 22000 } }]).mttr,
    22000
  );
});
test(
  "traffic sample gate ignores no missing cohort, readiness drift, error or latency regression",
  { skip: spawnSync("php", ["--version"]).status !== 0 },
  () => {
    const result = execFileSync(
      "php",
      [
        "-r",
        String.raw`require "scripts/vps-primary-agent.php";
 $normal=["greenRequests"=>100,"greenErrors"=>0,"blueRequests"=>100,"blueErrors"=>0,"blueP95"=>0.20,"greenP95"=>0.21];
 $results=[];
 foreach([[],["greenRequests"=>19],["blueRequests"=>19],["greenErrors"=>3],["greenP95"=>0.5]] as $changes){
 try {vpCheckTraffic($changes+$normal,20,true);$results[]="ok";}catch(Throwable $e){$results[]=$e->getMessage();}
 }
 $results[]=vpBlueReady(["primary"=>["ready"=>true]],str_repeat("a",40));
 $results[]=vpBlueReady(["blue"=>["ready"=>true,"sha"=>str_repeat("b",40)]],str_repeat("a",40));
 echo json_encode($results);`
      ],
      { encoding: "utf8" }
    );
    assert.deepEqual(JSON.parse(result), [
      "ok",
      "canary_sample_required",
      "canary_sample_required",
      "canary_regression",
      "canary_regression",
      false,
      false
    ]);
  }
);
test("both dictionaries cover the policy and all public events", () => {
  for (const lang of ["vi", "en"]) {
    const labels = require("../../locales/" + lang + ".json").release_center;
    for (const k of [
      ...Object.keys(rules.defaults),
      ..."available scheduled deployed starting failed restored review rollback".split(" ").map(x => "event_" + x)
    ])
      assert.ok(labels[k], k);
  }
});

test("a fleet checkpoint requires every expected, live, same-version writer including primary", () => {
  const { membership } = require("../../services/releaseCheckpoint");
  const peer = "c".repeat(24);
  const primary = { nodeId: "primary:one", sourceSha: a, environment: "production", _id: "1" };
  const other = { ...primary, nodeId: peer, _id: "2" };
  const check = nodes => membership(nodes, [peer], a, primary.nodeId);
  assert.deepEqual(check([other, primary]), ["1", "2"]);
  for (const nodes of [
    [primary],
    [primary, primary],
    [primary, { ...other, sourceSha: b }],
    [primary, { ...other, draining: true }],
    [other, primary, { ...other, nodeId: "unknown" }]
  ])
    assert.throws(() => check(nodes));
});
test("freshness loss and replacement attempts cannot authorize a replay", () => {
  const report = { key: "23-2", end: now };
  const old = { key: "23-1", status: "stable", until: now + 30000 };
  const signals = { ready: true, worker: true, requests: 0, cpu: 5, ram: 25 };
  const next = center.nextWatch(old, report, policy, signals, now);
  assert.equal(next.status, "watching");
  assert.equal(center.nextWatch(next, report, policy, signals, now + 125000).status, "review");
});

test("monitor observations cannot certify GitHub or cross repository and deployment boundaries", () => {
  const { describe } = require("../../services/releaseAssessment");
  const source = { repository: "sample-team/widget", repositoryId: 123 };
  const recovery = {
    ...source,
    runId: 124,
    attempt: 2,
    transaction: "b".repeat(32),
    phase: "rolled_back",
    baselineSha: a,
    targetSha: b,
    observedAt: new Date().toISOString()
  };
  const runs = [{ ...source, runId: 124, attempt: 2, sha: b, status: "completed", conclusion: "failure" }];
  const state = describe({ ...source, runs, recovery });
  assert.equal(state.recovery.stale, false);
  assert.equal(state.runs[0].assessment.eligibleHistory, false);
  assert.equal(state.runs[0].assessment.activation, "unverified");
  for (const invalid of [{ repository: "other/team" }, { repositoryId: 999 }, { targetSha: a }, { attempt: "2" }])
    assert.equal(describe({ ...source, runs, recovery: { ...recovery, ...invalid } }).recovery, undefined);
  const missed = describe({ ...source, runs, recovery: { ...recovery, observedAt: new Date(0).toISOString() } });
  assert.equal(missed.recovery.alert, true);
  assert.equal(missed.recovery.stale, true);
});

test("recovery panel uses localized text, keeps serving and queued commits distinct and clears stale alerts", () => {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const make = () => ({
    append(...items) {
      this.children.push(...items);
    },
    replaceChildren() {
      this.children = [];
    },
    setAttribute(key, value) {
      this[key] = value;
    },
    children: []
  });
  const flatten = element => [element.textContent, ...element.children.map(flatten)].join(" ");
  for (const lang of ["vi", "en"]) {
    const strings = require("../../locales/" + lang + ".json");
    const context = {
      window: {},
      document: { createElement: make },
      App: { t: key => key.split(".").reduce((v, k) => v[k], strings) }
    };
    vm.runInNewContext(
      fs.readFileSync(require.resolve("../../admin-assets/js/admin-release-progress.js"), "utf8"),
      context
    );
    const panel = make(),
      render = context.window.AdminReleaseProgress.sourceRecovery;
    const event = {
      runId: 124,
      attempt: 2,
      attempts: 1,
      mode: "queue",
      phase: "waiting_ci",
      baselineSha: a,
      targetSha: b,
      pendingSha: "c".repeat(40),
      nextCheck: "later",
      failure: "main_sha_changed",
      alert: true
    };
    render(panel, event, a, String);
    assert.equal(panel.role, "alert");
    assert.equal(panel.hidden, false);
    const text = flatten(panel);
    for (const field of [strings.source_recovery.waiting_ci, "aaaaaaaa", "bbbbbbbb", "cccccccc", "1 / 2", "later"])
      assert.ok(text.includes(field), field);
    render(panel, null, a, String);
    assert.equal(panel.hidden, true);
    assert.equal(panel.children.length, 0);
  }
});
