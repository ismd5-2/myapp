"use strict";
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const manifest = require("../ops/ci-required-suites.json");
const groups = require("../ops/ci-consolidated-suites.json");
const scope = require("../scripts/ci-workflow-scope");
function sourceKey(source) {
  if (
    !Number.isSafeInteger(source?.repositoryId) ||
    source.repositoryId < 1 ||
    !/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(source.repository || "") ||
    !/^[a-f0-9]{64}$/.test(source.generation || "") ||
    source.transportError ||
    source.error
  )
    throw Error("production_source_unverified");
  return [source.repositoryId, source.repository, source.generation].join(":");
}
function requireSource(expected, actual) {
  if (sourceKey(expected) !== sourceKey(actual)) throw Error("production_source_changed");
}
async function currentSource() {
  const snapshot = await require("./systemUpdates").readProduction(true);
  sourceKey(snapshot);
  const { repositoryId, repository, generation } = snapshot;
  return { repositoryId, repository, generation };
}
async function assertCurrent(source) {
  requireSource(source, await currentSource());
}
const modes = Object.freeze({
  economy: { label: null, description: "Targeted checks + every mandatory feature, lab and release gate" },
  standard: { label: "ci-standard", description: "Economy + all unit tests in PR CI" },
  full: { label: "full-ci-required", description: "Standard + explicit exact-head Full CI evidence before merge" }
});
function mode(labels = []) {
  return labels.includes(modes.full.label) ? "full" : labels.includes(modes.standard.label) ? "standard" : "economy";
}
function classify(file) {
  if (
    /(auth|security|passkey|totp|session|permission|credential|wallet|payment|deposit|bank|backup|restore|recovery|trash|retention|database|migration|storage|fencing|idempot|rollback|deploy|release|ci-|task-center|incident|repair|lock|secret|keyring|key-rotation|webhook|commerce|order)/i.test(
      file
    )
  )
    return "P0";
  // P2 is advisory, not an authorization to skip or delete.
  if (
    /^(?:test\/browser\/(?:ui8-skeleton|ui5-clipboard|ui3-theme-control)\.browser\.test\.js|test\/unit\/(?:loading-ui|theme-system-mode|announcement-theme)\.test\.js)$/.test(
      file
    )
  )
    return "P2";
  if (/(android|assistant|addon|toolbox|seo|analytics|studio|telegram|pwa|ui[0-9]|theme|layout|qr)/i.test(file))
    return "P1";
  return "P0";
}
function describe(file) {
  const priority = classify(file);
  const consolidated = Object.entries(groups).flatMap(([group, list]) =>
    list
      .filter(s => s.tests?.includes(file) || s.paths.some(p => scope.matches(p, file, true)))
      .map(s => group + ":" + s.id)
  );
  const suites = [
    ...new Set([
      ...consolidated,
      ...manifest.suites.filter(s => s.paths.some(p => scope.matches(p, file, true))).map(s => s.workflow)
    ])
  ];
  return {
    file,
    priority,
    suites,
    mandatory: priority === "P0",
    selectable: require("./ciSelection").selectable(file)
  };
}
function inventory() {
  const out = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (entry.isSymbolicLink() || ["node_modules", ".git", "build", ".gradle"].includes(entry.name)) continue;
      const name = dir + "/" + entry.name;
      if (entry.isDirectory()) walk(name);
      else if (
        /(?:\.test\.(?:js|py|cjs|mjs|ts)$|\/tests\/test_.*\.py$|\/src\/test\/.*Test\.kt$)/.test(name) ||
        (dir.startsWith("scripts") &&
          !["ci-test-registry.js", "ci-ui-tests.js"].includes(entry.name) &&
          /(?:test|smoke).*\.(?:js|php|sh|py)$/.test(entry.name))
      ) {
        out.push(describe(name));
      }
    }
  }
  for (const dir of ["test", "android", "standalone-installer", "scripts"]) {
    if (fs.existsSync(path.join(root, dir))) walk(dir);
  }
  return out.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}
let catalog;
function registry({ priority = "", page = 1, query = "", pageSize = 50 } = {}) {
  catalog ||= require("../ops/ci-test-registry.json").files.map(describe);
  const filtered = catalog.filter(
    x => (!priority || x.priority === priority) && (!query || x.file.toLowerCase().includes(query.toLowerCase()))
  );
  return {
    modes,
    total: catalog.length,
    matched: filtered.length,
    page,
    pageSize,
    counts: Object.fromEntries(["P0", "P1", "P2"].map(p => [p, catalog.filter(x => x.priority === p).length])),
    entries: filtered.slice((page - 1) * pageSize, page * pageSize),
    requiredSuites: manifest.suites.length,
    classification: "advisory; unknown defaults to P0; never modifies gates"
  };
}
function validRun(r) {
  return (
    r &&
    /^[1-9]\d{0,14}$/.test(String(r.id)) &&
    Number.isSafeInteger(Number(r.attempt)) &&
    Number(r.attempt) >= 1 &&
    /^[a-f0-9]{40}$/.test(r.sha || "") &&
    /^\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml$/.test(r.path || "") &&
    Number.isFinite(Date.parse(r.updatedAt)) &&
    Number.isFinite(Date.parse(r.createdAt))
  );
}
let cached;
const pending = new Map();
async function runs(read = require("./systemUpdates").run, now = Date.now()) {
  const source = await currentSource();
  const key = sourceKey(source);
  if (cached?.key === key && now - cached.at < 60000) return cached.data;
  if (!pending.has(key))
    pending.set(
      key,
      (async () => {
        const result = await read("ci-economy-runs");
        requireSource(source, result);
        if (!Array.isArray(result.runs) || result.runs.length > 30 || result.runs.some(r => !validRun(r)))
          throw Error("ci_runs_invalid");
        await assertCurrent(source);
        const data = { ...result, runs: result.runs.map(run => ({ ...run, ...source })) };
        cached = { key, at: Date.now(), data };
        return data;
      })().finally(() => pending.delete(key))
    );
  return pending.get(key);
}
const jobsCache = new Map();
const inFlight = new Map();
async function exactRun(id, attempt, read = require("./systemUpdates").run, expectedId) {
  if (!/^[1-9]\d{0,14}$/.test(String(id)) || !/^[1-9]\d{0,3}$/.test(String(attempt)))
    throw Error("ci_run_identity_invalid");
  const source = await currentSource();
  if (expectedId !== undefined && source.repositoryId !== expectedId) return null;
  const data = await read("ci-economy-run " + id + " " + attempt);
  requireSource(source, data);
  await assertCurrent(source);
  if (data.run === null) return null;
  if (!validRun(data.run) || data.run.id !== Number(id) || data.run.attempt !== Number(attempt))
    throw Error("ci_run_identity_mismatch");
  return { ...data.run, ...source };
}
async function jobs(run, read = require("./systemUpdates").run) {
  const source = await currentSource();
  if (run.repositoryId !== source.repositoryId) throw Error("ci_jobs_source_mismatch");
  if (run.generation) requireSource(run, source);
  const key = sourceKey(source) + ":" + run.id + ":" + run.attempt;
  const old = jobsCache.get(key);
  if (
    old &&
    (!run.sha || old.data.sha === run.sha) &&
    (old.terminal || run.status !== "completed") &&
    Date.now() - old.at < (old.terminal ? 300000 : 30000)
  )
    return old.data;
  if (!inFlight.has(key))
    inFlight.set(
      key,
      (async () => {
        const data = await read("ci-economy-jobs " + run.id + " " + run.attempt);
        if (
          data?.repositoryId !== source.repositoryId ||
          (run.sha && data.sha !== run.sha) ||
          Number(data.runId) !== Number(run.id) ||
          Number(data.attempt) !== Number(run.attempt) ||
          !Array.isArray(data.jobs) ||
          data.jobs.length > 100
        )
          throw Error("ci_jobs_invalid");
        requireSource(source, data);
        await assertCurrent(source);
        jobsCache.set(key, { at: Date.now(), data, terminal: (data.status || run.status) === "completed" });
        if (jobsCache.size > 100) jobsCache.delete(jobsCache.keys().next().value);
        return data;
      })().finally(() => inFlight.delete(key))
    );
  const result = await inFlight.get(key);
  if (run.sha && result.sha !== run.sha) throw Error("ci_jobs_sha_mismatch");
  return result;
}
function summarize(samples, budget = 0) {
  const byWorkflow = {};
  const seen = new Set();
  let hostedSeconds = 0,
    selfHostedSeconds = 0,
    unknownSeconds = 0,
    failed = 0,
    completed = 0,
    unmeasured = 0;
  for (const { run, data } of samples) {
    const row = (byWorkflow[run.path] ||= {
      workflow: run.path,
      runs: 0,
      failed: 0,
      hostedSeconds: 0,
      selfHostedSeconds: 0,
      unknownSeconds: 0
    });
    row.runs++;
    if (run.status === "completed") {
      completed++;
      if (run.conclusion !== "success" && run.conclusion !== "skipped") {
        failed++;
        row.failed++;
      }
    }
    if (!data || data.truncated) unmeasured++;
    for (const job of data?.jobs || []) {
      const key = run.id + ":" + run.attempt + ":" + job.id;
      if (
        !/^[1-9]\d{0,14}$/.test(String(job.id)) ||
        seen.has(key) ||
        job.status !== "completed" ||
        job.conclusion === "skipped"
      )
        continue;
      seen.add(key);
      const start = Date.parse(job.startedAt),
        end = Date.parse(job.finishedAt);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
        unmeasured++;
        continue;
      }
      const seconds = (end - start) / 1000;
      if (job.runner === "hosted") {
        hostedSeconds += seconds;
        row.hostedSeconds += seconds;
      } else if (job.runner === "self-hosted") {
        selfHostedSeconds += seconds;
        row.selfHostedSeconds += seconds;
      } else {
        unknownSeconds += seconds;
        row.unknownSeconds += seconds;
      }
    }
  }
  const hostedMinutes = hostedSeconds / 60;
  return {
    sampleRuns: samples.length,
    completed,
    failed,
    failureRate: completed ? failed / completed : null,
    unmeasured,
    hostedMinutes,
    selfHostedMinutes: selfHostedSeconds / 60,
    unknownMinutes: unknownSeconds / 60,
    budgetMinutes: budget || null,
    budgetSampleRatio: budget ? hostedMinutes / budget : null,
    alerts: [
      ...(budget && hostedMinutes >= budget * 0.8 ? ["sample_hosted_minutes_near_budget"] : []),
      ...(completed >= 3 && failed / completed >= 0.3 ? ["high_sample_failure_rate"] : []),
      ...(samples.some(s =>
        s.data?.jobs?.some(j => j.runner === "hosted" && Date.parse(j.finishedAt) - Date.parse(j.startedAt) > 900000)
      )
        ? ["long_hosted_job"]
        : [])
    ],
    workflows: Object.values(byWorkflow).sort((a, b) => b.hostedSeconds - a.hostedSeconds),
    billingVerified: false,
    coverage: "bounded recent completed runs, latest attempt only; elapsed time, not billed minutes or monthly usage"
  };
}
async function recordMetrics(samples, Model = require("../models/CiRunMetric"), now = new Date()) {
  if (typeof Model.init === "function") await Model.init();
  for (const { run, data } of samples) {
    if (!validRun(run) || run.status !== "completed" || !data || data.truncated) continue;
    requireSource(run, data);
    if (data.sha !== run.sha || data.runId !== run.id || data.attempt !== run.attempt)
      throw Error("ci_metric_identity_mismatch");
    const value = summarize([{ run, data }]);
    if (value.unmeasured) continue;
    const expiresAt = new Date(now.getTime() + 90 * 86400000);
    await assertCurrent(run);
    await Model.updateOne(
      { repositoryId: run.repositoryId, runId: Number(run.id), attempt: Number(run.attempt) },
      {
        $set: {
          workflow: run.path,
          conclusion: run.conclusion || "unknown",
          completedAt: new Date(run.updatedAt),
          hostedSeconds: Math.round(value.hostedMinutes * 60),
          selfHostedSeconds: Math.round(value.selfHostedMinutes * 60),
          unknownSeconds: Math.round(value.unknownMinutes * 60),
          observedAt: now,
          expiresAt
        }
      },
      { upsert: true }
    );
  }
}
async function monthMetrics(budget = 0, Model = require("../models/CiRunMetric"), now = new Date(), expected) {
  const source = await currentSource();
  if (expected) requireSource(expected, source);
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const data = await Model.aggregate([
    { $match: { repositoryId: source.repositoryId, completedAt: { $gte: since, $lte: now } } },
    {
      $group: {
        _id: null,
        runs: { $sum: 1 },
        hostedSeconds: { $sum: "$hostedSeconds" },
        selfHostedSeconds: { $sum: "$selfHostedSeconds" },
        unknownSeconds: { $sum: "$unknownSeconds" }
      }
    }
  ]);
  const row = data[0] || {};
  const hostedMinutes = (row.hostedSeconds || 0) / 60;
  return {
    available: true,
    since: since.toISOString(),
    observedAttempts: row.runs || 0,
    hostedMinutes,
    selfHostedMinutes: (row.selfHostedSeconds || 0) / 60,
    unknownMinutes: (row.unknownSeconds || 0) / 60,
    budgetMinutes: budget || null,
    nearReferenceBudget: Boolean(budget && hostedMinutes >= budget * 0.8),
    billingVerified: false,
    coverage: "Observed attempts only; incomplete month, grouped by run completion UTC; not billed usage"
  };
}
// Piggyback on the existing distributed Task Center reconciliation lock.
// Default off until host permissions/latency have been validated in production.
let sampling;
async function collectRecent(source, now = new Date()) {
  if (
    process.env.CI_ECONOMY_AUTO_SAMPLE !== "true" ||
    require("mongoose").connection.readyState !== 1 ||
    (sampling?.key === sourceKey(source) && now.getTime() < sampling.next)
  )
    return false;
  sampling = { key: sourceKey(source), next: now.getTime() + 5 * 60000 };
  const Model = require("../models/CiRunMetric");
  const candidates = source.runs.filter(r => r.status === "completed" && r.conclusion !== "skipped" && validRun(r));
  if (!candidates.length) return false;
  const existing = await Model.find({
    repositoryId: source.repositoryId,
    runId: { $in: candidates.map(r => Number(r.id)) }
  })
    .select("runId attempt")
    .lean();
  const seen = new Set(existing.map(r => r.runId + ":" + r.attempt));
  const run = candidates.find(r => !seen.has(r.id + ":" + r.attempt));
  if (!run) return false;
  await recordMetrics([{ run, data: await jobs(run) }], Model, now);
  return true;
}
async function report(budget = 0) {
  const source = await runs();
  const selected = source.runs.filter(r => r.status === "completed" && r.conclusion !== "skipped").slice(0, 5);
  const samples = [];
  // Bound API work: five job queries, at most two concurrent, cached for five minutes.
  for (let i = 0; i < selected.length; i += 2)
    samples.push(
      ...(await Promise.all(
        selected.slice(i, i + 2).map(async run => ({ run, data: await jobs(run).catch(() => null) }))
      ))
    );
  let month = { available: false, billingVerified: false };
  try {
    if (require("mongoose").connection.readyState === 1) {
      await recordMetrics(samples);
      month = await monthMetrics(budget, undefined, undefined, source);
    }
  } catch {
    /* live sample remains available; persistent metrics explicitly unavailable */
  }
  await assertCurrent(source);
  return {
    month,
    automaticSampling: process.env.CI_ECONOMY_AUTO_SAMPLE === "true",
    ...summarize(samples, budget),
    repository: source.repository,
    checkedAt: source.checkedAt,
    history: source.runs.map(({ id, attempt, path, status, conclusion, createdAt, updatedAt }) => ({
      id,
      attempt,
      path,
      status,
      conclusion,
      createdAt,
      updatedAt
    }))
  };
}
module.exports = {
  registry,
  inventory,
  classify,
  mode,
  modes,
  runs,
  exactRun,
  jobs,
  summarize,
  report,
  validRun,
  currentSource,
  requireSource,
  assertCurrent,
  sourceKey,
  recordMetrics,
  monthMetrics,
  collectRecent
};
