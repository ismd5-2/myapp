"use strict";
const { Run } = require("../../../models/Mika");
const id = "mika",
  kind = "android.mika.run";
function map(r) {
  return {
    kind,
    source: "worker",
    sourceNamespace: id,
    sourceId: String(r._id),
    sourceVersion: r.version,
    actor: r.owner,
    occurredAt: r.updatedAt,
    queuedAt: r.createdAt,
    finishedAt: r.closed || null,
    isTerminal: !!r.closed,
    status: r.status,
    nativeStatus: r.phase,
    stage: r.stop && !r.closed ? "stop_requested" : r.phase,
    title: "Mika · " + r.template,
    progress: r.step != null ? { completed: r.step } : {},
    progressUnit: "steps",
    resource: { type: "mika-run", id: String(r._id), scope: String(r.owner) },
    capabilities: { cancel: !r.closed && r.channel === "task" && !r.stop, retry: false, resume: false, viewLogs: false }
  };
}
async function scan({ cursor = "", limit = 100, mode = "active" } = {}) {
  const q = mode === "active" ? { closed: null } : { closed: { $gte: new Date(Date.now() - 7 * 86400000) } };
  if (cursor) q._id = { $gt: cursor };
  const rows = await Run.find(q).sort({ _id: 1 }).limit(limit).maxTimeMS(3000).lean();
  return { items: rows.map(map), nextCursor: rows.at(-1)?._id, done: rows.length < limit, available: true };
}
module.exports = { id, kinds: [kind], map, scan, available: () => true };
