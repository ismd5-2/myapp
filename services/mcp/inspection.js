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
  const input = z
    .strictObject({ tool: z.string().max(60).optional(), arguments: z.record(z.string(), z.unknown()).optional() })
    .safeParse(req.body);
  if (!input.success) throw new AppError(400, "mcp.invalid");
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
  const tool = input.data.tool || catalog.names(client)[0];
  if (!catalog.names(client).includes(tool) || !Object.hasOwn(catalog.definitions, tool)) return reject("forbidden");
  const selected = catalog.single(client, tool);
  if (!access.usable(client, server) || !server.enabled || client.paused || client.origin !== access.origin())
    return reject("inactive");
  const actor = await access.principal(client, proof);
  if (!actor) return reject("forbidden");
  const match = { _id: client._id, owner: req.user._id, generation: client.generation, paused: { $ne: true } };
  const now = new Date();
  const reserved = await Client.updateOne(
    { ...match, $or: [{ lastPreviewAt: null }, { lastPreviewAt: { $lte: new Date(now.getTime() - 5000) } }] },
    { $set: { lastPreviewAt: now } }
  );
  if (!reserved.matchedCount) throw new AppError(429, "mcp.previewWait");
  const args = input.data.arguments || (tool === "task_status" ? { taskId: String(client.taskId) } : {});
  const result = await catalog.read(actor.user, selected, args);
  if (!result) return reject("unavailable");
  await access.receipt(req, "preview", client, "allow", "verified");
  // Revalidate the account, device, source binding and both switches after
  // the audit write. Nothing from this preview is delivered to an MCP client.
  const fresh = await Client.findOne(match).select("+binding +bindings").lean();
  if (!fresh || !(await access.principal(fresh, proof)) || !(await access.current(fresh, server.revision)))
    return reject("revoked");
  return { tool, observedAt: new Date().toISOString(), result };
}

const methods = new Set([
  ...require("./knowledge").methods,
  "server/discover",
  "initialize",
  "notifications/initialized",
  "ping",
  "tools/list",
  "zalo.events.wait",
  "telegram.events.wait",
  "facebook.events.wait",
  "tools/call"
]);
const reasons = new Set(["quota", "unknown_tool", "forbidden", "protocol", "unavailable", "timeout", "revoked"]);

// Only the newest decision for each request counts. A late revocation, for
// example, supersedes the earlier positive receipt for that same request.
function projectActivity(records, maximum = 10) {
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
    if (items.length === maximum) break;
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
async function dashboard(req) {
  access.requireGrant(req.user, "mcp.read");
  access.requireGrant(req.user, "audit.read");
  const owner = req.user._id;
  const clients = await Client.find({ owner }).select("name").lean();
  const since = Date.now() - 86400000;
  const byRef = new Map(clients.map(c => [access.clientRef(c._id), { name: c.name, allowed: 0, denied: 0 }]));
  const rows = await Audit.find({
    actor: owner,
    resource: "mcp",
    action: "mcp.request",
    target: { $in: [...byRef.keys()] },
    createdAt: { $gte: new Date(since) }
  })
    .select(
      "requestId target createdAt metadata.method metadata.tool metadata.decision metadata.reason metadata.durationMs"
    )
    .sort({ createdAt: -1, _id: -1 })
    .limit(2001)
    .maxTimeMS(2000)
    .lean();
  const changes = await Audit.find({
    actor: owner,
    resource: "mcp",
    action: {
      $in: [
        "mcp.control",
        "mcp.approval",
        "mcp.pause",
        "mcp.resume",
        "mcp.remove",
        "mcp.revoke",
        "mcp.flow_decision",
        "mcp.watch",
        "mcp.agent_pause",
        "mcp.agent_schedule"
      ]
    },
    "metadata.decision": { $in: ["allow", "deny", "admit"] },
    createdAt: { $gte: new Date(since) }
  })
    .select("target createdAt action metadata.tool metadata.reason metadata.decision")
    .sort({ createdAt: -1, _id: -1 })
    .limit(30)
    .maxTimeMS(1300)
    .lean();
  const known = new Set([
    "enableOps",
    "disableOps",
    "enable_action",
    "disable_action",
    "haltAll",
    "releaseHalt",
    "paused",
    "declined",
    "review",
    "unknown",
    "invalid",
    "decision_recorded",
    "verification_finished"
  ]);
  const history = changes.map(r => ({
    at: r.createdAt,
    action: r.action.slice(4),
    name: byRef.get(r.target)?.name || null,
    tool: Object.hasOwn(catalog.scopes, r.metadata?.tool) ? r.metadata.tool : null,
    decision: r.metadata.decision,
    reason: known.has(r.metadata.reason) ? r.metadata.reason : null
  }));
  const recent = [];
  const totals = projectActivity(rows.slice(0, 2000), 2000);
  const hours = Array.from({ length: 24 }, (_, i) => ({ at: new Date(since + i * 3600000), allowed: 0, denied: 0 }));
  const tools = new Map();
  const seen = new Set();
  for (const r of rows.slice(0, 2000)) {
    if (!r.requestId || seen.has(r.requestId)) continue;
    seen.add(r.requestId);
    const entry = byRef.get(r.target);
    const { decision, tool, method } = r.metadata || {};
    if (!entry || !["allow", "deny"].includes(decision)) continue;
    const label = decision === "deny" ? "denied" : "allowed";
    entry[label]++;
    if (recent.length < 20)
      recent.push({
        at: r.createdAt,
        name: entry.name,
        tool: Object.hasOwn(catalog.scopes, tool) ? tool : null,
        allowed: label === "allowed",
        durationMs:
          Number.isSafeInteger(r.metadata.durationMs) && r.metadata.durationMs >= 0 && r.metadata.durationMs <= 60000
            ? r.metadata.durationMs
            : null
      });
    hours[Math.min(23, Math.floor((r.createdAt.getTime() - since) / 3600000))][label]++;
    if (method === "tools/call" && Object.hasOwn(catalog.scopes, tool)) tools.set(tool, 1 + (tools.get(tool) || 0));
  }
  return {
    recent,
    history,
    at: new Date(),
    allowed: totals.allowed,
    denied: totals.denied,
    averageMs: totals.averageMs,
    hours,
    truncated: rows.length > 2000,
    apps: [...byRef.values()],
    tools: Array.from(tools, ([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count)
  };
}
async function diagnostics(req) {
  access.requireGrant(req.user);
  const client = await owned(req);
  const server = await access.policy();
  const ready = (await access.current(client, server.revision)) && (await catalog.authorized(req.user, client));
  const connected =
    ready && (await require("./management").overview(req)).clients.some(c => c.id === client._id && c.authorizedUntil);
  return { ready, connected };
}
module.exports = { dashboard, diagnostics, preview, activity, projectActivity };
