"use strict";
/** Correlate bounded evidence from the primary channel. Never write incidents on an Admin page read. */
const observe = require("./dockerObserve");
const permissions = require("./permissionEngine");
const AppError = require("./appError");
const updater = require("./systemUpdates");

const FIVE_MINUTES = 300;
const sources = ["docker", "access", "proxy", "deployment", "config", "worker"];
const invalid = () => new AppError(400, "errors.validation");
const inside = (at, range) => Number.isFinite(at) && at >= range.since && at <= range.until;
const seconds = value => Math.floor(new Date(value).getTime() / 1000);
const can = (req, grant) => permissions.can(req.user, grant);

function windowFor(at, now) {
  if (typeof at !== "string" || !/^[1-9][0-9]{9}$/.test(at)) throw invalid();
  const center = Number(at);
  if (center > now || center < now - 604800 + FIVE_MINUTES) throw invalid();
  return {
    at: center,
    since: center - FIVE_MINUTES,
    until: Math.min(now, center + FIVE_MINUTES),
    pending: center + FIVE_MINUTES > now
  };
}

function proxySignals(logs, source, range) {
  if (
    !Array.isArray(logs?.records) ||
    !Array.isArray(logs.lines) ||
    logs.records.length !== logs.lines.length ||
    logs.records.length > 500
  )
    return null;
  const rows = [];
  for (const [index, record] of logs.records.entries()) {
    if (!inside(record?.at, range)) continue;
    const at = Math.floor(record.at);
    if (source === "access" && [502, 503].includes(record.status)) {
      rows.push({ at, kind: "http_" + record.status });
    }
    if (source !== "proxy" || record.format !== "error") continue;
    // Inspect only an Nginx error prefix. An arbitrary request path or user agent is never evidence.
    const line = String(logs.lines[index]).slice(0, 320);
    const message = line.match(/^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d \[[a-z]+\] \d+#\d+: (?:\*\d+ )?([^,]*)/i)?.[1] || "";
    if (/^limiting requests$/i.test(message) && /limiting requests, excess: \d+(?:\.\d+)? by zone /i.test(line)) {
      rows.push({ at, kind: "rate_limit" });
    } else if (
      /^(?:upstream timed out|no live upstreams|upstream prematurely closed connection|connect\(\) failed .* while connecting to upstream)/i.test(
        message
      )
    ) {
      rows.push({ at, kind: "upstream" });
    }
  }
  const partial = Boolean(logs.gap || logs.unparsed || logs.dropped || logs.truncated || logs.hasOlder || logs.hasMore);
  return { rows, state: partial ? "partial" : "read" };
}

function dockerSignals(history, range) {
  const rows = [];
  const events = history.events
    .map(row => ({ ...row, at: Math.floor(row.at / 1000) }))
    .filter(row => inside(row.at, range))
    .sort((a, b) => a.at - b.at);
  const restarts = [];
  for (const event of events) {
    const { at, action, exitCode } = event;
    const kind = action.replace("health_status: ", "");
    const row = { at, kind };
    if (action === "die" && exitCode != null) row.exitCode = exitCode;
    rows.push(row);
    // A die/137 alone is not proof of an OOM. A restart may be deliberate.
    if (action === "restart") {
      while (restarts.length && at - restarts[0] > FIVE_MINUTES) restarts.shift();
      restarts.push(at);
      if (restarts.length === 3) rows.push({ at, kind: "restart_cluster" });
    }
  }
  const partial = history.eventsLimited || history.eventGap || history.eventsStale || history.now < range.until;
  return { rows, state: partial ? "partial" : "read" };
}

function timeline(input, range) {
  const coverage = {};
  const items = [];
  for (const source of sources) {
    coverage[source] = input[source]?.state || "missing";
    for (const row of input[source]?.rows || []) {
      if (!inside(row.at, range)) continue;
      items.push({ ...row, source });
    }
  }
  items.sort((a, b) => a.at - b.at);
  // Groups exist only for this host, container and request. This does not deduplicate stored incidents.
  const groups = [];
  const last = new Map();
  for (const item of items) {
    const key = [item.source, item.kind, item.exitCode ?? ""].join("/");
    const row = last.get(key);
    if (row && item.at - row.at <= FIVE_MINUTES) {
      row.count++;
      row.lastAt = item.at;
    } else {
      const group = { ...item, lastAt: item.at, count: 1 };
      last.set(key, group);
      groups.push(group);
    }
  }
  return { range, coverage, items: groups.slice(0, 100), truncated: groups.length > 100 };
}

async function readProxy(req, instance, range, input) {
  if (!can(req, "nginx.logs.read") || !can(req, "nginx.read") || !can(req, "capacity.read")) return;
  const manager = require("./nginxManager");
  const catalog = await manager.sources(req, "primary", instance);
  if (!Array.isArray(catalog?.items)) return;
  await Promise.all(
    ["access", "proxy"]
      .map(async source => {
        const matches = catalog.items.filter(x => x.kind === (source === "access" ? "access_log" : "error_log"));
        if (!matches.length) return;
        // One bounded log window per type. Other configured sites are never assumed to be covered.
        const data = await manager.logs(req, "primary", {
          instance,
          source: matches[0].id,
          since: range.since,
          until: range.until,
          ...(source === "access" ? { status: "5xx" } : {})
        });
        const result = proxySignals(data, source, range);
        if (!result) return;
        if (matches.length > 1) result.state = "partial";
        input[source] = result;
      })
      .map(p => p.catch(() => {}))
  );
}

async function changes(req, range, input, instance) {
  if (!can(req, "nginx.config.read") || !can(req, "nginx.read") || !can(req, "capacity.read")) return;
  await require("./nginxManager").target(req.user, "primary");
  const rows = await require("../models/NginxOperation")
    .find({
      host: "primary",
      instance,
      status: "success",
      action: { $in: ["config", "restore"] },
      updatedAt: { $gte: new Date(range.since * 1000), $lt: new Date((range.until + 1) * 1000) }
    })
    .select("updatedAt -_id")
    .sort({ updatedAt: -1 })
    .limit(11)
    .lean()
    .maxTimeMS(1800);
  input.config = {
    state: rows.length > 10 ? "partial" : "read",
    rows: rows.slice(0, 10).map(row => ({ at: seconds(row.updatedAt), kind: "config_change" }))
  };
}

async function deployments(req, range, input) {
  if (!can(req, "updates.read")) return;
  const result = await updater.run("history");
  if (!Array.isArray(result?.history)) return;
  const rows = [];
  for (const row of result.history.slice(0, 50)) {
    if (!row || !["update", "deploy", "rollback"].includes(row.action)) continue;
    const started = seconds(row.startedAt),
      finished = seconds(row.finishedAt);
    if (inside(started, range)) rows.push({ at: started, kind: "deploy_start" });
    if (inside(finished, range))
      rows.push({ at: finished, kind: row.status === "success" ? "deploy_finish" : "deploy_other" });
  }
  input.deployment = { rows, state: result.history.length >= 50 ? "partial" : "read" };
}

async function localEvents(req, id, range, input, now) {
  const age = now - range.since;
  const history = await observe.history(req, id, age < 3500 ? "1h" : age < 86300 ? "24h" : "7d");
  input.docker = dockerSignals(history, range);
  if (!history.host || !can(req, "tasks.read")) return;
  const pulse = await require("../models/WorkerPresence")
    .findOne({
      host: history.host,
      kind: "core",
      lastSeenAt: { $gte: new Date(range.since * 1000), $lt: new Date((range.until + 1) * 1000) }
    })
    .sort({ lastSeenAt: -1 })
    .select("lastSeenAt -_id")
    .lean()
    .maxTimeMS(1800);
  // Presence is a last-seen snapshot, not a historical series.
  if (pulse) input.worker = { state: "partial", rows: [{ at: seconds(pulse.lastSeenAt), kind: "heartbeat" }] };
}

let busy = 0;
async function inspect(req, id) {
  if (req.user?.role !== "admin" || !can(req, "docker.read") || !can(req, "incidents.read"))
    throw new AppError(403, "errors.forbidden");
  observe.target(id);
  const now = Math.floor(Date.now() / 1000);
  const range = windowFor(req.query.at, now);
  const instance = req.query.instance ?? "system";
  if (!["system", "aapanel"].includes(instance)) throw invalid();
  if (busy >= 2) throw new AppError(429, "errors.service_unavailable");
  busy++;
  try {
    const input = {};
    await Promise.allSettled([
      localEvents(req, id, range, input, now),
      deployments(req, range, input),
      changes(req, range, input, instance),
      readProxy(req, instance, range, input)
    ]);
    return { containerId: id, instance, host: "primary", ...timeline(input, range) };
  } finally {
    busy--;
  }
}
module.exports = { inspect, windowFor, proxySignals, dockerSignals, timeline };
