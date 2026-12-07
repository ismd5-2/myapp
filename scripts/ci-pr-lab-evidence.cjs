"use strict";

// Read-only proof that a merged main tree was fully tested by its owning PR.
// The PR run keeps its original SHA/run/attempt; no synthetic main check is made.
const { execFileSync } = require("node:child_process");

const REPOSITORY_ID = 1414460988;
const LAB_PATH = ".github/workflows/quangpro-lab-ci.yml";
const SHA = /^[a-f0-9]{40}$/;
const REQUIRED_STEPS = [
  "Verify isolated lab runner identity",
  "Verify exact PR head and normalize tracked file modes",
  "Install locked dependencies without lifecycle scripts",
  "Unit and static checks",
  "Verify dedicated disposable MongoDB replica set",
  "Database-transfer unit and MongoDB integration",
  "Database-transfer real Chromium regression"
];
const REQUIRED_TEST_FILES = [
  "test/unit/database-transfer.test.js",
  "test/integration/database-transfer-mongo.test.js",
  "test/browser/database-transfer.test.js"
];
const id = value => Number.isSafeInteger(value) && value > 0;
const isSha = value => typeof value === "string" && SHA.test(value);
const unavailable = reason => ({ reusable: false, reason });

function githubApi(route) {
  let raw;
  try {
    raw = execFileSync("gh", ["api", route], {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
      timeout: 30000,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GH_PROMPT_DISABLED: "1" }
    });
  } catch (error) {
    // A deleted run/file is missing proof. Authentication and network failures
    // remain errors rather than silently turning an unknown result into reuse.
    if (/\(HTTP 404\)/.test(String(error.stderr || ""))) return null;
    throw new Error("Cannot read GitHub lab evidence: " + route);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("Malformed GitHub lab evidence: " + route);
  }
}

function listPages(api, route, key = null) {
  const rows = [];
  const seen = new Set();
  let expected = null;
  for (let page = 1; page <= 10; page++) {
    const result = api(route + "&page=" + page);
    const batch = key ? result?.[key] : result;
    if (!Array.isArray(batch) || batch.length > 100) throw new Error("Incomplete GitHub evidence catalog: " + route);
    if (key) {
      const count = result.total_count;
      if (!Number.isSafeInteger(count) || count < 0 || count > 1000 || (expected !== null && count !== expected))
        throw new Error("Changed or incomplete GitHub evidence catalog: " + route);
      expected = count;
    }
    for (const row of batch) {
      if (!row || !id(row.id) || seen.has(row.id))
        throw new Error("Invalid or duplicate GitHub evidence catalog entry: " + route);
      seen.add(row.id);
      rows.push(row);
    }
    if (key) {
      if (rows.length > expected || (batch.length === 0 && rows.length < expected))
        throw new Error("Incomplete GitHub evidence catalog: " + route);
      if (rows.length === expected) return rows;
    } else if (batch.length < 100) return rows;
  }
  throw new Error("GitHub evidence catalog exceeds bounded pagination: " + route);
}

function approvedRepository(identity, repo) {
  return Boolean(
    identity?.id === REPOSITORY_ID &&
    identity.full_name === repo &&
    identity.default_branch === "main" &&
    identity.fork === false &&
    identity.archived === false &&
    id(identity.owner?.id) &&
    identity.owner.type === "User" &&
    identity.owner.login === repo.split("/")[0] &&
    (identity.private === true ||
      (identity.private === false &&
        identity.visibility === "public" &&
        repo === "ismd5-2/myapp" &&
        identity.owner.id === 362780920))
  );
}

function sameRepository(repository, repo) {
  return repository?.id === REPOSITORY_ID && repository.full_name === repo;
}

function approvedPr(pr, identity, repo, targetSha) {
  return Boolean(
    id(pr?.id) &&
    id(pr.number) &&
    pr.state === "closed" &&
    pr.draft === false &&
    typeof pr.merged_at === "string" &&
    Number.isFinite(Date.parse(pr.merged_at)) &&
    pr.merge_commit_sha === targetSha &&
    pr.base?.ref === "main" &&
    sameRepository(pr.base.repo, repo) &&
    sameRepository(pr.head?.repo, repo) &&
    isSha(pr.head.sha) &&
    typeof pr.head.ref === "string" &&
    pr.head.ref.length > 0 &&
    pr.head.ref.length <= 255 &&
    !/[\x00-\x20\x7f]/.test(pr.head.ref) &&
    !/^editor\/[a-f0-9]{24}$/.test(pr.head.ref) &&
    pr.user?.id === identity.owner.id &&
    pr.user.type === "User" &&
    pr.user.login === identity.owner.login
  );
}

function trustedActor(actor, identity) {
  return actor?.id === identity.owner.id && actor.type === "User" && actor.login === identity.owner.login;
}

function labRunMatches(run, pr, identity, repo) {
  return Boolean(
    id(run?.id) &&
    id(run.run_attempt) &&
    id(run.workflow_id) &&
    run.path === LAB_PATH &&
    run.event === "pull_request" &&
    run.head_sha === pr.head.sha &&
    run.head_branch === pr.head.ref &&
    run.display_title === "Lab CI " + pr.head.sha &&
    sameRepository(run.repository, repo) &&
    sameRepository(run.head_repository, repo) &&
    trustedActor(run.actor, identity) &&
    trustedActor(run.triggering_actor, identity) &&
    Array.isArray(run.pull_requests) &&
    // GitHub clears this association after merge. The merged PR, immutable
    // head and tree comparison remain authoritative; contradictory links do not.
    (run.pull_requests.length === 0 ||
      (run.pull_requests.length === 1 &&
        run.pull_requests[0].number === pr.number &&
        run.pull_requests[0].head?.sha === pr.head.sha &&
        run.pull_requests[0].head?.ref === pr.head.ref &&
        run.pull_requests[0].head?.repo?.id === REPOSITORY_ID &&
        run.pull_requests[0].base?.ref === "main" &&
        run.pull_requests[0].base?.repo?.id === REPOSITORY_ID))
  );
}

function passed(run) {
  return run?.status === "completed" && run.conclusion === "success";
}

function latest(rows) {
  return rows.reduce((best, row) => (!best || row.id > best.id ? row : best), null);
}

function labJobsPassed(jobs, run) {
  if (jobs.some(job => job.run_id !== run.id || job.run_attempt !== run.run_attempt)) return false;
  const matches = jobs.filter(job => job.name === "Quangpro system validation");
  if (matches.length !== 1) return false;
  const job = matches[0];
  return Boolean(
    passed(job) &&
    id(job.runner_id) &&
    Array.isArray(job.labels) &&
    ["self-hosted", "Linux", "X64", "quangpro-ci"].every(label => job.labels.includes(label)) &&
    Array.isArray(job.steps) &&
    REQUIRED_STEPS.every(name => {
      const steps = job.steps.filter(step => step.name === name);
      return steps.length === 1 && passed(steps[0]);
    })
  );
}

function contentFile(file, path) {
  return (
    file?.type === "file" && file.path === path && isSha(file.sha) && Number.isSafeInteger(file.size) && file.size > 0
  );
}

function verifyPrLabEvidence({ repo, targetSha, api = githubApi }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repo || "") || !isSha(targetSha))
    throw new Error("Invalid repository or target SHA");
  const base = "repos/" + repo;
  const identity = api(base);
  if (!approvedRepository(identity, repo)) return unavailable("repository_not_approved");
  if (api(base + "/branches/main")?.commit?.sha !== targetSha) return unavailable("main_changed");

  let candidates = listPages(api, base + "/commits/" + targetSha + "/pulls?per_page=100").filter(pr =>
    approvedPr(pr, identity, repo, targetSha)
  );
  if (candidates.length === 0) {
    candidates = listPages(api, base + "/pulls?state=closed&sort=updated&direction=desc&per_page=100").filter(pr =>
      approvedPr(pr, identity, repo, targetSha)
    );
  }
  if (candidates.length !== 1) return unavailable("merged_pr_unverified");
  const pr = api(base + "/pulls/" + candidates[0].number);
  if (
    !approvedPr(pr, identity, repo, targetSha) ||
    pr.merged !== true ||
    pr.id !== candidates[0].id ||
    pr.number !== candidates[0].number ||
    pr.head.sha !== candidates[0].head.sha ||
    pr.head.ref !== candidates[0].head.ref
  )
    return unavailable("merged_pr_changed");

  const target = api(base + "/git/commits/" + targetSha);
  const head = api(base + "/git/commits/" + pr.head.sha);
  if (
    target?.sha !== targetSha ||
    head?.sha !== pr.head.sha ||
    !isSha(target.tree?.sha) ||
    !isSha(head.tree?.sha) ||
    !Array.isArray(target.parents) ||
    !isSha(target.parents[0]?.sha)
  )
    return unavailable("commit_tree_unverified");
  if (target.tree.sha !== head.tree.sha) return unavailable("source_tree_changed");

  const content = (file, ref) => api(base + "/contents/" + file + "?ref=" + ref);
  const workflow = content(LAB_PATH, pr.head.sha);
  const previousWorkflow = content(LAB_PATH, target.parents[0].sha);
  if (!contentFile(workflow, LAB_PATH) || !contentFile(previousWorkflow, LAB_PATH))
    return unavailable("lab_workflow_unverified");
  if (workflow.sha !== previousWorkflow.sha) return unavailable("lab_workflow_changed");
  // Historical PR workflows allowed absent feature files to echo success.
  // Their existence must be established before treating such a run as full Lab.
  if (REQUIRED_TEST_FILES.some(file => !contentFile(content(file, pr.head.sha), file)))
    return unavailable("required_lab_tests_missing");

  const runsRoute =
    base +
    "/actions/workflows/quangpro-lab-ci.yml/runs?event=pull_request&head_sha=" +
    pr.head.sha +
    "&branch=" +
    encodeURIComponent(pr.head.ref) +
    "&per_page=100";
  const selected = latest(listPages(api, runsRoute, "workflow_runs"));
  if (!selected) return unavailable("pr_lab_missing");
  if (!labRunMatches(selected, pr, identity, repo)) return unavailable("pr_lab_identity_mismatch");
  if (!passed(selected)) return unavailable("latest_pr_lab_not_successful");
  const runRoute = base + "/actions/runs/" + selected.id;
  const run = api(runRoute);
  if (
    !labRunMatches(run, pr, identity, repo) ||
    !passed(run) ||
    run.id !== selected.id ||
    run.workflow_id !== selected.workflow_id ||
    run.run_attempt !== selected.run_attempt
  )
    return unavailable("pr_lab_attempt_changed");
  const jobs = listPages(api, runRoute + "/attempts/" + run.run_attempt + "/jobs?per_page=100", "jobs");
  if (!labJobsPassed(jobs, run)) return unavailable("pr_lab_steps_incomplete");

  const freshRun = api(runRoute);
  const freshLatest = latest(listPages(api, runsRoute, "workflow_runs"));
  for (const fresh of [freshRun, freshLatest]) {
    if (
      !labRunMatches(fresh, pr, identity, repo) ||
      !passed(fresh) ||
      fresh.id !== run.id ||
      fresh.run_attempt !== run.run_attempt ||
      fresh.workflow_id !== run.workflow_id
    )
      return unavailable("pr_lab_evidence_changed");
  }
  const freshPr = api(base + "/pulls/" + pr.number);
  if (
    !approvedPr(freshPr, identity, repo, targetSha) ||
    freshPr.merged !== true ||
    freshPr.id !== pr.id ||
    freshPr.number !== pr.number ||
    freshPr.head.sha !== pr.head.sha ||
    freshPr.head.ref !== pr.head.ref ||
    freshPr.merged_at !== pr.merged_at
  )
    return unavailable("merged_pr_changed");
  if (api(base + "/branches/main")?.commit?.sha !== targetSha) return unavailable("main_changed");
  return {
    reusable: true,
    reason: "identical_tested_tree",
    prNumber: pr.number,
    prHead: pr.head.sha,
    tree: target.tree.sha,
    runId: run.id,
    runAttempt: run.run_attempt,
    runUrl: "https://github.com/" + repo + "/actions/runs/" + run.id + "/attempts/" + run.run_attempt
  };
}

if (require.main === module) {
  try {
    if (process.argv.length !== 4) throw new Error("Usage: ci-pr-lab-evidence.cjs REPOSITORY MAIN_SHA");
    console.log(JSON.stringify(verifyPrLabEvidence({ repo: process.argv[2], targetSha: process.argv[3] })));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { verifyPrLabEvidence, REQUIRED_STEPS, REQUIRED_TEST_FILES };
