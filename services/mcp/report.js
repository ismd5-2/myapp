"use strict";
// No free text, identifiers, logs, task names or secrets enter the model.
// It can only prioritize an observation already supported by evidence.
const { z } = require("zod");
const catalog = require("./catalog");
const sessions = require("./sessions");
const access = require("./policy");
const { Client } = require("../../models/Mcp");
const profiles = require("../adminAssistantProfiles");
const provider = require("../adminAssistantProvider");
const usage = require("../adminAssistantUsage");
const doctor = require("./doctor");
const recipes = Object.freeze({
  ...doctor.recipes,
  health: ["system_health"],
  tasks: ["task_summary"],
  backups: ["backup_health"],
  connections: [],
  daily: ["system_health", "task_summary", "backup_health"]
});
function permitted(user, kind) {
  return (
    Object.hasOwn(recipes, kind) &&
    access.scoped(user) &&
    access.scoped(user, "system.write") &&
    recipes[kind].every(tool => catalog.permitted(user, tool))
  );
}
function eligible(profile) {
  return profile.enabled && profile.configured && profile.capabilities?.chat !== false && profile.dailyRequests > 0;
}
async function available(user) {
  if (user.role !== "admin" || !access.scoped(user, "system.write")) return [];
  const { profiles: rows } = await profiles.list({ user });
  return rows
    .filter(eligible)
    .map(({ id, revision, name, model, dailyRequests }) => ({ id, revision, name, model, dailyRequests }));
}
async function model(rule, user) {
  if (!rule.profile) return null;
  profiles.assertAdmin({ user });
  const selected = await profiles.read(rule.profile);
  if (!eligible(profiles.publicProfile(selected)) || selected.revision !== rule.profileRevision) throw Error("profile");
  return selected;
}
async function observe(rule, user) {
  if (!permitted(user, rule.kind)) throw Error("forbidden");
  const metrics = {},
    findings = [],
    issues = [];
  for (const tool of recipes[rule.kind]) {
    const reading = await catalog.read(user, { tool, owner: user._id }, {});
    if (!reading) throw Error("missing");
    if (doctor.advanced(rule.kind)) {
      doctor.diagnose(tool, reading, metrics, issues, findings);
      if (tool === "system_health" && (!reading.ready || reading.stale))
        findings.push({
          tool,
          issue: "readiness",
          impact: "service",
          certainty: reading.stale ? "incomplete" : "measured",
          observedAt: reading.observedAt
        });
      if (tool === "task_summary" && (reading.failed24h || reading.stale))
        findings.push({
          tool,
          issue: reading.failed24h ? "failures" : "stale",
          impact: "review",
          certainty: "measured",
          observedAt: null
        });
    }
    if (tool === "system_health") {
      metrics.ready = reading.ready && !reading.stale;
      if (!metrics.ready) issues.push("readiness");
    }
    if (tool === "task_summary") {
      metrics.active = reading.active;
      metrics.failed24h = reading.failed24h;
      metrics.stale = reading.stale;
      if (reading.failed24h) issues.push("failures");
      if (reading.stale) issues.push("stale");
    }
    if (tool === "backup_health") {
      metrics.backups = reading.total;
      metrics.recentBackup = !reading.olderThan24h && reading.total > 0;
      if (!metrics.recentBackup) issues.push("backup");
    }
  }
  if (["daily", "connections"].includes(rule.kind)) {
    const { enabled, revision } = await access.policy();
    const now = Date.now();
    metrics.expiring = 0;
    metrics.nearLimit = 0;
    const clients = Client.find({ owner: user._id })
      .select("+grant +sessions +requests")
      .lean()
      .cursor({ batchSize: 32 });
    for await (const row of clients) {
      if (enabled && row.origin === rule.origin) {
        metrics.expiring += sessions
          .active(row, revision, now)
          .filter(g => g.refreshUntil.getTime() <= now + 86400000).length;
      }
      if (row.requests?.filter(x => x.getTime() > now - 60000).length >= Math.ceil(access.limitFor(row) * 0.8))
        metrics.nearLimit++;
    }
    if (metrics.expiring) issues.push("expiry");
    if (metrics.nearLimit) issues.push("quota");
  }
  return { metrics, issues, ...(doctor.advanced(rule.kind) ? { findings } : {}) };
}
async function prioritize(user, profile, observed, guard) {
  const choices = observed.issues.length ? observed.issues : ["clear"];
  if (!profile) return { focus: choices[0], mode: "local" };
  const input = {
    instructions:
      "Select the single most important supported issue for an operator to review. If no issues exist select clear. Use only the supplied enum. No actions.",
    messages: [{ role: "user", content: JSON.stringify({ metrics: observed.metrics, issues: observed.issues }) }],
    tools: [],
    maxTokens: Math.min(256, profile.maxOutputTokens || 256),
    signal: AbortSignal.any([guard.signal, AbortSignal.timeout(20000)]),
    schemaName: "mcp_attention",
    schema: {
      type: "object",
      properties: { focus: { type: "string", enum: choices } },
      required: ["focus"],
      additionalProperties: false
    }
  };
  try {
    const result = await usage.run({ user }, profile, input, async () => {
      await guard.check();
      return provider.complete(profile, input);
    });
    if (result.calls?.length) throw Error("tool");
    const { focus } = z.strictObject({ focus: z.enum(choices) }).parse(JSON.parse(result.content));
    return { focus, mode: "ai" };
  } catch (error) {
    return { focus: choices[0], mode: error.i18nKey === "admin_ai.budget_exceeded" ? "budget" : "fallback" };
  }
}
module.exports = { advanced: doctor.advanced, recipes, permitted, available, model, observe, prioritize };
