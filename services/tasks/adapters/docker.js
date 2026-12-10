"use strict";
const { Types } = require("mongoose");
const Operation = require("../../../models/DockerOperation");
const id = "docker";
const kind = "docker.operation";
const terminal = ["succeeded", "failed"];
function map(row) {
  const at = row.updatedAt || row.createdAt;
  const status = row.status === "succeeded" ? "success" : row.status;
  return {
    kind,
    title: "Docker: " + row.action,
    source: "host",
    sourceNamespace: id,
    sourceId: String(row._id),
    sourceVersion: at.getTime(),
    occurredAt: at,
    status,
    nativeStatus: row.status,
    isTerminal: terminal.includes(row.status),
    startedAt: row.startedAt,
    finishedAt: terminal.includes(row.status) ? row.finishedAt || at : null,
    actor: row.owner,
    stage: "docker_" + row.action,
    errorCode: row.status === "failed" ? row.result?.code || "docker_operation_failed" : "",
    resource: { type: "docker-operation", id: String(row._id), scope: String(row.owner) },
    capabilities: { cancel: false, retry: false, resume: false, viewLogs: false }
  };
}
async function scan({ cursor = "", limit = 100, mode = "active" } = {}) {
  const query =
    mode === "recent"
      ? { status: { $in: terminal }, updatedAt: { $gte: new Date(Date.now() - 7 * 86400000) } }
      : { status: { $in: ["running", "unknown"] } };
  if (cursor) query._id = { $gt: new Types.ObjectId(cursor) };
  const take = Math.min(100, Math.max(1, limit));
  const rows = await Operation.find(query)
    .select("owner action status startedAt finishedAt updatedAt createdAt result.code")
    .sort({ _id: 1 })
    .limit(take)
    .maxTimeMS(3000)
    .lean();
  return { items: rows.map(map), nextCursor: rows.at(-1)?._id, done: rows.length < take, available: true };
}
module.exports = { id, kinds: [kind], map, scan, available: () => true };
