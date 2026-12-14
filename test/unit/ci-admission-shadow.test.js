"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { evaluate, admissionProof } = require("../../scripts/ci-admission-shadow.cjs");
const sha = "a".repeat(40),
  base = "b".repeat(40),
  repo = "sample-lab/widget";
function fixture() {
  const pr = {
    number: 7,
    state: "open",
    draft: false,
    base: { ref: "main", sha: base, repo: { id: 78102345 } },
    head: { sha, ref: "feature", repo: { full_name: repo, id: 78102345, private: true } },
    user: { login: "sample-lab", id: 540990 },
    labels: []
  };
  const fast = {
    id: 10,
    run_attempt: 2,
    status: "completed",
    conclusion: "success",
    path: ".github/workflows/ci.yml",
    event: "pull_request",
    head_sha: sha,
    head_branch: "feature"
  };
  const lab = { ...fast, id: 20, path: ".github/workflows/quangpro-lab-ci.yml", display_title: "Lab CI " + sha };
  const job = (r, name, steps) => ({
    run_id: r.id,
    run_attempt: r.run_attempt,
    name,
    status: "completed",
    conclusion: "success",
    steps: steps.map(name => ({ name, conclusion: "success" }))
  });
  const fastJobs = [
    job(fast, "Fast checks", [
      "Run targeted PR checks",
      "Verify checked-in Test Registry",
      "Verify required exact-head feature suites",
      "Standard or Full mode additional unit checks"
    ]),
    job(fast, "Native contract tests", ["Run native Kotlin contract and TLS tests"]),
    job(fast, "AI Assistant / Assistant integration and browser", [
      "Assistant unit and real HTTP MongoDB contracts",
      "Actual Admin browser vi en light dark 320 390 1280"
    ])
  ];
  const labJobs = [
    job(lab, "Quangpro system validation", [
      "Verify exact PR head and normalize tracked file modes",
      "Unit and static checks",
      "Verify dedicated disposable MongoDB replica set",
      "Database-transfer unit and MongoDB integration",
      "Database-transfer real Chromium regression"
    ])
  ];
  return {
    repo,
    identity: { id: 78102345, private: true, full_name: repo, default_branch: "main", owner: { id: 540990 } },
    pr,
    files: ["services/auth.js"],
    fastRuns: [fast],
    labRuns: [lab],
    jobs: r => (r.id === 10 ? fastJobs : labJobs),
    suitesPassed: true,
    fresh: () => pr,
    fastJobs,
    labJobs
  };
}
test("complete exact-head and attempt evidence is ready", () => assert.equal(evaluate(fixture()).ready, true));
test("missing feature suite is never ready", () => {
  const f = fixture();
  f.suitesPassed = false;
  assert.ok(evaluate(f).reasons.includes("required_feature_suites"));
});
test("latest cancelled run supersedes earlier success", () => {
  const f = fixture();
  f.fastRuns.push({ ...f.fastRuns[0], id: 11, conclusion: "cancelled" });
  assert.equal(evaluate(f).ready, false);
});
test("missing or stale job attempt and skipped step block readiness", () => {
  for (const alter of [
    f => (f.fastJobs[0].run_attempt = 1),
    f => (f.fastJobs[1].steps[0].conclusion = "skipped"),
    f => f.fastJobs.pop(),
    f => f.labJobs[0].steps.pop()
  ]) {
    const f = fixture();
    alter(f);
    assert.equal(evaluate(f).ready, false);
  }
});
test("draft, fork, wrong repository, editor and non-owner cannot use shadow readiness", () => {
  for (const alter of [
    f => (f.pr.draft = true),
    f => (f.pr.head.repo.full_name = "other/widget"),
    f => (f.identity.id = 2),
    f => (f.pr.head.ref = "editor/" + "a".repeat(24)),
    f => (f.pr.user.login = "other")
  ]) {
    const f = fixture();
    alter(f);
    assert.equal(evaluate(f).ready, false);
  }
});
test("late head, base, or profile changes invalidate the snapshot", () => {
  for (const patch of [
    p => (p.head.sha = "c".repeat(40)),
    p => (p.base.sha = "d".repeat(40)),
    p => (p.labels = [{ name: "ci-standard" }])
  ]) {
    const f = fixture();
    const p = structuredClone(f.pr);
    patch(p);
    f.fresh = () => p;
    assert.ok(evaluate(f).reasons.includes("pr_changed"));
  }
});
test("standard and full cannot be satisfied by skipped optional checks", () => {
  const f = fixture();
  f.pr.labels = [{ name: "ci-standard" }];
  f.fastJobs[0].steps.pop();
  assert.ok(evaluate(f).reasons.includes("fast_checks"));
  const g = fixture();
  g.pr.labels = [{ name: "full-ci-required" }];
  assert.ok(evaluate(g).reasons.includes("full_ci"));
});
test("shadow workflow includes every current required-suite completion and has no write permissions or merge action", () => {
  const workflow = fs.readFileSync(path.join(__dirname, "../../.github/workflows/admission-shadow.yml"), "utf8");
  for (const suite of require("../../ops/ci-required-suites.json").suites)
    assert.ok(workflow.includes("- " + suite.name), suite.name);
  assert.match(workflow, /ISMD5_ADMISSION_SHADOW_READY \|\| vars\.QUANGIT_ADMISSION_SHADOW_READY\) == 'true'/);
  assert.match(workflow, /ref: \$\{\{ github.sha \}\}/);
  assert.doesNotMatch(workflow, /\b(?:contents|actions|pull-requests|statuses|checks): write/);
  assert.doesNotMatch(workflow, /gh pr merge|gh workflow run|pull_request_target:/);
  assert.match(workflow, /run: node scripts\/ci-admission-shadow\.cjs --report-only/);
  const ci = fs.readFileSync(path.join(__dirname, "../../.github/workflows/ci.yml"), "utf8");
  assert.match(ci, /Verify required exact-head feature suites/);
});

test("shadow CLI reports skipped events while strict mode and evaluation errors fail", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-admission-shadow-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const eventPath = path.join(dir, "event.json");
  const summary = path.join(dir, "summary.md");
  const env = {
    ...process.env,
    CI_SHADOW_EVENT: "true",
    GITHUB_EVENT_NAME: "workflow_run",
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_STEP_SUMMARY: summary
  };
  const script = path.join(__dirname, "../../scripts/ci-admission-shadow.cjs");
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { env, encoding: "utf8" });

  fs.writeFileSync(eventPath, "{}");
  const strict = run();
  assert.equal(strict.status, 2, strict.stderr);
  assert.deepEqual(JSON.parse(strict.stdout), { ready: false, reasons: ["invalid_or_ambiguous_event"] });
  assert.equal(fs.existsSync(summary), false);

  const report = run("--report-only");
  assert.equal(report.status, 0, report.stderr);
  assert.equal(report.stdout, strict.stdout);
  assert.match(fs.readFileSync(summary, "utf8"), /\*\*Assessment:\*\* Skipped\n\n- `invalid_or_ambiguous_event`/);

  fs.writeFileSync(eventPath, "{");
  const error = run("--report-only");
  assert.equal(error.status, 2, error.stderr);
  assert.match(error.stderr, /Admission evidence unavailable/);
});

test("auto merge routes dynamic lab run names by stable workflow path and fences the final PR policy", () => {
  const workflow = fs.readFileSync(path.join(__dirname, "../../.github/workflows/auto-merge.yml"), "utf8");
  assert.match(workflow, /github\.event\.workflow_run\.path == '\.github\/workflows\/quangpro-lab-ci\.yml'/);
  assert.doesNotMatch(workflow, /github\.event\.workflow_run\.name == 'ISMD5 lab CI/);
  assert.match(workflow, /CI_EXPECTED_HEAD="\$HEAD_SHA" node scripts\/ci-required-suites\.cjs/);
  assert.match(workflow, /FRESH_PR=/);
  assert.ok(workflow.indexOf("FRESH_PR=") < workflow.indexOf("gh pr merge"));
  assert.match(workflow, /labels: \(\[\.labels\[\]\.name\] \| sort\)/);
});

test("exactly one completed admission path is mandatory", () => {
  const f = fixture();
  const hosted = f.fastJobs[0].steps.find(x => x.name === "Verify required exact-head feature suites");
  const isolated = {
    ...f.fastJobs[0],
    name: "Exact-head feature admission (isolated)",
    steps: [
      "Validate dedicated isolated runner",
      "Verify reserved runner identity",
      "Verify exact PR head",
      "Wait for required exact-head feature suites"
    ].map(name => ({ name, conclusion: "success" }))
  };
  hosted.conclusion = "skipped";
  assert.ok(evaluate(f).reasons.includes("feature_admission_proof"));
  f.fastJobs.push(isolated);
  assert.equal(evaluate(f).ready, true);
  assert.equal(admissionProof(f.fastRuns[0], f.fastJobs, true), false);
  hosted.conclusion = "success";
  assert.ok(evaluate(f).reasons.includes("feature_admission_proof"));
  hosted.conclusion = "skipped";
  isolated.steps[isolated.steps.length - 1].conclusion = "skipped";
  assert.ok(evaluate(f).reasons.includes("feature_admission_proof"));
  hosted.conclusion = "success";
  assert.equal(admissionProof(f.fastRuns[0], f.fastJobs, true), true);
});

test("routing evidence is required on new CI runs", () => {
  const f = fixture();
  const job = f.fastJobs[1];
  job.name = "CI scope and admission routing";
  job.steps = ["Determine conservative PR contract scope", "Select exact-head admission backend"].map(name => ({
    name,
    conclusion: "success"
  }));
  assert.equal(evaluate(f).ready, true);
  job.steps.pop();
  assert.ok(evaluate(f).reasons.includes("ci_routing"));
});
