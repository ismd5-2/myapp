"use strict";

const { Types } = require("mongoose");
const Outbox = require("../../../models/EmailOutbox");
const batches = require("../../emailBatches");
const id = "email";
const kind = "email.batch.send";
const statuses = Object.freeze({
  pending: "queued",
  running: "running",
  sent: "success",
  failed: "failed",
  expired: "failed",
  cancelled: "cancelled",
  unknown: "unknown"
});
const terminal = ["success", "failed", "cancelled"];

function map(doc) {
  const { counts, total, prepared } = doc.batch;
  const completed = ["sent", "failed", "cancelled", "expired"].reduce(
    (sum, state) => sum + Number(counts[state] || 0),
    0
  );
  const occurredAt = doc.observedAt;
  // SMTP may still own a recipient that was already claimed when cancellation was requested.
  const stopping = doc.status === "cancelled" && counts.running > 0;
  const mapped = Object.hasOwn(statuses, doc.status) ? statuses[doc.status] : "unknown";
  const status = stopping ? "running" : mapped;
  return {
    kind,
    title: "Email batch",
    source: "worker",
    sourceNamespace: id,
    sourceId: String(doc._id),
    sourceVersion: occurredAt.getTime(),
    occurredAt,
    status,
    nativeStatus: stopping ? "stopping" : doc.status,
    isTerminal: terminal.includes(status),
    ...(terminal.includes(status) && { finishedAt: occurredAt }),
    stage: prepared ? "email_sending" : "email_preparing",
    progress: prepared ? { completed, total } : {},
    progressUnit: prepared ? "items" : "",
    resource: { type: "email-batch", id: String(doc._id) },
    metadata: { sent: counts.sent || 0, failed: counts.failed || 0, cancelled: counts.cancelled || 0 },
    capabilities: { cancel: false, retry: false, resume: false, viewLogs: false }
  };
}
async function scan({ cursor = "", limit = 100, mode = "active" } = {}) {
  const query = {
    kind: "admin-batch",
    batch: { $exists: true },
    createdAt: { $gte: new Date(Date.now() - 14 * 86400000) }
  };
  if (cursor) query._id = { $gt: new Types.ObjectId(cursor) };
  const take = Math.min(100, Math.max(1, limit));
  const rows = await Outbox.find(query)
    .select("createdAt updatedAt status batch.prepared batch.cancelled batch.total")
    .sort({ _id: 1 })
    .limit(take)
    .maxTimeMS(3000)
    .lean();
  const summaries = await batches.summaries(rows, { includeObservedAt: true });
  return {
    items: summaries.map(map).filter(row => row.isTerminal === (mode === "recent")),
    nextCursor: rows.at(-1)?._id,
    done: rows.length < take,
    available: true
  };
}
module.exports = { id, kinds: [kind], map, scan, available: () => true };
