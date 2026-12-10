"use strict";

const { Types } = require("mongoose");
const Operation = require("../../../models/VpsOperation");
const id = "vps-fleet";
const kind = "vps.operation";
const statuses = Object.freeze({
  queued: "queued",
  running: "running",
  blocked: "blocked",
  cleanup_pending: "blocked",
  succeeded: "success",
  failed: "failed",
  cancelled: "cancelled"
});
const terminal = ["succeeded", "failed", "cancelled"];
const fields = "node actor action state currentStep progress sequence attempt createdAt updatedAt startedAt finishedAt";

function map(doc) {
  const time = new Date(doc.updatedAt || doc.createdAt).getTime();
  const stage = /^[a-z][a-z0-9_-]{0,35}$/.test(doc.currentStep || "") ? doc.currentStep : "";
  const status = Object.hasOwn(statuses, doc.state) ? statuses[doc.state] : "unknown";
  const numeric = Number.isFinite(doc.progress) && doc.progress >= 0 && doc.progress <= 100;
  return {
    kind,
    title: "VPS: " + doc.action,
    source: "worker",
    sourceNamespace: id,
    sourceId: String(doc._id),
    sourceVersion: time * 1024 + (Math.max(0, Number(doc.sequence) || 0) % 1024),
    occurredAt: new Date(time),
    nativeStatus: doc.state,
    status,
    isTerminal: terminal.includes(doc.state),
    stage,
    progress: numeric && doc.state === "running" ? { percent: doc.progress, total: 100 } : {},
    queuedAt: doc.createdAt,
    startedAt: doc.startedAt,
    finishedAt: doc.finishedAt,
    attempt: Math.max(1, Number(doc.attempt) || 1),
    maxAttempts: Math.max(1, Number(doc.attempt) || 1),
    resource: { type: "vps-operation", id: String(doc._id), scope: doc.node ? String(doc.node) : "" },
    actor: doc.actor,
    capabilities: { cancel: false, retry: false, resume: false, viewLogs: false }
  };
}

async function scan({ cursor = "", limit = 100, mode = "active" } = {}) {
  const query =
    mode === "recent"
      ? { state: { $in: terminal }, updatedAt: { $gte: new Date(Date.now() - 7 * 86400000) } }
      : { state: { $in: ["queued", "running", "blocked", "cleanup_pending"] } };
  if (cursor) query._id = { $gt: new Types.ObjectId(cursor) };
  const take = Math.min(100, Math.max(1, limit));
  const rows = await Operation.find(query).select(fields).sort({ _id: 1 }).limit(take).maxTimeMS(3000).lean();
  return { items: rows.map(map), nextCursor: rows.at(-1)?._id, done: rows.length < take, available: true };
}
module.exports = { id, kinds: [kind], map, scan, available: () => true };
