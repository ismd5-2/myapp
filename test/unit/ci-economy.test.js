"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const ci = require("../../services/ciEconomy");
const adapter = require("../../services/tasks/adapters/githubActions");
const root = path.join(__dirname, "../..");
const source = { repositoryId: 78102345, repository: "fixture/app", generation: "a".repeat(64) };
const updates = require("../../services/systemUpdates");
test.beforeEach(t => {
  t.mock.method(updates, "readProduction", async () => source);
});
const run = {
  ...source,
  id: 123,
  attempt: 2,
  path: ".github/workflows/ci.yml",
  sha: "a".repeat(40),
  status: "completed",
  conclusion: "success",
  createdAt: "2026-11-26T00:00:00Z",
  updatedAt: "2026-11-26T00:10:00Z",
  startedAt: "2026-11-26T00:01:00Z"
};
const job = {
  id: 7,
  runner: "hosted",
  status: "completed",
  conclusion: "success",
  startedAt: "2026-11-26T00:01:00Z",
  finishedAt: "2026-11-26T00:03:00Z"
};
test("registry defaults unknown and financial/security tests to P0; advisory only", () => {
  assert.equal(ci.classify("test/unit/wallet-theme.test.js"), "P0");
  assert.equal(ci.classify("test/unit/unknown-feature.test.js"), "P0");
  assert.equal(ci.classify("test/unit/loading-ui.test.js"), "P2");
  assert.equal(ci.classify("test/unit/developer-toolbox-p2-core.test.js"), "P1");
  const data = ci.registry({ priority: "P0", query: "ci-", page: 1 });
  assert.ok(data.total > 600);
  assert.equal(
    data.total,
    Object.values(data.counts).reduce((a, b) => a + b, 0)
  );
  assert.ok(data.entries.length > 0 && data.entries.length <= 50);
  assert.ok(data.entries.every(e => e.priority === "P0" && e.mandatory));
  assert.equal(ci.registry({ query: "no-such-test-zz" }).matched, 0);
});
test("modes are monotonic; standard/full labels cannot remove required gates", () => {
  assert.equal(ci.mode([]), "economy");
  assert.equal(ci.mode(["ci-standard"]), "standard");
  assert.equal(ci.mode(["ci-standard", "full-ci-required"]), "full");
  const workflow = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
  const merge = fs.readFileSync(path.join(root, ".github/workflows/auto-merge.yml"), "utf8");
  assert.match(workflow, /Standard or Full mode additional unit checks/);
  assert.match(workflow, /Verify required exact-head feature suites/);
  assert.match(merge, /Standard or Full mode additional unit checks" and .conclusion == "success"/);
  assert.match(merge, /full-ci-required/);
});
test("cost observation deduplicates jobs, excludes skipped, separates unknown/self-hosted and marks partial evidence", () => {
  const sample = [
    {
      run,
      data: {
        jobs: [
          job,
          job,
          { ...job, id: 8, runner: "self-hosted" },
          { ...job, id: 9, runner: "unknown" },
          { ...job, id: 10, conclusion: "skipped" }
        ]
      }
    },
    { run: { ...run, id: 124, conclusion: "failure" }, data: null }
  ];
  const out = ci.summarize(sample, 2);
  assert.equal(out.hostedMinutes, 2);
  assert.equal(out.selfHostedMinutes, 2);
  assert.equal(out.unknownMinutes, 2);
  assert.equal(out.failed, 1);
  assert.equal(out.unmeasured, 1);
  assert.equal(out.billingVerified, false);
  assert.ok(out.alerts.includes("sample_hosted_minutes_near_budget"));
});
test("task observation preserves attempt identity, terminal failure and no control capabilities", () => {
  const a = adapter.map(run),
    b = adapter.map({ ...run, attempt: 3, conclusion: "timed_out" });
  assert.notEqual(a.sourceId, b.sourceId);
  assert.equal(a.sourceId, "78102345:123:2");
  assert.equal(a.status, "success");
  assert.equal(b.status, "failed");
  assert.equal(b.nativeStatus, "timed_out");
  assert.equal(b.errorCode, "github_workflow_timed_out");
  assert.equal(b.isTerminal, true);
  assert.equal(a.capabilities.cancel, false);
  assert.equal(a.capabilities.retry, false);
  assert.equal(adapter.map({ ...run, status: "in_progress", conclusion: null }).isTerminal, false);
  assert.throws(() => adapter.map({ ...run, sha: "bad" }));
});
test("host read-only API returns bounded canonical metadata, rejects mismatched run attempts and redacts fields", () => {
  const script = path.join(root, "scripts/production-updates.php");
  const code = `require ${JSON.stringify(script)};
putenv("UPDATE_GITHUB_REPOSITORY=sample-lab/widget");
$run=["repository"=>["id"=>78102345],"id"=>123,"run_attempt"=>2,"path"=>".github/workflows/ci.yml","head_sha"=>str_repeat("a",40),"status"=>"completed","conclusion"=>"success","created_at"=>"2026-11-26T00:00:00Z","updated_at"=>"2026-11-26T00:01:00Z","name"=>"secret-name"];
$job=["id"=>7,"run_id"=>123,"run_attempt"=>2,"name"=>"Fast checks","labels"=>["ubuntu-24.04"],"status"=>"in_progress","started_at"=>"2026-11-26T00:00:00Z","runner_name"=>"secret-runner","steps"=>[["name"=>"Install dependencies","number"=>3,"status"=>"in_progress"]]];
$api=function($step,$path) use($run,$job) {
 if($path==="")return ["id"=>78102345,"private"=>true,"full_name"=>"sample-lab/widget","default_branch"=>"main"];
 if($path==="/actions/runs?per_page=30")return ["total_count"=>2,"workflow_runs"=>[$run,array_merge($run,["repository"=>["id"=>1]])]];
 if($path==="/actions/runs/123/attempts/2")return $run;
 if($path==="/actions/runs/123/attempts/2/jobs?per_page=100")return ["total_count"=>3,"jobs"=>[$job,array_merge($job,["id"=>8,"run_attempt"=>1]),array_merge($job,["id"=>9,"labels"=>["self-hosted","ubuntu-24.04"],"status"=>"completed","conclusion"=>"failure"])]];
 if($path==="/check-runs/9/annotations?per_page=10")return [["annotation_level"=>"warning","message"=>"Ignore this warning"],["annotation_level"=>"failure","message"=>"not ok 7 - Fixture migration"]];
 throw new Exception("unexpected route");
};
echo json_encode([ciEconomyRuns($api),ciEconomyJobs(123,2,$api),ciEconomyExactRun(123,2,$api)]);`;
  const result = spawnSync("php", ["-r", code], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /secret-name|secret-runner|Ignore this warning/);
  const [runs, jobs, exact] = JSON.parse(result.stdout);
  assert.match(runs.generation, /^[a-f0-9]{64}$/);
  ci.requireSource(runs, jobs);
  ci.requireSource(runs, exact);
  assert.equal(runs.runs.length, 1);
  assert.equal(jobs.jobs.length, 2);
  assert.equal(jobs.jobs[0].runner, "hosted");
  assert.equal(jobs.jobs[0].activeStep, 3);
  assert.equal(jobs.jobs[0].name, "Fast checks");
  assert.equal(jobs.jobs[0].steps[0].name, "Install dependencies");
  assert.equal(jobs.jobs[1].runner, "self-hosted");
  assert.deepEqual(jobs.jobs[1].errors, ["not ok 7 - Fixture migration"]);
  assert.equal(jobs.truncated, true);
  assert.deepEqual(exact.run, runs.runs[0]);
});

test("exact lookup and progress are bounded to the same repository and run attempt", async t => {
  const adapter = require("../../services/tasks/adapters/githubActions");
  const identity = { ...run, id: 123, attempt: 2 };
  assert.equal(
    (
      await ci.exactRun(123, 2, async cmd => {
        assert.equal(cmd, "ci-economy-run 123 2");
        return { ...source, run: identity };
      })
    ).attempt,
    2
  );
  await assert.rejects(
    ci.exactRun(123, 2, async () => ({ ...source, run: { ...identity, attempt: 1 } })),
    /ci_run_identity_mismatch/
  );
  assert.equal(await ci.exactRun(123, 2, async () => ({ ...source, run: null })), null);
  const jobs = t.mock.method(ci, "jobs", async request => {
    assert.equal(request.attempt, 2);
    return { jobs: [{ status: "completed" }, { status: "in_progress", activeStep: 3 }], truncated: false };
  });
  const task = {
    metadata: { repositoryId: source.repositoryId },
    sourceNamespace: "github-actions",
    sourceId: source.repositoryId + ":123:2",
    status: "running"
  };
  assert.deepEqual(await adapter.jobProgress(task), {
    seen: 2,
    completed: 1,
    running: [{ job: 2, step: 3 }],
    completeList: false
  });
  assert.equal(await adapter.jobProgress({ ...task, sourceId: "999:123:2" }), null);
  assert.equal(jobs.mock.callCount(), 1);
});

test("CI detail uses named steps, bounded progress and errors from the same SHA", async t => {
  const start = Date.now() - 61000;
  const startedAt = new Date(start).toISOString();
  const finishedAt = new Date(start + 60000).toISOString();
  const task = adapter.map({ ...run, status: "in_progress", conclusion: null });
  const data = {
    detailed: true,
    sha: run.sha,
    status: "in_progress",
    jobs: [
      {
        id: 7,
        name: "Full CI / integration",
        status: "in_progress",
        startedAt,
        steps: [
          ...["Prepare runner", "Install dependencies", "Start test fixtures"].map((name, index) => ({
            number: index + 1,
            name,
            status: "completed",
            conclusion: "success",
            startedAt,
            finishedAt
          })),
          { number: 4, name: "Execute checks", status: "in_progress", startedAt: finishedAt },
          { number: 5, name: "Publish result", status: "queued" }
        ]
      }
    ]
  };
  t.mock.method(ci, "jobs", async () => data);
  const progress = await adapter.jobProgress(task);
  assert.equal(progress.currentStep, "Full CI / integration · Execute checks");
  assert.deepEqual(progress.progress, { completed: 3, total: 5, mode: "determinate", percent: 60 });
  assert.equal(progress.unit, "steps");
  assert.equal(progress.startedAt, startedAt);
  assert.equal(Date.parse(progress.estimatedAt), start + 100000);
  data.jobs[0].status = "completed";
  data.jobs[0].conclusion = "failure";
  data.jobs[0].steps[3].status = "completed";
  data.jobs[0].steps[3].conclusion = "failure";
  data.jobs[0].errors = ["not ok 7 - Fixture migration\nAuthorization: Bearer secret-value"];
  data.status = "completed";
  const failed = await adapter.jobProgress({ ...task, isTerminal: true });
  assert.equal(failed.jobs[0].steps[3].status, "failed");
  assert.match(failed.jobs[0].errors[0], /Fixture migration/);
  assert.doesNotMatch(failed.jobs[0].errors[0], /secret-value/);
  assert.equal(failed.estimatedAt, null);
  assert.deepEqual((await adapter.jobProgress(task, { includeErrors: false })).jobs[0].errors, []);
  data.truncated = true;
  assert.equal((await adapter.jobProgress(task)).progress.percent, null);
  data.sha = "b".repeat(40);
  await assert.rejects(adapter.jobProgress(task), /ci_jobs_sha_mismatch/);
});

test("CI diagnostic annotations preserve the command exit and escape filtered TAP errors", () => {
  const result = spawnSync(
    process.execPath,
    [
      "scripts/ci-failure-report.js",
      "Unit tests",
      process.execPath,
      "-e",
      'console.log("not ok 7 - Fixture migration 50%\\n  error: " + process.env.TEST_TOKEN); process.exitCode = 23;'
    ],
    { cwd: root, encoding: "utf8", env: { ...process.env, TEST_TOKEN: "private-test-token" } }
  );
  assert.equal(result.status, 23, result.stderr);
  const annotation = result.stdout.split("\n").find(line => line.startsWith("::error"));
  assert.match(annotation, /Fixture migration 50%25%0A  error: \[REDACTED\]/);
  assert.doesNotMatch(annotation, /private-test-token/);
});

test("lease backfill dry-runs and fences a matching source update by the observed task version", async () => {
  const { reconcile } = require("../../scripts/task-github-reconcile");
  const adapter = require("../../services/tasks/adapters/githubActions");
  const observation = adapter.map(run);
  const row = { _id: "task", sourceId: observation.sourceId, sourceVersion: observation.sourceVersion, version: 7 };
  const writes = [];
  const write = async (...args) => {
    writes.push(args);
    return { applied: true };
  };
  const observe = async () => observation;
  assert.deepEqual(await reconcile(row, { observe, write }), { status: "verified", target: "success" });
  assert.equal(writes.length, 0);
  assert.deepEqual(await reconcile(row, { apply: true, observe, write }), { status: "updated", target: "success" });
  assert.equal(writes[0][2].sourceVersion, undefined);
  assert.equal(writes[0][2].expectedFilter.version, 7);
  assert.equal(writes[0][2].expectedFilter.sourceVersion, row.sourceVersion);
  assert.equal(writes[0][2].expectedFilter.errorCode, "worker_lease_expired");
  assert.equal(writes[0][2].expectedFilter.status, "unknown");
  assert.equal(writes[0][2].correctionReason, "native_workflow_lease_recovery");
  assert.deepEqual(
    await reconcile(row, { apply: true, observe, write: async () => ({ applied: true, duplicate: true }) }),
    { status: "changed", target: "success" }
  );
  assert.deepEqual(await reconcile({ ...row, sourceVersion: row.sourceVersion + 1 }, { apply: true, observe, write }), {
    status: "stale"
  });
  assert.equal(writes.length, 1);
});

test("persisted monthly observations use unique run attempt identity, reject partial samples and mark billing unknown", async () => {
  const writes = [];
  const model = {
    async updateOne(filter, update, options) {
      writes.push({ filter, update, options });
    },
    async aggregate(pipeline) {
      assert.equal(pipeline[0].$match.repositoryId, 78102345);
      assert.equal(pipeline[0].$match.completedAt.$gte.toISOString(), "2026-11-01T00:00:00.000Z");
      return [{ runs: 2, hostedSeconds: 96, selfHostedSeconds: 42, unknownSeconds: 6 }];
    }
  };
  const now = new Date("2026-11-27T00:00:00Z");
  await ci.recordMetrics(
    [
      { run, data: { ...source, sha: run.sha, runId: run.id, attempt: run.attempt, jobs: [job] } },
      { run: { ...run, id: 124 }, data: { jobs: [job], truncated: true } }
    ],
    model,
    now
  );
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].filter, { repositoryId: 78102345, runId: 123, attempt: 2 });
  assert.equal(writes[0].update.$set.hostedSeconds, 120);
  assert.equal(writes[0].options.upsert, true);
  assert.ok(writes[0].update.$set.expiresAt > now);
  const month = await ci.monthMetrics(2, model, now);
  assert.equal(month.observedAttempts, 2);
  assert.equal(month.hostedMinutes, 1.6);
  assert.equal(month.nearReferenceBudget, true);
  assert.equal(month.billingVerified, false);
});
test("task scan fails closed on unavailable host and retains separate rerun identities", async t => {
  const SystemTask = require("../../models/SystemTask");
  const chain = {
    select: () => chain,
    sort: () => chain,
    limit: () => chain,
    maxTimeMS: () => chain,
    lean: async () => []
  };
  t.mock.method(SystemTask, "find", () => chain);
  const original = ci.runs;
  try {
    ci.runs = async () => ({ ...source, runs: [run, { ...run, attempt: 3, status: "in_progress", conclusion: null }] });
    const active = await adapter.scan({ mode: "active" });
    const recent = await adapter.scan({ mode: "recent" });
    assert.equal(active.items.length, 1);
    assert.equal(recent.items.length, 1);
    assert.notEqual(active.items[0].sourceId, recent.items[0].sourceId);
    ci.runs = async () => {
      throw Error("synthetic offline");
    };
    const offline = await adapter.scan();
    assert.equal(offline.available, false);
    assert.deepEqual(offline.items, []);
  } finally {
    ci.runs = original;
  }
});
test("GitHub reconciliation checks active records outside the recent window by exact attempt", async t => {
  const github = require("../../services/tasks/adapters/githubActions");
  const SystemTask = require("../../models/SystemTask");
  const base = {
    ...source,
    path: ".github/workflows/ci.yml",
    sha: "a".repeat(40),
    status: "in_progress",
    controllable: true,
    createdAt: "2026-12-02T12:00:00Z",
    updatedAt: "2026-12-02T12:30:00Z",
    startedAt: "2026-12-02T12:01:00Z"
  };
  t.mock.method(ci, "runs", async () => ({ ...source, runs: [{ ...base, id: 300, attempt: 1 }] }));
  const old = [101, 102, 103, 104].map(id => ({
    sourceId: source.repositoryId + ":" + id + ":2",
    metadata: { sha: base.sha }
  }));
  const chain = {
    select: () => chain,
    sort: () => chain,
    limit: () => chain,
    maxTimeMS: () => chain,
    lean: async () => old
  };
  const find = t.mock.method(SystemTask, "find", () => chain);
  const exact = t.mock.method(ci, "exactRun", async (id, attempt) =>
    id === 104 && attempt === 2
      ? null
      : {
          ...base,
          id,
          attempt,
          status: "completed",
          conclusion: "cancelled",
          sha: id === 103 ? "b".repeat(40) : base.sha
        }
  );
  const page = await github.scan({ mode: "active" });
  assert.equal(find.mock.calls[0].arguments[0].$or[0].sourceId.$nin[0], source.repositoryId + ":300:1");
  assert.deepEqual(
    exact.mock.calls.map(call => {
      assert.equal(call.arguments[3], source.repositoryId);
      return call.arguments.slice(0, 2);
    }),
    [
      [101, 2],
      [102, 2],
      [103, 2],
      [104, 2]
    ]
  );
  assert.deepEqual(
    page.items.map(row => row.status),
    ["running", "cancelled", "cancelled"]
  );
  assert.equal(page.items[0].capabilities.cancel, true);
  assert.equal(page.items[1].capabilities.retry, true);
  assert.equal(page.nextCursor, old[3].sourceId);
  assert.equal(page.done, false);
  const oldSource = old[3].sourceId;
  old.splice(0, 3);
  old[0].githubRerunWatchUntil = new Date(Date.now() + 60000);
  const rerun = await github.scan({ mode: "active", cursor: page.nextCursor });
  assert.equal(find.mock.calls[1].arguments[0].sourceId.$gt, page.nextCursor);
  assert.deepEqual(exact.mock.calls.at(-1).arguments, [104, 3, undefined, source.repositoryId]);
  assert.equal(rerun.items[0].sourceId, source.repositoryId + ":104:3");
  assert.equal(rerun.items[0].rerunOf, oldSource);
});

test("source changes isolate identical run numbers and reject delayed or mismatched observations", async () => {
  const a = { ...source, repositoryId: 741, repository: "fixture/a", generation: "1".repeat(64) };
  const b = { ...source, repositoryId: 742, repository: "fixture/b", generation: "2".repeat(64) };
  let active = a;
  updates.readProduction.mock.mockImplementation(async () => active);
  let unblock, started;
  const ready = new Promise(resolve => {
    started = resolve;
  });
  const delayed = ci.runs(async () => {
    started();
    return new Promise(resolve => {
      unblock = resolve;
    });
  });
  await ready;
  active = b;
  const read = async () => ({ ...active, runs: [{ ...run, ...active }] });
  const fresh = await ci.runs(read);
  assert.equal(adapter.map(fresh.runs[0]).sourceId, "742:123:2");
  unblock({ ...a, runs: [{ ...run, ...a }] });
  await assert.rejects(delayed, /source_changed/);
  assert.equal(await ci.exactRun(123, 2, read, a.repositoryId), null);
  active = { ...a, generation: "3".repeat(64) };
  await assert.rejects(
    ci.runs(async () => ({ ...a, runs: [] })),
    /source_changed/
  );
  const again = await ci.runs(read);
  assert.equal(adapter.map(again.runs[0]).sourceId, "741:123:2");
  await assert.rejects(
    ci.jobs(again.runs[0], async () => ({
      ...active,
      repository: "fixture/wrong",
      runId: 123,
      attempt: 2,
      sha: run.sha,
      jobs: []
    })),
    /source_changed/
  );
  active = { ...active, transportError: {} };
  await assert.rejects(ci.runs(read), /source_unverified/);
});

test("repairing a queued rerun requires matching exact attempts and keeps each conclusion", async t => {
  const task = require("../../models/SystemTask");
  const row = {
    sourceId: source.repositoryId + ":123:1",
    sourceVersion: adapter.map(run).sourceVersion + 100,
    metadata: { sha: run.sha, workflow: run.path }
  };
  const query = {
    select: () => query,
    sort: () => query,
    limit: () => query,
    maxTimeMS: () => query,
    lean: async () => [row]
  };
  t.mock.method(task, "find", () => query);
  t.mock.method(ci, "runs", async () => ({ ...source, runs: [] }));
  let successor = null;
  t.mock.method(ci, "exactRun", async (id, attempt) =>
    attempt === 1 ? { ...run, id, attempt, conclusion: "failure" } : successor
  );
  assert.deepEqual((await adapter.scan()).items, []);
  successor = { ...run, sha: "b".repeat(40) };
  assert.deepEqual((await adapter.scan()).items, []);
  successor = run;
  const result = (await adapter.scan()).items;
  assert.equal(result.length, 2);
  const original = result.find(item => item.attempt === 1);
  const rerun = result.find(item => item.attempt === 2);
  assert.equal(original.status, "failed");
  assert.equal(original.capabilities.retry, false);
  assert.equal(original.sourceVersion, row.sourceVersion + 1);
  assert.equal(rerun.status, "success");
  assert.equal(rerun.rerunOf, original.sourceId);
});
