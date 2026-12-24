"use strict";
const { z } = require("zod");
const { number, stale } = require("./metrics");
const minute = 60000;
const signals = {
  cpu: { grants: ["capacity.read"], threshold: 90, max: 100, hold: 10 },
  disk: { grants: ["capacity.read"], threshold: 15, max: 100, hold: 0 },
  tls: { tool: "ssl_certificates", threshold: 15, max: 365, hold: 0 },
  auth: { grants: ["audit.read"], threshold: 1, max: 500, hold: 0 },
  ci: { tool: "github_ci_status" },
  backup: { tool: "backup_verification_history" },
  deployment: { tool: "deployment_status" }
};
const names = Object.keys(signals);
const hour = z.number().int().min(0).max(23);
function schema(name) {
  const settings = signals[name];
  return z.strictObject({
    revision: z
      .string()
      .regex(/^[\w-]{43}$/)
      .nullable(),
    background: z.literal(true),
    channel: z.enum(["admin", "notifyvn"]),
    cooldown: z.number().int().min(1).max(1440),
    quietFrom: hour,
    quietUntil: hour,
    recovery: z.boolean(),
    ...(settings.max ? { threshold: z.number().min(0).max(settings.max), hold: z.number().int().min(0).max(1440) } : {})
  });
}
function quiet(rule, now) {
  const h = new Date(now + 7 * 3600000).getUTCHours();
  const { quietFrom: a, quietUntil: b } = rule;
  return a === b ? false : a < b ? h >= a && h < b : h >= a || h < b;
}
// A repeated sample cannot extend the observation window. Missing samples reset evidence,
// not the open incident. Wait for a fresh good sample before announcing recovery.
function transition(rule, previous, point, now) {
  const state = { ...previous };
  if (!point || stale(point.at, now, 90000) || number(point.value) === null) {
    delete state.since;
    state.samples = 0;
    return { state, status: "missing" };
  }
  if (point.at <= state.last) return { state, status: "duplicate" };
  const gap = point.at - state.last > 90000 || point.source !== state.source;
  state.last = point.at;
  state.source = point.source;
  state.value = point.value;
  if (!point.bad) {
    delete state.since;
    state.samples = 0;
    const recovered = !!state.active;
    state.active = false;
    if (recovered && rule.recovery && !quiet(rule, now)) return { state, status: "recovered", event: "recovered" };
    return { state, status: "healthy" };
  }
  if (gap || !state.since) {
    state.since = point.at;
    state.samples = 0;
  }
  state.samples++;
  if (point.at - state.since < rule.hold * minute || state.samples < rule.hold + 1)
    return { state, status: "measuring" };
  if (state.active) return { state, status: "active" };
  if (quiet(rule, now) || now - state.sent < rule.cooldown * minute) return { state, status: "suppressed" };
  state.active = true;
  state.sent = now;
  return { state, status: "active", event: "alert" };
}
function occurrence(rule, previous, point, now) {
  const state = { ...previous };
  if (!point || stale(point.at, now, 15 * minute) || point.at < rule.started) return { state, status: "missing" };
  if (point.at <= state.last || point.source === state.source) return { state, status: "duplicate" };
  state.source = point.source;
  state.last = point.at;
  const recover = state.active && !point.bad;
  state.active = point.bad;
  if (!point.bad && (!recover || !rule.recovery)) return { state, status: "healthy" };
  if (quiet(rule, now) || now - state.sent < rule.cooldown * minute) return { state, status: "suppressed" };
  state.sent = now;
  const event = point.bad ? "alert" : "recovered";
  return { state, status: event, event };
}
async function observe(name, rule, user, now) {
  if (["cpu", "disk"].includes(name)) {
    const rows = (await require("../adminCapacity").snapshot()).items;
    const host = rows.find(r => r.host.id === "primary" && r.state === "available");
    if (!host) return null;
    const data = host.data,
      mount = data?.mounts?.find(r => r.state === "available")?.data;
    const value =
      name === "cpu"
        ? number(data?.cpuPercent)
        : mount?.totalBytes > 0 && number(mount.availableBytes) !== null
          ? (100 * mount.availableBytes) / mount.totalBytes
          : null;
    if (value === null || value > 100 || !data?.bootId || !data.identity) return null;
    return {
      value,
      bad: name === "cpu" ? value > rule.threshold : value < rule.threshold,
      at: Date.parse(host.measuredAt),
      source: require("./policy").hash(data.identity + ":" + data.bootId)
    };
  }
  if (name === "auth") {
    const count = await require("../../models/AuditLog")
      .countDocuments({
        actor: user._id,
        resource: "mcp",
        action: { $in: ["mcp.replay", "mcp.request"] },
        "metadata.decision": "deny",
        "metadata.reason": { $in: ["refresh_reused", "code_reused", "revoked", "forbidden"] },
        createdAt: { $gte: new Date(now - 300000), $lte: new Date(now) }
      })
      .maxTimeMS(1200);
    return { value: count, bad: count >= Math.max(1, rule.threshold), at: now, source: "owner" };
  }
  const tool = signals[name].tool;
  const r = await require("./catalog").read(user, { owner: user._id, tool }, {});
  if (name === "tls") {
    const cert = r?.items[0];
    if (!r?.available || !cert?.expiresAt || (!cert.days && cert.days !== 0)) return null;
    if ((r.limited || r.items.some(i => i.days === null)) && cert.days >= rule.threshold) return null;
    return { at: Date.parse(r.at), value: Math.max(0, cert.days), bad: cert.days < rule.threshold, source: cert.ref };
  }
  const row = r?.items.find(i => !i.stale && ["success", "failed", "timed_out", "interrupted"].includes(i.status));
  if (!row) return null;
  const source = require("./policy").hash([row.taskId, row.runId, row.attempt, row.status].join(":"));
  return {
    at: Date.parse(row.updatedAt),
    bad: name === "deployment" ? row.status === "success" : row.status !== "success",
    source
  };
}
module.exports = { signals, names, schema, quiet, transition, occurrence, observe };
