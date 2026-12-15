"use strict";
const { z } = require("zod");
const { Client } = require("../../models/Mcp");
const Audit = require("../../models/AuditLog");
const AppError = require("../appError");
const access = require("./policy");
const { owned } = require("./management");
const catalog = require("./catalog");

// A preview is an authenticated Admin operation. It never mints credentials,
// accepts tool parameters or makes a request to the client's callback.
async function preview(req) {
  access.requireGrant(req.user);
  if (!z.strictObject({}).safeParse(req.body).success) throw new AppError(400, "mcp.invalid");
  const client = await owned(req);
  const server = await access.policy();
  const proof = {
    session: req.authSessionId,
    device: req.adminActionContext.device,
    trustVersion: req.adminActionContext.version ?? 0
  };
  async function reject(reason) {
    await access.receipt(req, "preview", client, "deny", reason);
    throw new AppError(403, "mcp.previewDenied");
  }
  if (client.tool === "notifyvn_send") return reject("forbidden");
  if (!server.enabled || client.paused || client.origin !== access.origin()) return reject("inactive");
  const actor = await access.principal(client, proof);
  if (!actor) return reject("forbidden");
  const match = { _id: client._id, owner: req.user._id, generation: client.generation, paused: { $ne: true } };
  const now = new Date();
  const reserved = await Client.updateOne(
    { ...match, $or: [{ lastPreviewAt: null }, { lastPreviewAt: { $lte: new Date(now.getTime() - 5000) } }] },
    { $set: { lastPreviewAt: now } }
  );
  if (!reserved.matchedCount) throw new AppError(429, "mcp.previewWait");
  const args = client.tool === "task_status" ? { taskId: String(client.taskId) } : {};
  const result = await catalog.read(actor.user, client, args);
  if (!result) return reject("unavailable");
  await access.receipt(req, "preview", client, "allow", "verified");
  // Revalidate the account, device, source binding and both switches after
  // the audit write. Nothing from this preview is delivered to an MCP client.
  const fresh = await Client.findOne(match).select("+binding").lean();
  if (!fresh || !(await access.principal(fresh, proof)) || !(await access.current(fresh, server.revision)))
    return reject("revoked");
  return { tool: client.tool, observedAt: new Date().toISOString(), result };
}

const methods = new Set([
  "server/discover",
  "initialize",
  "notifications/initialized",
  "ping",
  "tools/list",
  "tools/call"
]);
const reasons = new Set(["quota", "unknown_tool", "forbidden", "protocol", "unavailable", "timeout", "revoked"]);

// Only the newest decision for each request counts. A late revocation, for
// example, supersedes the earlier positive receipt for that same request.
function projectActivity(records) {
  const items = [],
    seen = new Set();
  for (const record of records) {
    if (!record.requestId || seen.has(record.requestId)) continue;
    seen.add(record.requestId);
    const { decision, method, reason, durationMs } = record.metadata || {};
    if (!["allow", "deny"].includes(decision) || !Number.isFinite(record.createdAt?.getTime?.())) continue;
    items.push({
      at: record.createdAt.toISOString(),
      method: methods.has(method) ? method : "other",
      allowed: decision === "allow",
      reason: decision === "allow" ? "ok" : reasons.has(reason) ? reason : "other",
      durationMs: Number.isSafeInteger(durationMs) && durationMs >= 0 && durationMs <= 60000 ? durationMs : null
    });
    if (items.length === 10) break;
  }
  const denied = items.filter(item => !item.allowed).length;
  const measured = items.filter(item => item.durationMs !== null);
  return {
    items,
    denied,
    allowed: items.length - denied,
    averageMs: measured.length
      ? Math.round(measured.reduce((sum, item) => sum + item.durationMs, 0) / measured.length)
      : null
  };
}
async function activity(req) {
  access.requireGrant(req.user, "mcp.read");
  access.requireGrant(req.user, "audit.read");
  const client = await owned(req);
  const records = await Audit.find({
    resource: "mcp",
    target: access.clientRef(client._id),
    actor: req.user._id,
    action: "mcp.request"
  })
    .sort({ _id: -1 })
    .limit(20)
    .select("requestId createdAt metadata.method metadata.decision metadata.reason metadata.durationMs")
    .maxTimeMS(2000)
    .lean();
  return projectActivity(records);
}
module.exports = { preview, activity, projectActivity };
