"use strict";

const updates = require("../../systemUpdates");
const registry = require("../registry");
const TaskEvent = require("../../../models/TaskEvent");
const { REPO_ID } = require("../../ciEconomy");
const id = "updates";
const sha = /^[a-f0-9]{40}$/;
const hash = /^[a-f0-9]{64}$/;
const safeReason = value => (/^[a-z0-9_:-]{1,100}$/.test(value || "") ? value : "");
const statuses = {
  no_app_changes: "skipped",
  up_to_date: "skipped",
  deployed: "success",
  rolled_back: "rolled_back",
  recovery_required: "blocked",
  post_verification_pending: "blocked",
  success_unverified: "blocked",
  scope_blocked: "blocked"
};

function map(run) {
  if (
    run.repositoryId !== REPO_ID ||
    !Number.isSafeInteger(run.runId) ||
    run.runId < 1 ||
    !Number.isSafeInteger(run.attempt) ||
    run.attempt < 1 ||
    !sha.test(run.sha || "") ||
    !Number.isFinite(Date.parse(run.updatedAt))
  )
    return null;
  const completed = run.status === "completed";
  const status = completed
    ? statuses[run.outcome] || (run.conclusion === "cancelled" ? "cancelled" : "failed")
    : run.status === "in_progress"
      ? "running"
      : "queued";
  const sourceId = REPO_ID + ":" + run.runId + ":" + run.attempt;
  const hostAt = run.host?.sha === run.sha ? Date.parse(run.host.observedAt) : NaN;
  const observedAt = Math.max(Date.parse(run.updatedAt), Number.isFinite(hostAt) ? hostAt : 0);
  const version = observedAt * 4 + (status === "success" ? 3 : completed ? 2 : 1);
  const reason = safeReason(run.host?.reason) || safeReason(run.conclusion);
  const correlationId = /^[a-f0-9]{24}$/.test(run.correlation || "") ? run.correlation : "";
  const githubActor = /^[a-z0-9][a-z0-9-]{0,38}(?:\[bot\])?$/i.test(run.githubActor || "") ? run.githubActor : "";
  const evidence = run.host?.version === 1 ? run.host : null;
  return {
    kind: run.source === "auto" ? "update.deploy.auto" : "update.deploy.manual",
    source: "github",
    sourceId,
    correlationId,
    sourceVersion: version,
    nativeStatus: safeReason(run.outcome || run.status),
    status,
    outcome: safeReason(run.outcome || run.conclusion),
    stage: safeReason(run.host?.phase || run.status),
    startedAt: run.startedAt,
    occurredAt: new Date(observedAt),
    finishedAt: completed && status !== "blocked" ? run.updatedAt : null,
    blockedReason: status === "blocked" ? reason : "",
    errorCode: status === "failed" ? reason || "deployment_failed" : "",
    attempt: run.attempt,
    maxAttempts: run.attempt,
    resource: { type: "production-deployment", scope: String(REPO_ID), id: String(run.runId) },
    metadata: {
      repositoryId: REPO_ID,
      runId: run.runId,
      runAttempt: run.attempt,
      sha: run.sha,
      dispatchSource: ["admin", "auto", "github"].includes(run.source) ? run.source : "github",
      githubActor,
      baselineSha: sha.test(evidence?.baselineSha || "") ? evidence.baselineSha : null,
      observedSha: sha.test(evidence?.runtime?.deployedSha || "") ? evidence.runtime.deployedSha : null,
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

function releaseObservation(release) {
  if (release?.repositoryId !== REPO_ID || !hash.test(release.transitionId || "")) return null;
  const timestamp = Date.parse(release.transitionAt);
  if (!Number.isFinite(timestamp)) return null;
  const status = {
    UP_TO_DATE: "success",
    NO_APP_CHANGES: "skipped",
    UPDATE_AVAILABLE: "success",
    BLOCKED: "blocked",
    DRIFT: "blocked",
    UNKNOWN: "blocked"
  }[release.state];
  if (!status || (release.state === "UNKNOWN" && release.failures < 3)) return null;
  const reason = safeReason(release.reason);
  return {
    kind: "update.check",
    source: "host",
    sourceId: "analysis:" + release.transitionId + ":" + release.stateVersion,
    sourceVersion: timestamp,
    nativeStatus: release.state.toLowerCase(),
    status,
    outcome: reason,
    occurredAt: release.transitionAt,
    finishedAt: status === "blocked" ? null : release.transitionAt,
    blockedReason: status === "blocked" ? reason : "",
    resource: { type: "release-scope", scope: String(REPO_ID), id: "production" },
    metadata: { repositoryId: REPO_ID, sha: release.remoteSha },
    incident: ["UNKNOWN", "DRIFT"].includes(release.state) && Date.now() - timestamp > 120000
  };
}

async function afterApply(task, observation, assert) {
  if (!observation.incident) return;
  const source = { sourceNamespace: "update-scope-incident", sourceEventId: observation.sourceId };
  if (await TaskEvent.exists(source)) return;
  assert();
  await require("../../incidents").capture({
    level: "warn",
    message: "Production release state requires review",
    host: "production",
    module: "updates",
    error: { code: observation.blockedReason },
    targetSha: observation.metadata.sha,
    taskId: String(task._id)
  });
  assert();
  await registry.recordEvent(task._id, {
    ...source,
    type: "task.incident_linked",
    safeMessage: observation.blockedReason
  });
}

async function scan({ mode = "active", cursor = "", limit = 100 } = {}) {
  if (cursor) return { items: [], done: true, available: true };
  try {
    if (mode === "active") {
      const [snapshot, rollbacks] = await Promise.all([updates.readProduction(), hostRollbacks()]);
      if (snapshot?.transportError || snapshot?.error) throw new Error("release_history_unavailable");
      return {
        items: [...rollbacks, ...(snapshot?.runs || []).map(map).filter(Boolean)].slice(0, limit),
        done: true,
        available: true
      };
    }
    const candidate = await updates.run("update-email-status");
    const observed = releaseObservation(candidate?.release);
    return { items: observed ? [observed] : [], done: true, available: true };
  } catch {
    return { items: [], done: true, available: false, reason: "release_observation_unavailable" };
  }
}

async function get(sourceId) {
  if (sourceId.startsWith("rollback:")) return (await hostRollbacks()).find(row => row.sourceId === sourceId) || null;
  if (sourceId.startsWith("analysis:")) {
    const { release } = await updates.run("update-email-status");
    const row = releaseObservation(release);
    return row?.sourceId === sourceId ? row : null;
  }
  const snapshot = await updates.readProduction();
  if (snapshot?.transportError || snapshot?.error) return null;
  return (snapshot?.runs || []).map(map).find(row => row?.sourceId === sourceId) || null;
}

module.exports = {
  id,
  kinds: ["update.deploy.manual", "update.deploy.auto", "update.check", "update.rollback"],
  available: updates.hostAgentEnabled,
  scan,
  get,
  map,
  releaseObservation,
  rollbackObservation,
  afterApply
};
