"use strict";
// Read-only, trusted-default-branch admission evaluator. No mutation, status
// publication, dispatch or merge. The production gate remains authoritative.
const { execFileSync } = require("node:child_process");
const required = require("./ci-required-suites.cjs");
const { select } = require("./ci-contract-scope");
const REPO_ID = 1414460988;
const shaPattern = /^[a-f0-9]{40}$/;
function latest(rows, predicate) {
  return rows.filter(predicate).sort((a, b) => b.id - a.id)[0];
}
function exactJob(run, jobs, name, steps = []) {
  if (
    !run ||
    run.status !== "completed" ||
    run.conclusion !== "success" ||
    !Number.isSafeInteger(run.run_attempt) ||
    run.run_attempt < 1 ||
    !Array.isArray(jobs) ||
    !jobs.every(j => j.run_id === run.id && j.run_attempt === run.run_attempt)
  )
    return false;
  const matches = jobs.filter(j => j.name === name);
  return (
    matches.length === 1 &&
    matches[0].status === "completed" &&
    matches[0].conclusion === "success" &&
    steps.every(step => {
      const rows = (matches[0].steps || []).filter(s => s.name === step);
      return rows.length === 1 && rows[0].conclusion === "success";
    })
  );
}
// Exactly one real feature-admission path must have succeeded. Workflow-level
// success and skipped jobs are not substitutes for named step evidence.
function admissionProof(run, jobs) {
  const hosted = exactJob(run, jobs, "Fast checks", ["Verify required exact-head feature suites"]);
  const isolated = exactJob(run, jobs, "Exact-head feature admission (isolated)", [
    "Validate dedicated isolated runner",
    "Verify reserved runner identity",
    "Verify exact PR head",
    "Wait for required exact-head feature suites"
  ]);
  return hosted !== isolated;
}
function eligible(repo, identity, pr) {
  return (
    identity.id === REPO_ID &&
    identity.private === true &&
    identity.full_name === repo &&
    identity.default_branch === "main" &&
    pr.state === "open" &&
    pr.draft === false &&
    pr.base?.ref === "main" &&
    pr.head?.repo?.full_name === repo &&
    pr.user?.login === repo.split("/")[0] &&
    shaPattern.test(pr.head.sha || "") &&
    shaPattern.test(pr.base.sha || "") &&
    !/^editor\/[a-f0-9]{24}$/.test(pr.head.ref || "")
  );
}
function evaluate({ repo, identity, pr, files, fastRuns, labRuns, fullRuns = [], jobs, suitesPassed, fresh }) {
  const reasons = [];
  if (!eligible(repo, identity, pr)) return { ready: false, reasons: ["ineligible_pr"] };
  const sha = pr.head.sha,
    branch = pr.head.ref;
  if (!Array.isArray(files) || !files.length || files.some(f => typeof f !== "string" || !f))
    return { ready: false, reasons: ["changed_files_unverified"] };
  const labels = (pr.labels || []).map(x => x.name);
  const scope = select(files);
  const fast = latest(
    fastRuns,
    r =>
      r.path === ".github/workflows/ci.yml" &&
      r.event === "pull_request" &&
      r.head_sha === sha &&
      r.head_branch === branch
  );
  const fastJobs = fast ? jobs(fast) : [];
  const steps = ["Run targeted PR checks", "Verify checked-in Test Registry"];
  if (labels.includes("ci-standard") || labels.includes("full-ci-required"))
    steps.push("Standard or Full mode additional unit checks");
  if (!exactJob(fast, fastJobs, "Fast checks", steps)) reasons.push("fast_checks");
  if (!admissionProof(fast, fastJobs)) reasons.push("feature_admission_proof");
  if (
    !exactJob(fast, fastJobs, "Native contract tests", scope.native ? ["Run native Kotlin contract and TLS tests"] : [])
  )
    reasons.push("native_contract");
  if (
    scope.assistant &&
    !exactJob(fast, fastJobs, "AI Assistant / Assistant integration and browser", [
      "Assistant unit and real HTTP MongoDB contracts",
      "Actual Admin browser vi en light dark 320 390 1280"
    ])
  )
    reasons.push("assistant_contract");
  const lab = latest(
    labRuns,
    r =>
      r.path === ".github/workflows/quangpro-lab-ci.yml" &&
      r.event === "pull_request" &&
      r.head_branch === branch &&
      r.display_title === "Lab CI " + sha
  );
  if (
    !exactJob(lab, lab ? jobs(lab) : [], "Quangpro system validation", [
      "Verify exact PR head and normalize tracked file modes",
      "Unit and static checks",
      "Verify dedicated disposable MongoDB replica set",
      "Database-transfer unit and MongoDB integration",
      "Database-transfer real Chromium regression"
    ])
  )
    reasons.push("lab_contract");
  if (labels.includes("full-ci-required")) {
    const full = latest(
      fullRuns,
      r =>
        r.path === ".github/workflows/full-ci.yml" &&
        r.event === "workflow_dispatch" &&
        r.head_branch === "main" &&
        r.display_title === "Full CI " + sha
    );
    if (!exactJob(full, full ? jobs(full) : [], "Full regression checks", ["Run full checks"])) reasons.push("full_ci");
  }
  if (!suitesPassed) reasons.push("required_feature_suites");
  const now = fresh();
  if (
    !eligible(repo, identity, now) ||
    now.head.sha !== sha ||
    now.base.sha !== pr.base.sha ||
    JSON.stringify((now.labels || []).map(l => l.name).sort()) !== JSON.stringify(labels.sort())
  )
    reasons.push("pr_changed");
  return { ready: reasons.length === 0, sha, reasons };
}
function run() {
  const repo = process.env.REPO,
    number = process.env.PR_NUMBER;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo || "") || !/^[1-9]\d{0,9}$/.test(number || ""))
    throw Error("invalid input");
  const api = (route, paginate = false) =>
    JSON.parse(
      execFileSync(
        "gh",
        ["api", ...(paginate ? ["--paginate", "--slurp"] : []), "repos/" + repo + (route ? "/" + route : "")],
        { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }
      )
    );
  const identity = api(""),
    pr = api("pulls/" + number);
  if (!eligible(repo, identity, pr)) return { ready: false, reasons: ["ineligible_pr"] };
  const changes = api("pulls/" + number + "/files?per_page=100", true).flat();
  if (!Number.isSafeInteger(pr.changed_files) || changes.length !== pr.changed_files || changes.length >= 3000)
    throw Error("changed file catalog incomplete");
  const files = [...new Set(changes.flatMap(f => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]))];
  const list = route => {
    const pages = api(route, true);
    const rows = pages.flatMap(p => p.workflow_runs || []);
    if (pages[0]?.total_count !== rows.length) throw Error("run catalog incomplete");
    return rows;
  };
  const fastRuns = list("actions/workflows/ci.yml/runs?event=pull_request&head_sha=" + pr.head.sha + "&per_page=100");
  const labRuns = list(
    "actions/workflows/quangpro-lab-ci.yml/runs?event=pull_request&branch=" +
      encodeURIComponent(pr.head.ref) +
      "&per_page=100"
  );
  const fullRuns = (pr.labels || []).some(l => l.name === "full-ci-required")
    ? list("actions/workflows/full-ci.yml/runs?event=workflow_dispatch&per_page=100")
    : [];
  const jobCache = new Map();
  const jobs = r => {
    if (
      !Number.isSafeInteger(r.id) ||
      !Number.isSafeInteger(r.run_attempt) ||
      r.run_attempt < 1 ||
      r.status !== "completed"
    )
      return [];
    const key = r.id + ":" + r.run_attempt;
    if (!jobCache.has(key)) {
      const data = api("actions/runs/" + r.id + "/attempts/" + r.run_attempt + "/jobs?per_page=100", true);
      const rows = data.flatMap(p => p.jobs || []);
      if (data[0]?.total_count !== rows.length) throw Error("job catalog incomplete");
      jobCache.set(key, rows);
    }
    return jobCache.get(key);
  };
  process.env.CI_EXPECTED_HEAD = pr.head.sha;
  const suitesPassed = required.main({ strict: true }) === 0;
  return evaluate({
    repo,
    identity,
    pr,
    files,
    fastRuns,
    labRuns,
    fullRuns,
    jobs,
    suitesPassed,
    fresh: () => api("pulls/" + number)
  });
}
if (require.main === module) {
  try {
    const report = run();
    console.log(JSON.stringify(report));
    process.exitCode = report.ready ? 0 : 2;
  } catch (error) {
    console.error("Admission evidence unavailable:", error.message);
    process.exitCode = 2;
  }
}
module.exports = { evaluate, eligible, exactJob, admissionProof };
