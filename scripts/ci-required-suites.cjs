#!/usr/bin/env node
"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  { execFileSync } = require("node:child_process");
const scope = require("./ci-workflow-scope");
const manifest = require("../ops/ci-required-suites.json");
function selected(
  files,
  read = () => {
    throw Error("locale comparison unavailable");
  }
) {
  return manifest.suites.filter(
    s =>
      (!s.paths.length || files.some(f => s.paths.some(p => scope.matches(p, f, true)))) &&
      (!s.scoped || scope.shouldRun(s.paths, files, read))
  );
}
function newest(runs) {
  return runs.filter(r => r.conclusion !== "cancelled").sort((a, b) => b.id - a.id)[0];
}
function passed(suite, run, jobs, sha, branch) {
  return Boolean(
    run &&
    run.head_sha === sha &&
    run.head_branch === branch &&
    run.event === "pull_request" &&
    run.status === "completed" &&
    run.conclusion === "success" &&
    suite.jobs.every(name => jobs.some(j => j.name === name && j.status === "completed" && j.conclusion === "success"))
  );
}
function main() {
  const repo = process.env.REPO,
    number = process.env.PR_NUMBER;
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repo || "") || !/^\d+$/.test(number || ""))
    throw Error("canonical PR required");
  const api = route =>
    JSON.parse(
      execFileSync("gh", ["api", "repos/" + repo + (route ? "/" + route : "")], {
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024
      })
    );
  const identity = api("");
  if (String(identity.id) !== "1414460988" || identity.private !== true || identity.full_name !== repo)
    throw Error("repository identity mismatch");
  const pr = api("pulls/" + number);
  if (
    pr.state !== "open" ||
    pr.draft ||
    pr.base.ref !== "main" ||
    pr.user.login !== repo.split("/")[0] ||
    pr.head.repo?.full_name !== repo ||
    (process.env.CI_EXPECTED_HEAD && pr.head.sha !== process.env.CI_EXPECTED_HEAD)
  )
    throw Error("ineligible PR");
  const pages = JSON.parse(
    execFileSync("gh", ["api", "--paginate", "--slurp", "repos/" + repo + "/pulls/" + number + "/files?per_page=100"], {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024
    })
  );
  const files = pages.flat().map(x => x.filename);
  // One paginated exact-head catalog also discovers workflows introduced by this PR.
  const runPages = JSON.parse(
    execFileSync(
      "gh",
      [
        "api",
        "--paginate",
        "--slurp",
        "repos/" + repo + "/actions/runs?event=pull_request&head_sha=" + pr.head.sha + "&per_page=100"
      ],
      { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }
    )
  );
  const exactRuns = runPages.flatMap(page => page.workflow_runs || []);
  const read = (side, file) =>
    Buffer.from(
      api("contents/" + file + "?ref=" + (side === "base" ? pr.base.sha : pr.head.sha)).content,
      "base64"
    ).toString("utf8");
  const required = selected(files, read);
  let success = true;
  let terminalFailure = false;
  const jobsByRun = new Map();
  for (const suite of required) {
    const run = newest(
      exactRuns.filter(
        r =>
          r.path === ".github/workflows/" + suite.workflow &&
          r.head_sha === pr.head.sha &&
          r.head_branch === pr.head.ref &&
          r.event === "pull_request"
      )
    );
    let jobs = [];
    if (run?.status === "completed" && run.conclusion === "success") {
      if (!jobsByRun.has(run.id)) {
        jobsByRun.set(run.id, api("actions/runs/" + run.id + "/jobs?per_page=100").jobs);
      }
      jobs = jobsByRun.get(run.id);
    }
    const okay = passed(suite, run, jobs, pr.head.sha, pr.head.ref);
    console.log((okay ? "PASS " : "WAIT ") + suite.workflow + " " + (run?.id || "missing"));
    success &&= okay;
    if (
      !okay &&
      run?.status === "completed" &&
      ["failure", "timed_out", "action_required", "startup_failure"].includes(run.conclusion)
    )
      terminalFailure = true;
  }
  // Fence PR updates during the API reads, even when the workflow's event head was older.
  const now = api("pulls/" + number);
  if (now.head.sha !== pr.head.sha || now.draft || now.state !== "open") return 2;
  if (success) return 0;
  return terminalFailure && process.env.CI_FAIL_FAST === "true" ? 3 : 2;
}
if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}
module.exports = { selected, newest, passed };
