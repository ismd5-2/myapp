#!/usr/bin/env node
"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  { execFileSync } = require("node:child_process");
const scope = require("./ci-workflow-scope");
const { editorAuthor, editorPath } = require("./ci-editor-policy.cjs");
const manifest = require("../ops/ci-required-suites.json");
const publicSourceRepository = "ismd5-2/myapp";
const publicSourceOwnerId = 362780920;

function approvedPublicSource(identity, repo) {
  return (
    repo === publicSourceRepository &&
    identity.private === false &&
    identity.visibility === "public" &&
    identity.default_branch === "main" &&
    identity.fork === false &&
    identity.archived === false &&
    identity.owner?.id === publicSourceOwnerId &&
    identity.owner?.login === "ismd5-2" &&
    identity.owner?.type === "User"
  );
}

function ownedPublicSourcePr(pr, repo) {
  return (
    pr.user?.id === publicSourceOwnerId &&
    pr.user?.login === "ismd5-2" &&
    pr.user?.type === "User" &&
    [pr.base.repo, pr.head.repo].every(value => value?.id === 1414460988 && value.full_name === repo)
  );
}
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
function main({ strict = false, apiOverride } = {}) {
  const repo = process.env.REPO,
    number = process.env.PR_NUMBER;
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repo || "") || !/^\d+$/.test(number || ""))
    throw Error("canonical PR required");
  const api =
    apiOverride ||
    (route =>
      JSON.parse(
        execFileSync("gh", ["api", "repos/" + repo + (route ? "/" + route : "")], {
          encoding: "utf8",
          maxBuffer: 8 * 1024 * 1024
        })
      ));
  const identity = api("");
  const publicSource = approvedPublicSource(identity, repo);
  if (
    String(identity.id) !== "1414460988" ||
    identity.full_name !== repo ||
    (identity.private !== true && !publicSource)
  )
    throw Error("repository identity mismatch");
  const pr = api("pulls/" + number);
  const editor = editorAuthor(pr);
  if (
    pr.state !== "open" ||
    pr.draft ||
    pr.base.ref !== "main" ||
    (publicSource && !ownedPublicSourcePr(pr, repo)) ||
    (!editor && pr.user.login !== repo.split("/")[0]) ||
    pr.head.repo?.full_name !== repo ||
    (process.env.CI_EXPECTED_HEAD && pr.head.sha !== process.env.CI_EXPECTED_HEAD)
  )
    throw Error("ineligible PR");
  const pages = apiOverride
    ? api("pulls/" + number + "/files?per_page=100", true)
    : JSON.parse(
        execFileSync(
          "gh",
          ["api", "--paginate", "--slurp", "repos/" + repo + "/pulls/" + number + "/files?per_page=100"],
          {
            encoding: "utf8",
            maxBuffer: 8 * 1024 * 1024
          }
        )
      );
  const changes = pages.flat();
  if (
    (strict || editor) &&
    (!Number.isSafeInteger(pr.changed_files) || changes.length !== pr.changed_files || changes.length >= 3000)
  )
    throw Error("changed-file catalog incomplete");
  const files = [...new Set(changes.flatMap(x => [x.filename, ...(x.previous_filename ? [x.previous_filename] : [])]))];
  if (files.some(file => typeof file !== "string" || !file)) throw Error("invalid changed file");
  if (editor && (!strict || !files.length || !files.every(editorPath))) throw Error("editor scope rejected");
  // One paginated exact-head catalog also discovers workflows introduced by this PR.
  const runPages = apiOverride
    ? api("actions/runs?event=pull_request&head_sha=" + pr.head.sha + "&per_page=100", true)
    : JSON.parse(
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
  if (strict && runPages[0]?.total_count !== exactRuns.length) throw Error("run catalog incomplete");
  const read = (side, file) =>
    Buffer.from(
      api("contents/" + file + "?ref=" + (side === "base" ? pr.base.sha : pr.head.sha)).content,
      "base64"
    ).toString("utf8");
  const candidates = selected(files, read).map(suite => {
    const runs = exactRuns.filter(
      r =>
        r.path === ".github/workflows/" + suite.workflow &&
        r.head_sha === pr.head.sha &&
        r.head_branch === pr.head.ref &&
        r.event === "pull_request"
    );
    return { suite, run: strict ? runs.sort((a, b) => b.id - a.id)[0] : newest(runs) };
  });
  // Wait for every required run before fetching job details for any of them.
  const allRunsSuccessful = candidates.every(({ run }) => run?.status === "completed" && run.conclusion === "success");
  let success = allRunsSuccessful;
  let terminalFailure = false;
  const jobsByRun = new Map();
  for (const { suite, run } of candidates) {
    let jobs = [];
    if (allRunsSuccessful) {
      if (!jobsByRun.has(run.id)) {
        const route = "actions/runs/" + run.id + (strict ? "/attempts/" + run.run_attempt : "") + "/jobs?per_page=100";
        if (strict && (!Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1))
          throw Error("attempt unavailable");
        const data = api(route);
        if (
          strict &&
          (data.total_count !== data.jobs?.length ||
            data.jobs.some(job => job.run_id !== run.id || job.run_attempt !== run.run_attempt))
        )
          throw Error("attempt job catalog incomplete");
        jobsByRun.set(run.id, data.jobs);
      }
      jobs = jobsByRun.get(run.id);
    }
    const okay =
      allRunsSuccessful &&
      passed(suite, run, jobs, pr.head.sha, pr.head.ref) &&
      (!strict || suite.jobs.every(name => jobs.filter(job => job.name === name).length === 1));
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
  if (
    now.head.sha !== pr.head.sha ||
    now.draft ||
    now.state !== "open" ||
    (publicSource && !ownedPublicSourcePr(now, repo)) ||
    (strict &&
      (now.base.sha !== pr.base.sha ||
        now.base.ref !== "main" ||
        now.head.repo?.full_name !== repo ||
        now.user.login !== pr.user.login ||
        (editor &&
          (!editorAuthor(now) ||
            now.head.ref !== pr.head.ref ||
            JSON.stringify((now.labels || []).map(l => l.name).sort()) !==
              JSON.stringify((pr.labels || []).map(l => l.name).sort())))))
  )
    return 2;
  if (success) return 0;
  return terminalFailure && process.env.CI_FAIL_FAST === "true" ? 3 : 2;
}
if (require.main === module) {
  try {
    process.exitCode = main({ strict: process.env.CI_STRICT_EVIDENCE === "true" });
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}
module.exports = { selected, newest, passed, main };
