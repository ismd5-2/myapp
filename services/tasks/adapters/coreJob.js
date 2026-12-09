"use strict";
const mongoose = require("mongoose");
const CoreJob = require("../../../models/CoreJob");
const state = require("../stateMachine");
const redaction = require("../redaction");
function map(doc) {
  const status = state.mapCoreJob(doc.status);
  const observedAt = doc.updatedAt || doc.finishedAt || doc.createdAt || new Date();
  const cacheRebuild = doc.name === "cache.rebuild";
  const cloudflarePurge = doc.name === "cloudflare.purge";
  const purgeProgress =
    cloudflarePurge && doc.result?.total > 0
      ? Math.min(100, Math.floor((100 * (doc.result.accepted || 0)) / doc.result.total))
      : null;
  return {
    kind: "core.job",
    title: cacheRebuild ? "Cache rebuild" : "Core job: " + redaction.safeText(doc.name, 120),
    ...(cacheRebuild ? { titleKey: "frontend.core_platform.cache_rebuild_result" } : {}),
    ...(cloudflarePurge ? { titleKey: "cloudflare_manager.purge", progress: purgeProgress } : {}),
    source: "core-job",
    sourceNamespace: "core-job",
    sourceId: String(doc._id),
    nativeStatus: doc.status,
    status,
    isTerminal: ["completed", "failed", "cancelled"].includes(doc.status),
    outcome: cacheRebuild && doc.result?.status === "partial" ? "partial" : doc.status,
    sourceVersion: Math.max(0, new Date(observedAt).getTime()),
    occurredAt: observedAt,
    queuedAt: doc.createdAt || null,
    scheduledAt: doc.runAt || null,
    startedAt: doc.lockedAt || null,
    finishedAt: doc.finishedAt || null,
    stage: doc.status,
    message: doc.status === "failed" ? "Core job failed" : "",
    errorCode: doc.status === "failed" ? "core_job_failed" : "",
    errorMessage: doc.status === "failed" ? redaction.safeText(doc.lastError || "Core job failed", 1000) : "",
    retryable: doc.status === "retry" && Number(doc.attempts) < Number(doc.maxAttempts),
    attempt: Math.max(1, Number(doc.attempts) || 1),
    maxAttempts: Math.max(1, Number(doc.maxAttempts) || 1),
    nodeId: (cacheRebuild && doc.result?.node) || doc.targetNode || "",
    engine: "jobQueue",
    correlationId: doc.requestId || "",
    actor: doc.createdBy || null,
    metadata: {
      nativeJobName: doc.name,
      targetInstance: doc.targetInstance || "",
      priority: Number(doc.priority) || 0
    },
    resource: { type: "core-job", id: String(doc._id) },
    capabilities: { cancel: false, retry: false, resume: false, viewLogs: false }
  };
}
async function get(sourceId) {
  if (!mongoose.Types.ObjectId.isValid(String(sourceId))) return null;
  const doc = await CoreJob.findById(sourceId).lean();
  return doc ? map(doc) : null;
}
async function scan({ cursor = "", limit = 100, mode = "active" } = {}) {
  const statuses = mode === "recent" ? ["completed", "failed", "cancelled"] : ["queued", "running", "retry"];
  const query = { status: { $in: statuses }, archivedAt: null };
  if (mode === "recent") query.updatedAt = { $gte: new Date(Date.now() - 7 * 86400000) };
  if (cursor) {
    if (!mongoose.Types.ObjectId.isValid(String(cursor))) throw new Error("reconcile_cursor_invalid");
    query._id = { $gt: new mongoose.Types.ObjectId(String(cursor)) };
  }
  const rows = await CoreJob.find(query)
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
module.exports = { id: "core-job", kinds: ["core.job"], map, get, scan, available: () => true };
