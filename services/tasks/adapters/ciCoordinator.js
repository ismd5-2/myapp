"use strict";
const ci = require("../../ciCoordinator");
const namespace = "ci-coordinator";
const caps = { cancel: false, retry: false, resume: false, archive: false, viewLogs: false };
function map(e, observedAt, recovery = false, repositoryId = e.repositoryId) {
  if (!Number.isSafeInteger(repositoryId) || repositoryId < 1) throw Error("coordinator_repository_unverified");
  const date = new Date(observedAt * 1000).toISOString();
  let status,
    nativeStatus,
    sourceId,
    kind,
    title,
    outcome = "";
  if (recovery) {
    kind = "ci.coordinator.recovery";
    title = "CI recovery recommendation: " + e.role;
    sourceId = repositoryId + ":recovery:" + e.run + ":" + e.attempt + ":" + e.issuedAt;
    status = observedAt >= e.expiresAt ? "skipped" : "blocked";
    nativeStatus = observedAt >= e.expiresAt ? "plan_expired" : "operator_review";
    outcome = status === "skipped" ? "plan_expired" : "";
  } else {
    kind = "ci.coordinator.reservation";
    title = "CI runner reservation: " + e.role;
    sourceId = repositoryId + ":reservation:" + e.key + ":" + e.createdAt;
    nativeStatus = e.phase;
    status =
      {
        queued: "queued",
        blocked: "blocked",
        wait_runner: "waiting",
        provision: "waiting",
        reserved: "waiting",
        waiting_job: "waiting",
        running: "running",
        wait_ci: "waiting",
        review: "blocked",
        fallback_required: "blocked",
        stale: "skipped",
        expired: "skipped",
        worker_started: "running"
      }[e.phase] || "unknown";
    if (e.phase === "finished") {
      status =
        {
          success: "success",
          failure: "failed",
          timed_out: "failed",
          cancelled: "cancelled",
          startup_failure: "failed",
          action_required: "failed",
          skipped: "skipped",
          neutral: "skipped",
          stale: "failed"
        }[e.conclusion] || "unknown";
      outcome = e.conclusion || "";
    } else if (status === "skipped") outcome = e.phase;
  }
  if (!recovery && !["finished", "stale", "expired"].includes(e.phase) && observedAt - e.lastObservedAt > ci.MAX_AGE) {
    status = "unknown";
    nativeStatus = "observation_stale";
  }
  const terminal = ["success", "failed", "cancelled", "skipped"].includes(status);
  return {
    kind,
    title,
    source: "host",
    sourceNamespace: namespace,
    sourceId,
    nativeStatus,
    status,
    isTerminal: terminal,
    sourceVersion: observedAt * 1000,
    occurredAt: date,
    queuedAt: new Date((recovery ? e.issuedAt : e.createdAt) * 1000).toISOString(),
    finishedAt: terminal ? date : null,
    stage: nativeStatus,
    outcome,
    engine: "ci-coordinator",
    resource: {
      type: recovery ? "ci-recovery-plan" : "ci-runner-reservation",
      id: String(e.run) + ":" + e.attempt,
      scope: String(repositoryId)
    },
    metadata: {
      repositoryId,
      pr: e.pr,
      runId: e.run,
      runAttempt: e.attempt,
      role: e.role,
      observationOnly: true
    },
    capabilities: { ...caps }
  };
}
function items(data) {
  return [
    ...data.queue.map(e => map(e, data.observedAt, false, data.repositoryId)),
    ...(data.recovery || []).map(e => map(e, data.observedAt, true, data.repositoryId))
  ];
}
async function scan({ mode = "active", cursor = "", limit = 100 } = {}, read = ci.observed) {
  const data = await read();
  if (!data.available) return { items: [], done: true, available: false, reason: "ci_coordinator_" + data.reason };
  if (cursor) return { items: [], done: true, available: true };
  return {
    items: items(data)
      .filter(e => e.isTerminal === (mode === "recent"))
      .slice(0, limit),
    done: true,
    available: true
  };
}
async function get(sourceId) {
  const data = await ci.observed();
  return data.available ? items(data).find(e => e.sourceId === sourceId) || null : null;
}
module.exports = {
  id: namespace,
  kinds: ["ci.coordinator.reservation", "ci.coordinator.recovery"],
  map,
  scan,
  get,
  // Hosted workflows are imported by the GitHub Actions task adapter. Do not
  // project historical Lab reservations as live tasks or fabricate recovery plans.
  available: () => false
};
