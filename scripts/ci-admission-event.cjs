"use strict";
// Treat workflow_run as a wake-up hint, never as evidence of success.
const { createHash } = require("node:crypto");
const manifest = require("../ops/ci-required-suites.json");
const { publicSourceIdentity, ownedPublicSourcePr } = require("./ci-public-source.cjs");
const { repositoryMatches } = require("./ci-observer-context.cjs");
const {repositoryId: REPO_ID} = require("./ci-repository.cjs").repositoryContext();
const SHA = /^[a-f0-9]{40}$/;
const isSha = value => typeof value === "string" && SHA.test(value);
const paths = new Set([
  ".github/workflows/ci.yml",
  ".github/workflows/quangpro-lab-ci.yml",
  ...manifest.suites.map(s => ".github/workflows/" + s.workflow)
]);
const id = n => Number.isSafeInteger(n) && n > 0;
const terminal = new Set([
  "success",
  "failure",
  "cancelled",
  "timed_out",
  "action_required",
  "startup_failure",
  "skipped",
  "neutral",
  "stale"
]);
function classify(payload, { allowPublic = false, context = null, hint = false } = {}) {
  const r = payload?.workflow_run;
  const source = payload?.repository;
  const repoId = context?.repositoryId ?? (hint ? source?.id : REPO_ID);
  const publicSource = context || hint ? source?.private === false : allowPublic && publicSourceIdentity(source);
  if (context && !repositoryMatches(context, source)) return null;
  if (
    payload?.action !== "completed" ||
    !id(repoId) ||
    source?.id !== repoId ||
    (source.private !== true && !publicSource) ||
    !r ||
    !paths.has(r.path) ||
    r.event !== "pull_request" ||
    r.status !== "completed" ||
    !terminal.has(r.conclusion) ||
    !id(r.id) ||
    !id(r.run_attempt) ||
    !isSha(r.head_sha) ||
    r.head_repository?.id !== repoId ||
    r.repository?.id !== repoId ||
    !Array.isArray(r.pull_requests) ||
    r.pull_requests.length !== 1
  )
    return null;
  const p = r.pull_requests[0];
  if (
    !id(p?.number) ||
    p.head?.repo?.id !== repoId ||
    p.base?.repo?.id !== repoId ||
    p.base?.ref !== (context?.branch ?? "main") ||
    !isSha(p.head?.sha) ||
    !isSha(p.base?.sha) ||
    typeof p.head?.ref !== "string" ||
    !p.head.ref ||
    p.head.ref !== r.head_branch ||
    (!context && !hint && /^editor\/[a-f0-9]{24}$/.test(p.head.ref))
  )
    return null;
  const lab = r.path === ".github/workflows/quangpro-lab-ci.yml";
  if (lab ? r.display_title !== "Lab CI " + p.head.sha : r.head_sha !== p.head.sha) return null;
  return {
    repo_id: repoId,
    ...(publicSource ? { public_source: true } : {}),
    pr: p.number,
    sha: p.head.sha,
    base: p.base.sha,
    branch: p.head.ref,
    run: r.id,
    attempt: r.run_attempt,
    path: r.path,
    run_sha: r.head_sha,
    conclusion: r.conclusion,
    key: [repoId, r.id, r.run_attempt, p.number].join(":")
  };
}
function current(event, run, pr, context = null) {
  const repoId = context?.repositoryId ?? REPO_ID;
  return Boolean(
    event &&
    run &&
    pr &&
    run.id === event.run &&
    run.run_attempt === event.attempt &&
    run.path === event.path &&
    run.head_sha === event.run_sha &&
    run.head_branch === event.branch &&
    run.event === "pull_request" &&
    run.status === "completed" &&
    run.conclusion === event.conclusion &&
    run.repository?.id === repoId &&
    run.head_repository?.id === repoId &&
    (event.path !== ".github/workflows/quangpro-lab-ci.yml" || run.display_title === "Lab CI " + event.sha) &&
    pr.number === event.pr &&
    pr.state === "open" &&
    pr.draft === false &&
    pr.head?.repo?.id === repoId &&
    (context
      ? repositoryMatches(context, pr.head?.repo) && repositoryMatches(context, pr.base?.repo)
      : event.public_source
        ? ownedPublicSourcePr(pr)
        : pr.head?.repo?.private === true) &&
    pr.base?.repo?.id === repoId &&
    pr.base?.ref === (context?.branch ?? "main") &&
    pr.head?.ref === event.branch &&
    pr.head?.sha === event.sha &&
    pr.base?.sha === event.base
  );
}
function catalogFingerprint(rows) {
  if (
    !Array.isArray(rows) ||
    rows.some(r => !id(r.id) || !id(r.run_attempt)) ||
    new Set(rows.map(r => r.id)).size !== rows.length
  )
    throw Error("invalid run catalog");
  const canonical = rows
    .map(r => [
      r.id,
      r.run_attempt,
      r.path,
      r.event,
      r.head_sha,
      r.head_branch,
      r.display_title,
      r.status,
      r.conclusion
    ])
    .sort((a, b) => a[0] - b[0]);
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
module.exports = { classify, current, catalogFingerprint };
