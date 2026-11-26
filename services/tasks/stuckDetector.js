"use strict";
const SystemTask = require("../../models/SystemTask");
const redaction = require("./redaction");
const DEFAULT_GRACE_MS = 5 * 60 * 1000;
const MAX_RESULTS = 200;
async function scan({ filter = {}, now = new Date(), graceMs = DEFAULT_GRACE_MS, limit = 100 } = {}) {
  const cutoff = new Date(now.getTime() - Math.max(60000, Math.min(24 * 3600000, Number(graceMs) || DEFAULT_GRACE_MS)));
  const safeLimit = Math.min(MAX_RESULTS, Math.max(1, Number(limit) || 100));
  const tasks = await SystemTask.find({
    $and: [
      filter,
      {
        status: { $in: ["running", "waiting", "blocked", "unknown", "interrupted", "timed_out"] },
        isTerminal: { $ne: true }
      },
      { $or: [{ heartbeatAt: { $lte: cutoff } }, { heartbeatAt: null, updatedAt: { $lte: cutoff } }] }
    ]
  })
    .select(
      "kind category status stage nodeId engine heartbeatAt updatedAt leaseUntil lastSeenAt stale sourceNamespace sourceId startedAt"
    )
    .sort({ updatedAt: 1 })
    .limit(safeLimit)
    .lean();
  return tasks.map(item => ({
    id: String(item._id),
    kind: item.kind,
    category: item.category,
    status: item.status,
    stage: redaction.safeText(item.stage || "", 120),
    nodeId: item.nodeId || "",
    engine: item.engine || "",
    heartbeatAt: item.heartbeatAt || null,
    updatedAt: item.updatedAt,
    leaseUntil: item.leaseUntil || null,
    lastSeenAt: item.lastSeenAt || null,
    stale: true,
    sourceNamespace: item.sourceNamespace || "",
    sourceId: item.sourceId || "",
    reason:
      item.leaseUntil && item.leaseUntil < now ? "lease_expired_needs_native_verification" : "heartbeat_missing_or_old"
  }));
}
module.exports = { scan, DEFAULT_GRACE_MS, MAX_RESULTS };
