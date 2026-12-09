"use strict";
const mongoose = require("mongoose");
const CronRun = require("../../../models/CronRun");
const SystemTask = require("../../../models/SystemTask");
const state = require("../stateMachine");
const redaction = require("../redaction");
const historyScope = {
  $nor: [{ trigger: "scheduled", systemTaskId: { $in: ["", null] } }]
};
function map(doc) {
  const status = state.mapCronRun(doc.status);
  const observedAt = doc.updatedAt || doc.finishedAt || doc.startedAt || doc.createdAt || new Date();
  const taskId = mongoose.Types.ObjectId.isValid(String(doc.systemTaskId || "")) ? String(doc.systemTaskId) : "";
  return {
    kind: "cron.run",
    title: "Cron: " + redaction.safeText(doc.jobName, 120),
    source: "cron",
    sourceNamespace: "cron-run",
    sourceId: String(doc.runId || doc._id),
    nativeStatus: doc.status,
    status,
    isTerminal: doc.status !== "running",
    outcome: doc.status,
    sourceVersion: Math.max(0, new Date(observedAt).getTime()),
    occurredAt: observedAt,
    queuedAt: doc.createdAt || null,
    scheduledAt: doc.scheduledFor || null,
    startedAt: doc.startedAt || null,
    finishedAt: doc.finishedAt || null,
    stage: doc.status,
    message: redaction.safeText(doc.message || "", 500),
    errorCode: doc.status === "failed" ? "cron_run_failed" : "",
    errorMessage: doc.status === "failed" ? redaction.safeText(doc.message || "Cron run failed", 1000) : "",
    attempt: 1,
    maxAttempts: 1,
    correlationId: doc.runId || "",
    actor: doc.actor || null,
    linkTaskId: taskId,
    resource: { type: "cron-job", id: String(doc.job || "") },
    metadata: {
      cronRunId: String(doc.runId || doc._id),
      jobId: String(doc.job || ""),
      task: doc.task,
      trigger: doc.trigger || "scheduled",
      httpStatus: Number(doc.httpStatus) || null
    },
    capabilities: { cancel: false, retry: false, resume: false, viewLogs: false }
  };
}
async function get(sourceId) {
  const doc = await CronRun.findOne({
    ...historyScope,
    $or: [
      { runId: String(sourceId) },
      ...(mongoose.Types.ObjectId.isValid(String(sourceId)) ? [{ _id: sourceId }] : [])
    ]
  }).lean();
  return doc ? map(doc) : null;
}
async function scan({ cursor = "", limit = 100, mode = "active" } = {}) {
  const query =
    mode === "recent"
      ? {
          status: { $in: ["success", "failed", "interrupted"] },
          createdAt: { $gte: new Date(Date.now() - 7 * 86400000) }
        }
      : { status: "running" };
  if (cursor) {
    if (!mongoose.Types.ObjectId.isValid(String(cursor))) throw new Error("reconcile_cursor_invalid");
    query._id = { $gt: new mongoose.Types.ObjectId(String(cursor)) };
  }
  const rows = await CronRun.find({ ...query, ...historyScope })
    .sort({ _id: 1 })
    .limit(Math.min(100, Math.max(1, Number(limit) || 100)))
    .lean();
  return {
    items: rows.map(map),
    nextCursor: rows.length ? String(rows[rows.length - 1]._id) : null,
    done: rows.length < limit,
    available: true
  };
}
module.exports = { id: "cron-run", kinds: ["cron.run"], map, get, scan, available: () => true };
