"use strict";
// Read-only, trusted-default-branch admission evaluator. No mutation, status
// publication, dispatch or merge. The production gate remains authoritative.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const events = require("./ci-admission-event.cjs");
const required = require("./ci-required-suites.cjs");
const { approvedPublicSource, ownedPublicSourcePr } = require("./ci-public-source.cjs");
const { select } = require("./ci-contract-scope");
const { identityMatches, trustedPr, observerEditor } = require("./ci-observer-context.cjs");
const { editorPath } = require("./ci-editor-policy.cjs");
const {repositoryId: REPO_ID} = require("./ci-repository.cjs").repositoryContext();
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
function admissionProof(run, jobs, publicSource = false) {
  const hosted = exactJob(run, jobs, "Fast checks", ["Verify required exact-head feature suites"]);
  const isolated = exactJob(run, jobs, "Exact-head feature admission (isolated)", [
    "Validate dedicated isolated runner",
    "Verify reserved runner identity",
    "Verify exact PR head",
    "Wait for required exact-head feature suites"
  ]);
  return publicSource ? hosted && !isolated : hosted !== isolated;
}
function eligible(repo, identity, pr, context = null) {
  if (context) return repo === context.repository && identityMatches(context, identity) && trustedPr(context, pr);
  const publicSource = approvedPublicSource(identity, repo);
  return (
    !!REPO_ID && identity.id === REPO_ID &&
    (publicSource || identity.private === true) &&
    identity.full_name === repo &&
    identity.default_branch === "main" &&
    pr.state === "open" &&
    pr.draft === false &&
    pr.base?.ref === "main" &&
    pr.head?.repo?.full_name === repo &&
    pr.head?.repo?.id === REPO_ID &&
    (publicSource ? ownedPublicSourcePr(pr, identity.owner) : pr.head?.repo?.private === true) &&
    pr.base?.repo?.id === REPO_ID &&
    require("./ci-repository.cjs").authorizedAuthor(pr, {login:repo.split("/")[0], ...identity.owner}) &&
    shaPattern.test(pr.head.sha || "") &&
    shaPattern.test(pr.base.sha || "") &&
    !/^editor\/[a-f0-9]{24}$/.test(pr.head.ref || "")
  );
}
function evaluate({
  repo,
  identity,
  pr,
  files,
  fastRuns,
  labRuns,
  fullRuns = [],
  jobs,
  suitesPassed,
  fresh,
  context = null
}) {
  const reasons = [];
  if (!eligible(repo, identity, pr, context)) return { ready: false, reasons: ["ineligible_pr"] };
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
  if (!admissionProof(fast, fastJobs, identity.private === false)) reasons.push("feature_admission_proof");
  // Older PR heads still carry the Kotlin contract job and its original scope.
  const routing = fastJobs.some(job => job.name === "CI scope and admission routing");
  if (routing) {
    if (
      !exactJob(fast, fastJobs, "CI scope and admission routing", [
        "Determine conservative PR contract scope",
        "Select exact-head admission backend"
      ])
    )
      reasons.push("ci_routing");
  } else if (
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
    !eligible(repo, identity, now, context) ||
    now.head.sha !== sha ||
    now.head.ref !== branch ||
    now.number !== pr.number ||
    now.base.sha !== pr.base.sha ||
    JSON.stringify((now.labels || []).map(l => l.name).sort()) !== JSON.stringify(labels.sort())
  )
    reasons.push("pr_changed");
  return { ready: reasons.length === 0, sha, reasons };
}
function run({ env = process.env, apiOverride, requiredCheck, payload, context = null } = {}) {
  const repo = context?.repository ?? env.REPO;
  const eventMode = env.CI_SHADOW_EVENT === "true" && env.GITHUB_EVENT_NAME === "workflow_run";
  const event = eventMode
    ? events.classify(payload ?? JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, "utf8")), { allowPublic: true })
    : null;
  if (eventMode && !event) return { ready: false, reasons: ["invalid_or_ambiguous_event"] };
  const number = eventMode ? String(event.pr) : env.PR_NUMBER;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo || "") || !/^[1-9]\d{0,9}$/.test(number || ""))
    throw Error("invalid input");
  const api =
    apiOverride ||
    ((route, paginate = false) =>
      JSON.parse(
        execFileSync(
          "gh",
          ["api", ...(paginate ? ["--paginate", "--slurp"] : []), "repos/" + repo + (route ? "/" + route : "")],
          { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }
        )
      ));
  const identity = api(""),
    pr = api("pulls/" + number);
  if (!eligible(repo, identity, pr, context)) return { ready: false, reasons: ["ineligible_pr"] };
  if (event && !events.current(event, api("actions/runs/" + event.run), pr, context))
    return { ready: false, reasons: ["stale_event"], event_key: event.key };
  const changes = api("pulls/" + number + "/files?per_page=100", true).flat();
  if (!Number.isSafeInteger(pr.changed_files) || changes.length !== pr.changed_files || changes.length >= 3000)
    throw Error("changed file catalog incomplete");
  const files = [...new Set(changes.flatMap(f => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]))];
  if (context && observerEditor(pr, context) && (!files.length || !files.every(editorPath)))
    return { ready: false, sha: pr.head.sha, reasons: ["editor_scope_rejected"] };
  const list = route => {
    const pages = api(route, true);
    const rows = pages.flatMap(p => p.workflow_runs || []);
    if (pages[0]?.total_count !== rows.length) throw Error("run catalog incomplete");
    events.catalogFingerprint(rows);
    return rows;
  };
  const fastRoute = "actions/workflows/ci.yml/runs?event=pull_request&head_sha=" + pr.head.sha + "&per_page=100";
  const labRoute =
    "actions/workflows/quangpro-lab-ci.yml/runs?event=pull_request&branch=" +
    encodeURIComponent(pr.head.ref) +
    "&per_page=100";
  const fullRoute = "actions/workflows/full-ci.yml/runs?event=workflow_dispatch&per_page=100";
  const featureRoute = "actions/runs?event=pull_request&head_sha=" + pr.head.sha + "&per_page=100";
  const fastRuns = list(fastRoute),
    labRuns = list(labRoute);
  const fullRequired = (pr.labels || []).some(l => l.name === "full-ci-required");
  const fullRuns = fullRequired ? list(fullRoute) : [];
  const features = list(featureRoute);
  const fences = [
    [fastRoute, fastRuns],
    [labRoute, labRuns],
    [featureRoute, features]
  ];
  if (fullRequired) fences.push([fullRoute, fullRuns]);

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
      if (
        data[0]?.total_count !== rows.length ||
        new Set(rows.map(j => j.id)).size !== rows.length ||
        rows.some(j => !Number.isSafeInteger(j.id) || j.run_id !== r.id || j.run_attempt !== r.run_attempt)
      )
        throw Error("job catalog incomplete");
      jobCache.set(key, rows);
    }
    return jobCache.get(key);
  };
  const oldHead = process.env.CI_EXPECTED_HEAD,
    oldNumber = process.env.PR_NUMBER;
  let suitesPassed;
  try {
    process.env.CI_EXPECTED_HEAD = pr.head.sha;
    process.env.PR_NUMBER = number;
    suitesPassed = (requiredCheck || required.main)({ strict: true, context }) === 0;
  } finally {
    if (oldHead === undefined) delete process.env.CI_EXPECTED_HEAD;
    else process.env.CI_EXPECTED_HEAD = oldHead;
    if (oldNumber === undefined) delete process.env.PR_NUMBER;
    else process.env.PR_NUMBER = oldNumber;
  }
  const report = evaluate({
    repo,
    identity,
    pr,
    files,
    fastRuns,
    labRuns,
    fullRuns,
    jobs,
    context,
    suitesPassed,
    fresh: () => api("pulls/" + number)
  });
  if (event) report.event_key = event.key;
  // A positive result is only an observation. Re-read catalog snapshots to
  // detect reruns/new completions during evaluation, not an atomic merge lock.
  if (report.ready) {
    const changed = fences.some(
      ([route, rows]) => events.catalogFingerprint(rows) !== events.catalogFingerprint(list(route))
    );
    const lastPR = api("pulls/" + number);
    if (changed) report.reasons.push("run_catalog_changed");
    if (
      !eligible(repo, identity, lastPR, context) ||
      lastPR.head.sha !== pr.head.sha ||
      lastPR.base.sha !== pr.base.sha ||
      lastPR.head.ref !== pr.head.ref ||
      lastPR.number !== pr.number ||
      JSON.stringify((lastPR.labels || []).map(l => l.name).sort()) !==
        JSON.stringify((pr.labels || []).map(l => l.name).sort())
    )
      report.reasons.push("pr_changed");
    if (event && !events.current(event, api("actions/runs/" + event.run), lastPR, context))
      report.reasons.push("event_changed");
    report.ready = report.reasons.length === 0;
    if (report.ready)
      report.evidence_fingerprint = events.catalogFingerprint([
        ...new Map(fences.flatMap(([, rows]) => rows).map(r => [r.id, r])).values()
      ]);
  }
  return report;
}

function writeSummary(file, report) {
  const skipped =
    report.reasons.length === 1 &&
    ["invalid_or_ambiguous_event", "stale_event", "event_changed", "ineligible_pr"].includes(report.reasons[0]);
  const assessment = report.ready ? "Ready" : skipped ? "Skipped" : "Not ready";
  const lines = ["## CI Admission Shadow", "", "**Assessment:** " + assessment];
  if (report.sha) lines.push("", "Commit: `" + report.sha + "`");
  if (report.reasons.length) {
    lines.push("", ...report.reasons.map(reason => "- `" + reason + "`"));
  }
  fs.appendFileSync(file, lines.join("\n") + "\n");
}

if (require.main === module) {
  // Auto Merge uses the strict default. The read-only workflow only reports its observation.
  const reportOnly = process.argv[2] === "--report-only";
  try {
    const report = run();
    console.log(JSON.stringify(report));
    if (reportOnly && process.env.GITHUB_STEP_SUMMARY) {
      writeSummary(process.env.GITHUB_STEP_SUMMARY, report);
    }
    process.exitCode = report.ready || reportOnly ? 0 : 2;
  } catch (error) {
    console.error("Admission evidence unavailable:", error.message);
    process.exitCode = 2;
  }
}
module.exports = { evaluate, eligible, exactJob, admissionProof, run };
