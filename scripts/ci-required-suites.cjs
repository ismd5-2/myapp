#!/usr/bin/env node
"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  { execFileSync } = require("node:child_process");
const scope = require("./ci-workflow-scope");
const { editorAuthor, editorPath } = require("./ci-editor-policy.cjs");
const { authorizedAuthor, matchesIdentity } = require("./ci-repository.cjs");
const { approvedPublicSource, ownedPublicSourcePr } = require("./ci-public-source.cjs");
const { identityMatches, trustedPr, observerEditor } = require("./ci-observer-context.cjs");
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
function main({ strict = false, apiOverride, context = null } = {}) {
  const repo = context?.repository ?? process.env.REPO,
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
    context
      ? !identityMatches(context, identity)
      : !matchesIdentity(identity, repo) || (identity.private !== true && !publicSource)
  )
    throw Error("repository identity mismatch");
  const pr = api("pulls/" + number);
  const author = row => (context ? observerEditor(row, context) : editorAuthor(row));
  const editor = author(pr);
  const owner = { login: repo.split("/")[0], ...identity.owner };
  // Local to the integration branch. Never accept this base for main or deployment admission.
  const batch = "codex/studio-batch-29f13dc3";
  const expectedBase =
    strict &&
    !context &&
    process.env.GITHUB_EVENT_NAME === "pull_request" &&
    process.env.GITHUB_REPOSITORY === "ismd5-2/myapp" &&
    process.env.STUDIO_BATCH_BASE === batch &&
    process.env.GITHUB_BASE_REF === batch &&
    process.env.GITHUB_HEAD_REF === pr.head?.ref &&
    /^codex\/studio-(0[5-9]|1[0-9]|2[0-4])-/.test(pr.head.ref) &&
    process.env.CI_EXPECTED_HEAD === pr.head.sha
      ? batch
      : "main";
  const eligible = row => {
    if (context) return trustedPr(context, row);
    if (row.state !== "open" || row.draft || row.base?.ref !== expectedBase || row.head?.repo?.full_name !== repo)
      return false;
    if (
      [row.base?.repo, row.head.repo].some(
        source =>
          source &&
          ((source.id != null && source.id !== identity.id) ||
            (source.full_name != null && source.full_name !== repo) ||
            (source.private != null && source.private !== identity.private))
      )
    )
      return false;
    if (editor) return author(row);
    return publicSource ? ownedPublicSourcePr(row, owner) : authorizedAuthor(row, owner);
  };
  if (!eligible(pr) || (process.env.CI_EXPECTED_HEAD && pr.head.sha !== process.env.CI_EXPECTED_HEAD))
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
        [r.repository, r.head_repository].every(
          source => !source || (source.id === identity.id && source.full_name === repo)
        ) &&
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
    if (!context) console.log((okay ? "PASS " : "WAIT ") + suite.workflow + " " + (run?.id || "missing"));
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
    !eligible(now) ||
    now.user?.id !== pr.user?.id ||
    (strict &&
      (now.base.sha !== pr.base.sha ||
        now.base.ref !== expectedBase ||
        now.head.repo?.full_name !== repo ||
        now.user.login !== pr.user.login ||
        (editor &&
          (!author(now) ||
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
