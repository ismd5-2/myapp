"use strict";

const Batch = require("../../../models/AndroidAutomationBatch");
const manager = require("../../androidAutomationBatchManager");
const id = "android-batch";
const kind = "android.automation.batch";
const terminal = ["success", "failed", "partial_success", "cancelled"];

function map(row) {
  const observed = manager.state(row);
  const counts = observed.counts;
  const completed = ["succeeded", "failed", "skipped", "cancelled"].reduce(
    (sum, key) => sum + Number(counts[key] || 0),
    0
  );
  const status =
    {
      completed: "success",
      failed: counts.succeeded ? "partial_success" : "failed",
      stopping: "running"
    }[observed.status] || observed.status;
  const finished = terminal.includes(status);
  const at = row.updatedAt || row.createdAt;
  const cycles = row.jobs.reduce((sum, job) => sum + Math.max(0, Number(job.completed) || 0), 0);
  return {
    kind,
    title: "Android Automation Batch",
    source: "worker",
    sourceNamespace: id,
    sourceId: String(row._id),
    sourceVersion: at.getTime(),
    occurredAt: at,
    status,
    nativeStatus: observed.status,
    isTerminal: finished,
    ...(finished && { finishedAt: at }),
    stage: row.continuous ? "android_continuous" : "android_batch",
    progress: row.continuous ? { completed: cycles } : { completed, total: row.jobs.length },
    progressUnit: row.continuous ? "runs" : "devices",
    actor: row.createdBy,
    resource: { type: "android-batch", id: String(row._id), scope: String(row.createdBy) },
    metadata: { succeeded: counts.succeeded || 0, failed: counts.failed || 0, waiting: counts.waiting || 0 },
    capabilities: { cancel: false, retry: false, resume: false, viewLogs: false }
  };
}
async function scan({ cursor = "", limit = 100, mode = "active" } = {}) {
  const query = mode === "active" ? { expiresAt: null } : { updatedAt: { $gte: new Date(Date.now() - 7 * 86400000) } };
  if (cursor) query._id = { $gt: cursor };
  const take = Math.min(100, Math.max(1, limit));
  const rows = await Batch.find(query)
    .select("createdBy continuous cancelled updatedAt createdAt jobs.state jobs.completed")
    .sort({ _id: 1 })
    .limit(take)
    .maxTimeMS(3000)
    .lean();
  return {
    items: rows.map(map).filter(row => row.isTerminal === (mode === "recent")),
    nextCursor: rows.at(-1)?._id,
    done: rows.length < take,
    available: true
  };
}
module.exports = { id, kinds: [kind], map, scan, available: () => true };
