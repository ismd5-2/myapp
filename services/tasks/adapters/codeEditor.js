"use strict";

const { Types } = require("mongoose");
const SystemTask = require("../../../models/SystemTask");
const updates = require("../../systemUpdates");
const id = "code-editor";
const kinds = { apply: "code.deploy", check: "code.validate", push: "code.publish" };
const statuses = {
  queued: "queued",
  checking: "running",
  pushing: "running",
  ci: "running",
  merging: "running",
  deploying: "running",
  checked: "success",
  applied: "success",
  deployed: "success",
  published: "success",
  review_required: "running",
  review_merged: "success",
  review_closed: "failed",
  failed: "failed",
  unknown: "unknown"
};
const trackedStages = new Set([
  "preparing",
  "runner",
  "checks",
  "tests",
  "build",
  "rollout",
  "pushing",
  "ci",
  "merge",
  "deploy"
]);

function map(owner, receipt) {
  if (
    !/^[a-f0-9]{24}$/.test(String(owner)) ||
    !/^[a-f0-9]{24}$/.test(receipt?.id || "") ||
    !Object.hasOwn(kinds, receipt.mode) ||
    !Object.hasOwn(statuses, receipt.status)
  )
    return null;
  const time = Date.parse(receipt.updatedAt || receipt.createdAt);
  if (!Number.isFinite(time) || receipt.code === "receipt_missing") return null;
  const status = statuses[receipt.status];
  const isTerminal = status === "success" || status === "failed";
  const stage = trackedStages.has(receipt.step) ? "editor_" + receipt.step : "";
  return {
    kind: kinds[receipt.mode],
    title: {
      apply: "Code Editor · Apply Docker",
      check: "Code Editor · Check changes",
      push: "Code Editor · Push GitHub"
    }[receipt.mode],
    source: "host",
    sourceNamespace: id,
    sourceId: owner + ":" + receipt.id,
    sourceVersion: time * 64 + Math.min(32, Array.isArray(receipt.events) ? receipt.events.length : 0),
    occurredAt: new Date(time),
    status,
    nativeStatus: receipt.status,
    isTerminal,
    ...(isTerminal && { finishedAt: new Date(time) }),
    stage,
    errorCode: status === "failed" ? receipt.code || "editor_operation_failed" : "",
    actor: owner,
    resource: { type: "editor-publication", id: receipt.id, scope: String(owner) },
    capabilities: { cancel: false, retry: false, resume: false, viewLogs: false }
  };
}
async function capture(owner, receipt) {
  if (SystemTask.db.readyState !== 1) return;
  const observation = map(owner, receipt);
  if (!observation) return;
  await require("../../backgroundWrites").run(guard => {
    guard.assertLease();
    return require("../projector").apply(id, observation, { correction: true });
  });
}
async function scan({ cursor = "", limit = 3, mode = "active" } = {}) {
  if (mode === "recent") return { items: [], done: true, available: true };
  const query = { sourceNamespace: id, isTerminal: false, archivedAt: null };
  if (cursor) query._id = { $gt: new Types.ObjectId(cursor) };
  const take = Math.min(3, Math.max(1, limit));
  const rows = await SystemTask.find(query)
    .select("actor resourceId kind")
    .sort({ _id: 1 })
    .limit(take)
    .maxTimeMS(3000)
    .lean();
  const items = [];
  for (const task of rows) {
    if (!/^[a-f0-9]{24}$/.test(task.resourceId || "")) continue;
    const { id: receiptId, ...receipt } = await updates.run("editor-status " + task.resourceId);
    if (receiptId !== task.resourceId) continue;
    const mode = Object.keys(kinds).find(key => kinds[key] === task.kind);
    const observation = map(String(task.actor || ""), { mode, ...receipt, id: receiptId });
    if (observation) items.push(observation);
  }
  return { items, nextCursor: rows.at(-1)?._id, done: rows.length < take, available: true };
}
module.exports = { id, kinds: Object.values(kinds), capture, map, scan, available: updates.hostAgentEnabled };
