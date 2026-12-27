/**
 * Trace ID search + bounded local slow API alerts.
 * Trace lookups only contact the fixed administrator-configured Tempo host;
 * client supplied values never become URLs or raw Tempo payloads.
 */
const tablePresentation = require("./tablePresentation");
const config = require("./config");
const logger = require("./logger");
const SystemLog = require("../models/SystemLog");
const AppError = require("./appError");
const { ObjectId } = require("bson");
const { BOUNDS, percentile } = require("./clusterCapacity");

const TRACE_ID = /^[a-f0-9]{32}$/;
const MAX_RECENT = 300;
const WINDOW_MS = 15 * 60000;
const BUCKET_MS = 10000;
const traffic = new Map();
const recent = [];
const warned = new Map();

function policy() {
  const settings = config.get("trace_monitor_policy", {}) || {};
  const thresholdMs = Number(settings.thresholdMs);
  const cooldownMinutes = Number(settings.cooldownMinutes);
  return {
    enabled: settings.enabled !== false,
    thresholdMs: Number.isInteger(thresholdMs) && thresholdMs >= 200 && thresholdMs <= 60000 ? thresholdMs : 1500,
    cooldownMinutes:
      Number.isInteger(cooldownMinutes) && cooldownMinutes >= 1 && cooldownMinutes <= 1440 ? cooldownMinutes : 5
  };
}

async function updatePolicy(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AppError(400, "errors.validation");
  const current = policy();
  const value = { ...current };
  if (Object.hasOwn(input, "enabled")) {
    if (typeof input.enabled !== "boolean") throw new AppError(400, "errors.validation");
    value.enabled = input.enabled;
  }
  for (const [field, low, high] of [
    ["thresholdMs", 200, 60000],
    ["cooldownMinutes", 1, 1440]
  ]) {
    if (!Object.hasOwn(input, field)) continue;
    if (!Number.isInteger(input[field]) || input[field] < low || input[field] > high)
      throw new AppError(400, "errors.validation");
    value[field] = input[field];
  }
  await config.set("trace_monitor_policy", value, "object", "Trace API latency alerts", false);
  return policy();
}

function safePath(req) {
  // Prefer Express route templates over actual URL segments (which can contain private data).
  const route = req.route?.path;
  const base = String(req.baseUrl || "");
  let result = typeof route === "string" ? base + route : "/api/:unmatched";
  result = result
    .replace(/mcpc_[\w-]{43}/g, ":client")
    .replace(/\b[0-9a-f]{24,}\b/gi, ":id")
    .replace(/\/\d+(?=\/|$)/g, "/:id");
  return result.slice(0, 160).replace(/[?#]/g, "");
}

function recordRequest(req, statusCode, durationMs) {
  const path = String(req.originalUrl || req.path || "").split("?")[0];
  if (
    !path.startsWith("/api/") ||
    path === "/api/admin/core/tracing" ||
    path.startsWith("/api/admin/core/tracing/") ||
    !Number.isFinite(durationMs) ||
    durationMs < 0
  )
    return;
  const now = Date.now();
  const at = Math.floor(now / BUCKET_MS) * BUCKET_MS;
  if (!traffic.has(at)) {
    for (const time of traffic.keys()) if (time <= at - WINDOW_MS) traffic.delete(time);
    traffic.set(
      at,
      BOUNDS.map(() => 0)
    );
  }
  traffic.get(at)[BOUNDS.findIndex(bound => durationMs <= bound)]++;
  const rule = policy();
  if (durationMs < rule.thresholdMs) return;
  const critical = durationMs >= 3 * rule.thresholdMs;
  const event = {
    time: new Date(now).toISOString(),
    method: String(req.method || "GET").slice(0, 8),
    path: safePath(req),
    durationMs: Math.round(durationMs),
    statusCode: Number(statusCode) || 0,
    requestId: String(req.id || ""),
    traceId: req.traceId || null,
    node: String(process.env.CLUSTER_NODE_LABEL || process.env.HOSTNAME || "app").slice(0, 64),
    critical
  };
  recent.unshift(event);
  if (recent.length > MAX_RECENT) recent.length = MAX_RECENT;
  if (!rule.enabled) return;
  const key = event.method + " " + event.path + (critical ? " critical" : " warning");
  // A bounded cooldown avoids flooding MongoDB, socket notifications and emails.
  for (const [name, time] of warned) if (now - time > 86400000) warned.delete(name);
  if (now - (warned.get(key) || 0) < rule.cooldownMinutes * 60000) return;
  warned.set(key, now);
  if (warned.size > 1200) warned.delete(warned.keys().next().value);
  const info = { ...event, thresholdMs: rule.thresholdMs };
  // Logger persists warn/error events in SystemLog and emits realtime admin notifications.
  if (critical) logger.error("tracing.slow_api", { ...info, alert: true });
  else logger.warn("tracing.slow_api", info);
}

function overview() {
  const now = Date.now();
  const at = Math.floor(now / BUCKET_MS) * BUCKET_MS;
  const windowEvents = recent.filter(entry => now - Date.parse(entry.time) <= WINDOW_MS);
  const histogram = BOUNDS.map(() => 0);
  for (const [time, bucket] of traffic) {
    if (time <= at - WINDOW_MS) continue;
    for (const [index, count] of bucket.entries()) histogram[index] += count;
  }
  const tracingEnabled = /^(true|1|on)$/i.test(process.env.TRACING_ENABLED || "");
  return {
    policy: policy(),
    tracingEnabled,
    tempoConfigured: Boolean(process.env.TEMPO_QUERY_URL || tracingEnabled),
    samples: windowEvents.length,
    requestSamples: histogram.reduce((total, count) => total + count, 0),
    p95Ms: percentile(histogram, 95),
    critical: windowEvents.filter(item => item.critical).length,
    recentLimit: MAX_RECENT,
    recent: windowEvents.slice(0, 15)
  };
}

async function alerts(input = {}) {
  const { cursor, limit = 10, q } = input;
  const max = Number(limit);
  if (!Number.isInteger(max) || max < 1 || max > 50) throw new AppError(400, "errors.validation");
  const query = { message: "tracing.slow_api" };
  const offset = tablePresentation.offset(input, max);
  const pattern = tablePresentation.pattern(q);
  if (pattern) {
    const fields = [
      "path",
      "method",
      "requestId",
      "details.path",
      "details.method",
      "details.traceId",
      "details.node",
      "details.requestId"
    ];
    query.$and = [{ $or: fields.map(field => ({ [field]: pattern })) }];
  }
  if (cursor) {
    if (typeof cursor !== "string" || cursor.length > 200) throw new AppError(400, "errors.validation");
    if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(cursor) && Number.isFinite(Date.parse(cursor)))
      query.time = { $lt: new Date(cursor) };
    else {
      let value;
      try {
        value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
      } catch {
        throw new AppError(400, "errors.validation");
      }
      if (
        !value ||
        typeof value.time !== "string" ||
        !Number.isFinite(Date.parse(value.time)) ||
        !/^[a-f0-9]{24}$/.test(value.id || "")
      )
        throw new AppError(400, "errors.validation");
      const time = new Date(value.time);
      query.$or = [{ time: { $lt: time } }, { time, _id: { $lt: new ObjectId(value.id) } }];
    }
  }
  const read = SystemLog.find(query).sort({ time: -1, _id: -1 });
  if (offset !== null) read.skip(offset);
  const [entries, total] = await Promise.all([
    read.limit(offset === null ? max + 1 : max).lean(),
    offset === null ? null : SystemLog.countDocuments(query)
  ]);
  const list = entries.slice(0, max).map(row => ({
    id: String(row._id),
    time: row.time,
    level: row.level,
    method: row.method || row.details?.method || "",
    path: row.path || row.details?.path || "",
    durationMs: row.details?.durationMs || 0,
    traceId: TRACE_ID.test(row.details?.traceId || "") ? row.details.traceId : null,
    statusCode: row.statusCode || row.details?.statusCode || 0,
    node: row.details?.node || "",
    requestId: row.requestId || row.details?.requestId || ""
  }));
  if (total !== null) return { items: list, total };
  const last = list.at(-1);
  return {
    items: list,
    cursor:
      entries.length > max
        ? Buffer.from(JSON.stringify({ time: new Date(last.time).toISOString(), id: last.id })).toString("base64url")
        : null
  };
}

function attribute(span, name) {
  const item = (span || []).find(entry => entry.key === name);
  return item?.value?.stringValue || item?.value?.intValue || "";
}

function decodeTempoSpanId(value) {
  if (typeof value !== "string") return null;
  // OTLP protobuf JSON represents 8-byte IDs as base64, while some
  // trace producers/tests provide W3C hexadecimal IDs.
  if (/^[a-f0-9]{16}$/.test(value)) return value;
  if (!/^[A-Za-z0-9+/]{11}=$/.test(value)) return null;
  const bytes = Buffer.from(value, "base64");
  return bytes.length === 8 && bytes.toString("base64") === value ? bytes.toString("hex") : null;
}

function waterfall(raw, traceId) {
  const spans = [];
  const batches = raw?.batches ?? raw?.resourceSpans;
  if (!Array.isArray(batches)) throw new Error("invalid_trace");
  let truncated = batches.length > 80;
  batchesLoop: for (const batch of batches.slice(0, 80)) {
    const service = String(attribute(batch.resource?.attributes, "service.name") || "service").slice(0, 80);
    for (const scope of batch.scopeSpans || batch.instrumentationLibrarySpans || []) {
      for (const span of scope.spans || []) {
        if (spans.length >= 300) {
          truncated = true;
          break batchesLoop;
        }
        const id = decodeTempoSpanId(span.spanId);
        if (!id) continue;
        let start, end;
        try {
          start = BigInt(span.startTimeUnixNano || "0");
          end = BigInt(span.endTimeUnixNano || "0");
        } catch {
          continue;
        }
        if (start <= 0n || end < start) continue;
        spans.push({
          id,
          parentId: decodeTempoSpanId(span.parentSpanId),
          name: String(span.name || "span")
            .split("?")[0]
            .replace(/\/[A-Za-z0-9_-]{20,}(?=\/|$)/g, "/:id")
            .slice(0, 110),
          service,
          durationMs: Number((end - start) / 100000n) / 10,
          start,
          end,
          status:
            Number(
              attribute(span.attributes, "http.response.status_code") || attribute(span.attributes, "http.status_code")
            ) || null,
          error: [2, "2", "STATUS_CODE_ERROR"].includes(span.status?.code)
        });
      }
    }
  }
  spans.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  if (!spans.length) return { traceId, durationMs: 0, spans: [] };
  const first = spans[0].start;
  const last = spans.reduce((max, span) => (span.end > max ? span.end : max), first);
  return {
    traceId,
    durationMs: Number((last - first) / 100000n) / 10,
    truncated,
    spans: spans.map(({ start, end, ...span }) => ({
      ...span,
      offsetMs: Number((start - first) / 100000n) / 10
    }))
  };
}

async function lookupTrace(id) {
  const input = String(id || "")
    .trim()
    .toLowerCase();
  if (!/^[a-f0-9]{16,32}$/.test(input) || /^0+$/.test(input)) throw new AppError(400, "errors.validation");
  // Tempo search may omit leading zeros in otherwise valid 128-bit IDs.
  const traceId = input.padStart(32, "0");
  if (!process.env.TEMPO_QUERY_URL && !/^(true|1|on)$/i.test(process.env.TRACING_ENABLED || ""))
    return { traceId, unavailable: true, reason: "tempo_not_configured" };
  let base;
  try {
    base = new URL(process.env.TEMPO_QUERY_URL || "http://tempo:3200");
  } catch {
    return { traceId, unavailable: true, reason: "tempo_unavailable" };
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") throw new AppError(503, "errors.service_unavailable");
  // Fixed server-side endpoint; no user supplied hostname, path, or query parameters.
  const url = new URL("/api/traces/" + traceId, base);
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: "error" });
  } catch (_) {
    return { traceId, unavailable: true, reason: "tempo_unavailable" };
  }
  if (response.status === 404) return { traceId, notFound: true };
  if (!response.ok) return { traceId, unavailable: true, reason: "tempo_unavailable" };
  try {
    if (Number(response.headers?.get?.("content-length") || 0) > 2_000_000)
      return { traceId, unavailable: true, reason: "trace_too_large" };
    const reader = response.body?.getReader?.();
    if (!reader) return waterfall(await response.json(), traceId);
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 2_000_000) {
        await reader.cancel();
        return { traceId, unavailable: true, reason: "trace_too_large" };
      }
      chunks.push(Buffer.from(value));
    }
    return waterfall(JSON.parse(Buffer.concat(chunks).toString("utf8")), traceId);
  } catch (_) {
    return { traceId, unavailable: true, reason: "invalid_trace" };
  }
}

module.exports = { overview, updatePolicy, recordRequest, alerts, lookupTrace, waterfall, safePath };
