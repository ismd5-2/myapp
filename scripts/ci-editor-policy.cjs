"use strict";
// The host publishes verified App metadata to a repository variable. Workflows
// pass it through vars, never through PR-controlled inputs or files.
const { repositoryId: REPO_ID } = require("./ci-repository.cjs").repositoryContext();
const BRANCH = /^editor\/[a-f0-9]{24}$/;
const SHA = /^[a-f0-9]{40}$/;
function editorIdentity(raw = process.env.ISMD5_EDITOR_APP_IDENTITY || process.env.QUANGIT_EDITOR_APP_IDENTITY || "") {
  if (!raw || !REPO_ID) return null;
  try {
    const value = JSON.parse(raw);
    if (
      value.repositoryId !== REPO_ID ||
      !Number.isSafeInteger(value.botId) ||
      value.botId < 1 ||
      !/^[1-9][0-9]{0,15}$/.test(value.appId || "") ||
      !/^[A-Za-z0-9_-]{1,100}\[bot\]$/.test(value.botLogin || "") ||
      !Number.isSafeInteger(value.revision) ||
      value.revision < 1
    )
      return null;
    return value;
  } catch {
    return null;
  }
}
function editorAuthor(pr, identity = editorIdentity(), matchesRepository = null, branch = "main") {
  const head = pr.head?.repo,
    base = pr.base?.repo;
  const privateSource = head?.private === true && base?.private !== false;
  const publicSource =
    head?.private === false &&
    base?.private === false &&
    head.full_name === require("./ci-repository.cjs").repositoryContext().repository &&
    base.full_name === head.full_name;
  return (
    identity !== null &&
    pr.user?.id === identity.botId &&
    (!identity.botLogin || pr.user?.login === identity.botLogin) &&
    pr.user?.type === "Bot" &&
    BRANCH.test(pr.head?.ref || "") &&
    (matchesRepository
      ? matchesRepository(head) && matchesRepository(base)
      : !!REPO_ID && head?.id === REPO_ID && base?.id === REPO_ID && (privateSource || publicSource)) &&
    (!head.full_name || !base.full_name || head.full_name === base.full_name) &&
    pr.base?.ref === branch &&
    SHA.test(pr.head?.sha || "") &&
    SHA.test(pr.base?.sha || "")
  );
}
const protectedParts = new Set([
  ".git",
  "node_modules",
  ".history",
  ".lock",
  ".staging",
  ".repository",
  ".baseline.json",
  ".publication.json",
  ".tools.json",
  ".sync-conflicts.json",
  ".editor-base.json",
  ".env"
]);

function editorPath(name) {
  if (typeof name !== "string" || Buffer.byteLength(name) > 500 || /[\\\x00-\x1f]/.test(name)) return false;
  if (/^(?:addon-data|uploads|backups|public\/uploads|locales\/runtime)(?:\/|$)/i.test(name)) return false;
  return name.split("/").every(part => {
    const key = part.toLowerCase();
    return (
      part &&
      key !== "." &&
      key !== ".." &&
      Buffer.byteLength(part) <= 180 &&
      !protectedParts.has(key) &&
      (!key.startsWith(".env.") || key === ".env.example")
    );
  });
}

function editorReleaseGatePath(name) {
  return /^(?:\.github\/|scripts\/|test\/|ops\/|deploy\/|Dockerfile$|deploy\.sh$|\.dockerignore$|docker-compose[^/]*\.ya?ml$)/i.test(
    name
  );
}
module.exports = { REPO_ID, editorIdentity, editorAuthor, editorPath };

// Merged editor PRs get a narrower provenance contract than human owners.
// This is read-only evidence; exact-main CI and verified release Lab evidence
// remain mandatory. Editor PRs without trusted Lab proof use the main Lab.
function mergedEditor(pr, sha, { ownerId, paths = [] } = {}) {
  const merger = pr.merged_by;
  const reviewed = Number.isSafeInteger(ownerId) && ownerId > 0 && merger?.type === "User" && merger.id === ownerId;
  const automatic =
    merger?.type === "Bot" && merger.id === editorIdentity()?.botId && !paths.some(editorReleaseGatePath);
  return (
    editorAuthor(pr) &&
    pr.state === "closed" &&
    pr.merged === true &&
    !!pr.merged_at &&
    pr.merge_commit_sha === sha &&
    (reviewed || automatic) &&
    !(pr.labels || []).some(l => l.name === "full-ci-required")
  );
}
function editorRunEvidence(pr, catalog, jobCatalog) {
  const runs = catalog.workflow_runs;
  if (
    !Array.isArray(runs) ||
    catalog.total_count !== runs.length ||
    runs.length > 100 ||
    new Set(runs.map(r => r.id)).size !== runs.length
  )
    return false;
  const latest = new Map();
  for (const r of runs) {
    if (r.head_sha !== pr.head.sha || r.head_branch !== pr.head.ref || r.event !== "pull_request") return false;
    if (!latest.has(r.path) || latest.get(r.path).id < r.id) latest.set(r.path, r);
  }
  const run = latest.get(".github/workflows/ci.yml");
  if (!run || !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) return false;
  for (const r of latest.values()) {
    if (r.status !== "completed") return false;
    if (r.path === ".github/workflows/quangpro-lab-ci.yml" && r.conclusion === "skipped") continue;
    if (r.conclusion !== "success") return false;
  }
  const jobs = jobCatalog.jobs;
  if (
    !Array.isArray(jobs) ||
    jobCatalog.total_count !== jobs.length ||
    jobs.length > 100 ||
    new Set(jobs.map(j => j.id)).size !== jobs.length ||
    !jobs.every(j => j.run_id === run.id && j.run_attempt === run.run_attempt)
  )
    return false;
  const passed = (name, steps) => {
    const j = jobs.filter(x => x.name === name);
    return (
      j.length === 1 &&
      j[0].status === "completed" &&
      j[0].conclusion === "success" &&
      steps.every(step => {
        const s = (j[0].steps || []).filter(x => x.name === step);
        return s.length === 1 && s[0].conclusion === "success";
      })
    );
  };
  const steps = [
    "Run targeted PR checks",
    "Verify checked-in Test Registry",
    "Verify required exact-head feature suites"
  ];
  if ((pr.labels || []).some(l => l.name === "ci-standard")) steps.push("Standard or Full mode additional unit checks");
  const routing = jobs.some(job => job.name === "CI scope and admission routing")
    ? passed("CI scope and admission routing", [
        "Determine conservative PR contract scope",
        "Select exact-head admission backend"
      ])
    : passed("Native contract tests", []);
  return passed("Fast checks", steps) && routing;
}
function verifyMerged(repo, sha, number, owner) {
  const { execFileSync } = require("node:child_process");
  if (
    !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repo || "") ||
    !SHA.test(sha || "") ||
    !/^[1-9][0-9]{0,9}$/.test(number || "")
  )
    return false;
  const api = path =>
    JSON.parse(execFileSync("gh", ["api", "repos/" + repo + path], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }));
  const pr = api("/pulls/" + number);
  if (pr.number !== Number(number)) return false;
  const names = execFileSync("git", ["diff", "--no-renames", "--name-only", "-z", sha + "^", sha], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
  if (!names.length || !names.every(editorPath) || !mergedEditor(pr, sha, { ownerId: Number(owner), paths: names }))
    return false;
  const catalog = api("/actions/runs?event=pull_request&head_sha=" + pr.head.sha + "&per_page=100");
  const run = (catalog.workflow_runs || [])
    .filter(r => r.path === ".github/workflows/ci.yml" && r.head_sha === pr.head.sha && r.head_branch === pr.head.ref)
    .sort((a, b) => b.id - a.id)[0];
  if (!run || !Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1)
    return false;
  const jobs = api("/actions/runs/" + run.id + "/attempts/" + run.run_attempt + "/jobs?per_page=100");
  return editorRunEvidence(pr, catalog, jobs);
}
module.exports.mergedEditor = mergedEditor;
module.exports.editorRunEvidence = editorRunEvidence;
if (require.main === module) {
  try {
    if (!verifyMerged(...process.argv.slice(2))) throw Error("unverified editor provenance");
    console.log("Exact editor App merge and hosted CI evidence verified");
  } catch {
    console.error("Editor App release provenance rejected");
    process.exitCode = 1;
  }
}
