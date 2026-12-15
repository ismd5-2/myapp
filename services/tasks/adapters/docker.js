"use strict";
const { Types } = require("mongoose");
const Operation = require("../../../models/DockerOperation");
const id = "docker";
const kind = "docker.operation";
const terminal = ["succeeded", "failed"];
function map(row) {
  const at = row.updatedAt || row.createdAt;
  const verification = row.result?.verification;
  const checking = verification === "checking";
  const bad = ["unhealthy", "timeout", "changed"].includes(verification);
  const status = checking
    ? "running"
    : bad
      ? "failed"
      : verification === "unverified"
        ? "partial_success"
        : row.status === "succeeded"
          ? "success"
          : row.status;
  const done = !checking && terminal.includes(row.status);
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
    isTerminal: done,
    startedAt: row.startedAt,
    finishedAt: done ? row.finishedAt || at : null,
    actor: row.owner,
    stage: verification ? "docker_" + verification : "docker_" + row.action,
    errorCode: bad
      ? "docker_" + verification
      : row.status === "failed"
        ? row.result?.code || "docker_operation_failed"
        : "",
    resource: { type: "docker-operation", id: String(row._id), scope: String(row.owner) },
    capabilities: { cancel: false, retry: false, resume: false, viewLogs: false }
  };
}
async function scan({ cursor = "", limit = 100, mode = "active" } = {}) {
  const query =
    mode === "recent"
      ? {
          status: { $in: terminal },
          "result.verification": { $ne: "checking" },
          updatedAt: { $gte: new Date(Date.now() - 7 * 86400000) }
        }
      : {
          $or: [{ status: { $in: ["running", "unknown"] } }, { status: "succeeded", "result.verification": "checking" }]
        };
  if (cursor) query._id = { $gt: new Types.ObjectId(cursor) };
  const take = Math.min(100, Math.max(1, limit));
  const rows = await Operation.find(query)
    .select("owner action status startedAt finishedAt updatedAt createdAt result.code result.verification")
    .sort({ _id: 1 })
    .limit(take)
    .maxTimeMS(3000)
    .lean();
  if (mode === "active") {
    const operations = require("../../dockerOperations");
    rows.forEach(row => operations.observe(row));
  }
  return { items: rows.map(map), nextCursor: rows.at(-1)?._id, done: rows.length < take, available: true };
}
module.exports = { id, kinds: [kind], map, scan, available: () => true };
