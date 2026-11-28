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
  const version = Date.parse(run.updatedAt) * 4 + (status === "success" ? 3 : completed ? 2 : 1);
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
    occurredAt: run.updatedAt,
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
      const snapshot = await updates.readProduction();
      if (snapshot?.transportError || snapshot?.error) throw new Error("release_history_unavailable");
      return { items: (snapshot?.runs || []).map(map).filter(Boolean).slice(0, limit), done: true, available: true };
    }
    const candidate = await updates.run("update-email-status");
    const observed = releaseObservation(candidate?.release);
    return { items: observed ? [observed] : [], done: true, available: true };
  } catch {
    return { items: [], done: true, available: false, reason: "release_observation_unavailable" };
  }
}

async function get(sourceId) {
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
  kinds: ["update.deploy.manual", "update.deploy.auto", "update.check"],
  available: updates.hostAgentEnabled,
  scan,
  get,
  map,
  releaseObservation,
  afterApply
};
