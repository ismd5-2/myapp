"use strict";
const permissions = require("./adminPermissions");
const features = require("./featureFlags");
const Flag = require("../models/FeatureFlag");
const AppError = require("./appError");
const registry = require("./configRegistry");
const sources = require("./changeTimelineSources");

const rules = {
  logs: ["system.read"],
  incidents: ["incidents.read"],
  config: ["audit.read", "settings.read"],
  deployments: ["updates.read"],
  capacity: ["capacity.read"],
  disk: ["capacity.read"],
  journey: ["api.read"]
};
const HOST = /^[a-zA-Z0-9_.:\-]{1,160}$/;
const SHA = /^[a-f0-9]{40}$/;
const id = value => (typeof value === "string" && HOST.test(value) ? value : null);
const sha = value => (typeof value === "string" && SHA.test(value) ? value : null);
const metric = value => (Number.isFinite(value) && value >= 0 ? value : null);
const http = code => (Number.isInteger(code) && code >= 100 && code < 600 ? code : null);
const at = value => new Date(value).getTime();
function criteria(query, now) {
  if (
    Object.entries(query).some(([k, v]) => !["to", "minutes", "host", "requestId"].includes(k) || typeof v !== "string")
  )
    throw new AppError(400, "errors.validation");
  const minutes = query.minutes ?? "60",
    to = query.to ?? String(now);
  if (
    !["15", "60", "360", "1440"].includes(minutes) ||
    !/^\d{13}$/.test(to) ||
    Number(to) > now + 60000 ||
    (query.requestId && !id(query.requestId)) ||
    (query.host && !id(query.host))
  )
    throw new AppError(400, "errors.validation");
  const end = Math.min(now, Number(to));
  return { from: end - Number(minutes) * 60000, to: end, host: query.host || "", requestId: query.requestId || "" };
}

// Keep only approved labels and boolean transitions. Never include free text,
// log messages, request bodies, actor snapshots, exception text or arbitrary keys.
const safeFields = new Set([
  "enabled",
  "active",
  "public",
  "status",
  "limit",
  "interval",
  ...registry.keys.filter(key => !registry.definition(key).sensitive)
]);
function configuration(row) {
  const fields =
    Array.isArray(row.metadata?.keys) && row.metadata.keys.length
      ? row.metadata.keys
      : [row.target, ...(row.changes || []).map(item => item?.field)];
  const visible = [...new Set(fields.filter(key => safeFields.has(key)))].slice(0, 5);
  const toggles = (row.changes || [])
    .filter(
      change => safeFields.has(change?.field) && typeof change.before === "boolean" && typeof change.after === "boolean"
    )
    .slice(0, 5)
    .map(({ field, before, after }) => ({ field, before, after }));
  return {
    at: at(row.createdAt),
    requestId: id(row.requestId),
    fields: visible,
    toggles,
    count: (Array.isArray(row.metadata?.keys) ? row.metadata.keys.length : 0) || row.changes?.length || 1,
    group: row.action === "config.group_apply"
  };
}
const project = {
  logs: r => ({
    at: at(r.time),
    host: id(r.nodeId) || id(r.nodeLabel),
    label: id(r.nodeLabel),
    sha: sha(r.releaseSha),
    requestId: id(r.requestId),
    state: r.level === "error" ? "error" : "warn",
    http: http(r.statusCode)
  }),
  incidents: r => {
    const sample = r.sample || {};
    return {
      at: at(r.lastSeenAt),
      host: id(sample.nodeId) || id(r.host),
      label: id(sample.nodeLabel),
      sha: id(sample.nodeId) ? sha(sample.releaseSha) : null,
      recordedSha: sha(r.releaseSha),
      requestId: id(sample.requestId),
      http: http(sample.statusCode),
      episode: metric(r.episode),
      incident: id(String(r._id)),
      state: ["open", "investigating", "mitigating", "monitoring", "resolved", "ignored"].includes(r.status)
        ? r.status
        : null
    };
  },
  config: configuration,
  deployments: r => ({
    at: r.end,
    targetSha: sha(r.sha),
    state: r.rollback ? "rollback" : r.success ? "success" : "unconfirmed"
  }),
  capacity: r => ({
    at: at(r.measuredAt),
    host: id(r.summary?.nodeId) || id(r.summary?.label),
    label: id(r.summary?.label),
    sha: sha(r.summary?.release?.releaseSha),
    cpu: metric(r.summary?.capacity?.process?.cpuPct),
    rss: metric(r.summary?.capacity?.process?.rssMb)
  }),
  disk: r => ({
    at: at(r.at),
    host: id(r.nodeId) || id(r.label),
    label: id(r.label),
    free: metric(r.values?.availableBytes)
  }),
  journey: r => ({
    at: at(r.finished),
    host: id(r.nodeId),
    sha: sha(r.releaseSha),
    state: r.failed ? "failed" : r.recovered ? "recovered" : "success",
    step: ["page", "api"].includes(r.failed) ? r.failed : null
  })
};
async function read(source, scope) {
  let timer;
  try {
    const rows = await Promise.race([
      sources[source](scope),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), 3200);
      })
    ]);
    const events = rows
      .slice(0, sources.MAX)
      .map(r => ({ source, ...project[source](r) }))
      .filter(r => Number.isFinite(r.at) && r.at > scope.from && r.at <= scope.to);
    const partial =
      events.length !== rows.length ||
      events.some(
        event =>
          (source === "capacity" && (event.cpu === null || event.rss === null)) ||
          (source === "disk" && (!event.host || event.free === null)) ||
          (source === "deployments" && !event.targetSha)
      );
    const status = rows.length > sources.MAX ? "limited" : partial ? "partial" : events.length ? "ok" : "empty";
    return { source, status, events };
  } catch {
    return { source, status: "unavailable", events: [] };
  } finally {
    clearTimeout(timer);
  }
}
async function snapshot(req, query = {}) {
  if (!permissions.can(req.user, "system.read")) throw new AppError(403, "errors.forbidden");
  const scope = criteria(query, Date.now());
  // Read the current switch even on a replica whose feature cache has not reloaded.
  const flag = await Flag.findOne({ key: "change_timeline", _trash: { $exists: false } })
    .select("key enabled rollout users roles")
    .maxTimeMS(1200)
    .lean();
  if (flag ? !features.matches(flag, { user: req.user }) : req.user.role !== "admin")
    return { enabled: false, events: [], sources: [] };
  const allowed = Object.keys(rules).filter(source => rules[source].every(grant => permissions.can(req.user, grant)));
  const results = await Promise.all(allowed.map(source => read(source, scope)));
  const events = results.flatMap(result => result.events).sort((a, b) => b.at - a.at);
  return {
    enabled: true,
    ...scope,
    limit: sources.MAX,
    sources: results.map(({ source, status, events }) => ({ source, status, count: events.length })),
    events
  };
}
module.exports = { snapshot };
