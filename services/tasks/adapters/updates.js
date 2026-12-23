"use strict";

const updates = require("../../systemUpdates");
const SystemTask = require("../../../models/SystemTask");
const { DEFAULT_GRACE_MS } = require("../stuckDetector");
const TaskEvent = require("../../../models/TaskEvent");
const Incident = require("../../../models/Incident");
const ci = require("../../ciEconomy");
const id = "updates";
const sha = /^[a-f0-9]{40}$/;
const hash = /^[a-f0-9]{64}$/;
const safeReason = value => (/^[a-z0-9_:-]{1,100}$/.test(value || "") ? value : "");
const { assess } = require("../../releaseAssessment");

function map(run, snapshot) {
  if (
    !Number.isSafeInteger(run.repositoryId) ||
    run.repositoryId < 1 ||
    (snapshot && (run.repositoryId !== snapshot.repositoryId || run.repository !== snapshot.repository)) ||
    !Number.isSafeInteger(run.runId) ||
    run.runId < 1 ||
    !Number.isSafeInteger(run.attempt) ||
    run.attempt < 1 ||
    !sha.test(run.sha || "") ||
    !Number.isFinite(Date.parse(run.updatedAt))
  )
    return null;
  const completed = run.status === "completed";
  const assessment = assess(run, snapshot);
  const { status, activation, coordinator, outcome } = assessment;
  // A finished workflow without a production receipt remains unverified in history.
  // A deployment reported by the host can still receive its activation receipt.
  const unverified =
    completed && run.conclusion === "success" && outcome === "success_unverified" && run.outcome !== "deployed";
  const evidence = assessment.bound ? run.host : null;
  // Old unversioned progress messages carry no proof of activation.
  const progress =
    evidence ||
    (run.host?.version == null &&
    run.host?.sha === run.sha &&
    ["repositoryId", "repository", "runId", "attempt"].every(key => run.host[key] == null || run.host[key] === run[key])
      ? run.host
      : null);
  const sourceId = run.repositoryId + ":" + run.runId + ":" + run.attempt;
  const hostAt = Date.parse(assessment.observedAt || progress?.observedAt);
  const observedAt = Math.max(Date.parse(run.updatedAt), Number.isFinite(hostAt) ? hostAt : 0);
  const version = observedAt * 4 + (status === "success" ? 3 : completed ? 2 : 1);
  const reason = coordinator
    ? "recovery_coordinator_sync_failed"
    : safeReason(progress?.reason) || safeReason(status === "blocked" ? outcome : run.conclusion);
  const correlationId = /^[a-f0-9]{24}$/.test(run.correlation || "") ? run.correlation : "";
  const githubActor = /^[a-z0-9][a-z0-9-]{0,38}(?:\[bot\])?$/i.test(run.githubActor || "") ? run.githubActor : "";
  return {
    kind: run.source === "auto" ? "update.deploy.auto" : "update.deploy.manual",
    source: "github",
    sourceId,
    correlationId,
    sourceVersion: version,
    nativeStatus: safeReason(outcome || run.status),
    status,
    outcome: safeReason(outcome || run.conclusion),
    stage: safeReason(
      coordinator ? "recovery_coordinator_pending" : status === "blocked" ? outcome : progress?.phase || run.status
    ),
    startedAt: run.startedAt,
    occurredAt: new Date(observedAt),
    ...(unverified && { isTerminal: true }),
    finishedAt: completed && (status !== "blocked" || unverified) ? run.updatedAt : null,
    blockedReason: status === "blocked" ? reason : "",
    errorCode:
      status === "failed"
        ? reason || "deployment_failed"
        : status === "rolled_back"
          ? safeReason(progress?.reason)
          : "",
    attempt: run.attempt,
    maxAttempts: run.attempt,
    resource: { type: "production-deployment", scope: String(run.repositoryId), id: String(run.runId) },
    metadata: {
      repositoryId: run.repositoryId,
      runId: run.runId,
      runAttempt: run.attempt,
      sha: run.sha,
      activation,
      workflowConclusion: safeReason(run.conclusion),
      dispatchSource: ["admin", "auto", "github"].includes(run.source) ? run.source : "github",
      githubActor,
      baselineSha: sha.test(evidence?.baselineSha || "") ? evidence.baselineSha : null,
      observedSha: assessment.observedSha,
      observedAt: assessment.observedAt,
      analysisHash: hash.test(evidence?.analysisHash || "") ? evidence.analysisHash : null
    }
  };
}

function rollbackObservation(job) {
  if (
    job?.action !== "rollback" ||
    !/^[a-z0-9]+-[a-f0-9]{8}$/.test(job.id || "") ||
    !sha.test(job.target || "") ||
    !["queued", "running", "failed", "success"].includes(job.status)
  )
    return null;
  const occurredAt = job.finishedAt || job.updatedAt || job.startedAt;
  if (!Number.isFinite(Date.parse(occurredAt))) return null;
  const runtime = sha.test(job.runtimeSha || "") ? job.runtimeSha : null;
  const verified = job.status === "success" && runtime === job.target;
  const status = job.status === "success" && !verified ? "blocked" : job.status;
  const phase = safeReason(job.message);
  return {
    kind: "update.rollback",
    title: "Production rollback",
    source: "host",
    sourceId: "rollback:" + job.id,
    sourceVersion: Date.parse(occurredAt) * 4 + { queued: 0, running: 1, blocked: 2, failed: 3, success: 3 }[status],
    nativeStatus: status === "blocked" ? "success_unverified" : job.status,
    status,
    stage: phase || status,
    startedAt: job.startedAt,
    occurredAt,
    finishedAt: ["success", "failed"].includes(status) ? occurredAt : null,
    errorCode: status === "failed" ? phase || "rollback_failed" : "",
    blockedReason: status === "blocked" ? "rollback_runtime_unverified" : "",
    resource: { type: "production-rollback", id: job.id },
    metadata: {
      sha: job.target,
      baselineSha: sha.test(job.fromCommit || "") ? job.fromCommit : null,
      observedSha: runtime
    }
  };
}

async function hostRollbacks() {
  if (!updates.hostAgentEnabled()) return [];
  try {
    const snapshot = await updates.run("history");
    const jobs = new Map((snapshot?.history || []).filter(row => row.action === "rollback").map(row => [row.id, row]));
    if (snapshot?.state?.action === "rollback" && !jobs.has(snapshot.state.id))
      jobs.set(snapshot.state.id, snapshot.state);
    return [...jobs.values()].map(rollbackObservation).filter(Boolean);
  } catch {
    return [];
  }
}

async function observeReleaseIncident(release, assert, source) {
  if (
    release?.repositoryId !== source.repositoryId ||
    release.repository !== source.repository ||
    !hash.test(release.transitionId || "") ||
    !Number.isSafeInteger(release.stateVersion) ||
    !["DRIFT", "UNKNOWN"].includes(release.state) ||
    (release.state === "UNKNOWN" && release.failures < 3) ||
    !(Date.now() - Date.parse(release.transitionAt) > 120000)
  )
    return;
  const releaseCheckId = "analysis:" + source.repositoryId + ":" + release.transitionId + ":" + release.stateVersion;
  const incidents = require("../../incidents");
  const incident = {
    level: "warn",
    message: "Production release state requires review",
    host: "production",
    module: "updates",
    error: { code: safeReason(release.reason) },
    targetSha: sha.test(release.remoteSha || "") ? release.remoteSha : null,
    releaseCheckId
  };
  if (
    (await Incident.exists({
      fingerprint: incidents.fingerprint(incident),
      "sample.releaseCheckId": releaseCheckId
    })) ||
    (await TaskEvent.exists({ sourceNamespace: "update-scope-incident", sourceEventId: releaseCheckId }))
  )
    return;
  assert();
  await ci.assertCurrent(source);
  assert();
  await incidents.capture(incident);
}

async function completedAttempt(sourceId, source) {
  const match = /^([1-9]\d{0,15}):([1-9]\d{0,14}):([1-9]\d{0,3})$/.exec(sourceId);
  if (!match || Number(match[1]) !== source.repositoryId) return null;
  const run = await ci.exactRun(Number(match[2]), Number(match[3]), undefined, source.repositoryId);
  if (!run || run.path !== ".github/workflows/deploy.yml" || run.status !== "completed") return null;
  ci.requireSource(source, run);
  const deploy = run.deployment;
  if (
    !deploy ||
    deploy.status !== "completed" ||
    !run.conclusion ||
    deploy.conclusion !== run.conclusion ||
    deploy.updatedAt !== run.updatedAt
  )
    return null;
  const observation = map(deploy, source);
  return observation?.sourceId === sourceId ? observation : null;
}

// A missing heartbeat only schedules a lookup. A 404, a failed lookup or a
// still-running attempt must never cancel, unlock or complete a deployment.
const retryAfter = new Map();
async function reconcileAttempts(source, cursor, limit, assert) {
  const now = Date.now();
  for (const [key, until] of retryAfter) if (until <= now) retryAfter.delete(key);
  const prefix = String(source.repositoryId) + ":";
  if (!cursor.startsWith(prefix)) cursor = "";
  const size = Math.max(1, Math.min(2, limit));
  const cutoff = new Date(now - DEFAULT_GRACE_MS);
  const rows = await SystemTask.find({
    sourceNamespace: id,
    "metadata.repositoryId": source.repositoryId,
    kind: { $in: ["update.deploy.auto", "update.deploy.manual"] },
    status: { $in: ["running", "queued", "waiting"] },
    isTerminal: { $ne: true },
    deletedAt: null,
    erasedAt: null,
    archivedAt: null,
    _trash: { $exists: false },
    sourceId: { $gt: cursor, $nin: [...retryAfter.keys()] },
    $and: [
      { $or: [{ heartbeatAt: null }, { heartbeatAt: { $lte: cutoff } }] },
      { $or: [{ lastSeenAt: { $lte: cutoff } }, { lastSeenAt: null, updatedAt: { $lte: cutoff } }] }
    ]
  })
    .select("sourceId kind metadata.sha")
    .sort({ sourceId: 1 })
    .limit(size + 1)
    .maxTimeMS(3000)
    .lean();
  const items = [];
  for (const row of rows.slice(0, size)) {
    assert();
    if (!sha.test(row.metadata?.sha || "")) continue;
    const observation = await completedAttempt(row.sourceId, source).catch(() => null);
    assert();
    if (observation && observation.kind === row.kind && observation.metadata.sha === row.metadata.sha) {
      items.push(observation);
    } else {
      if (retryAfter.size >= 200) retryAfter.delete(retryAfter.keys().next().value);
      retryAfter.set(row.sourceId, now + DEFAULT_GRACE_MS);
    }
  }
  if (items.length) await ci.assertCurrent(source);
  return rows.length > size
    ? { items, available: true, done: false, nextCursor: rows[size - 1].sourceId }
    : { items, available: true, done: true };
}

async function scan({ mode = "active", cursor = "", limit = 100, assert = () => {} } = {}) {
  try {
    if (mode === "active") {
      if (cursor) return { items: [], done: true, available: true };
      const [snapshot, rollbacks] = await Promise.all([updates.readProduction(true), hostRollbacks()]);
      ci.sourceKey(snapshot);
      if (
        snapshot.runs?.some(run => run.repositoryId !== snapshot.repositoryId || run.repository !== snapshot.repository)
      )
        throw Error("production_run_source_mismatch");
      return {
        items: [...rollbacks, ...(snapshot?.runs || []).map(run => map(run, snapshot)).filter(Boolean)].slice(0, limit),
        done: true,
        available: true
      };
    }
    if (cursor) return await reconcileAttempts(await ci.currentSource(), cursor, limit, assert);
    const candidate = await updates.run("update-email-status");
    await ci.assertCurrent(candidate?.source);
    await observeReleaseIncident(candidate?.release, assert, candidate.source);
    return await reconcileAttempts(candidate.source, "", limit, assert);
  } catch {
    return { items: [], done: true, available: false, reason: "release_observation_unavailable" };
  }
}

async function get(sourceId) {
  if (sourceId.startsWith("rollback:")) return (await hostRollbacks()).find(row => row.sourceId === sourceId) || null;
  if (sourceId.startsWith("analysis:")) return null;
  const snapshot = await updates.readProduction(true);
  ci.sourceKey(snapshot);
  const known = (snapshot.runs || []).map(run => map(run, snapshot)).find(row => row?.sourceId === sourceId);
  return known || completedAttempt(sourceId, snapshot);
}

module.exports = {
  id,
  kinds: ["update.deploy.manual", "update.deploy.auto", "update.check", "update.rollback"],
  available: updates.hostAgentEnabled,
  scan,
  get,
  map,
  rollbackObservation
};
