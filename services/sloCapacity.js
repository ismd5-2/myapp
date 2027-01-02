const mongoose = require("mongoose");
const os = require("node:os");
const { monitorEventLoopDelay } = require("node:perf_hooks");
const Sample = require("../models/SloCapacitySample");
const CoreJob = require("../models/CoreJob");
const WebhookDelivery = require("../models/WebhookDelivery");
const config = require("./config");
const AppError = require("./appError");
const clusterCapacity = require("./clusterCapacity");
const sloBudget = require("./sloBudget");

const CONFIG_KEY = "slo_capacity_settings";
const WINDOW_MS = 15 * 60 * 1000;
const SNAPSHOT_TTL_MS = 5000;
const BASELINE_INTERVAL_MS = sloBudget.BUCKET_MS;
const PROCESS_STARTED_AT = Date.now() - process.uptime() * 1000;
const BACKGROUND_INTERVAL_MS = 60 * 1000;
const VIEW_INTERVAL_MS = 5000;
const GROUPS = ["auth", "adminApi", "publicPages", "webhooks", "jobs", "bffWeb", "bffMobile", "bffAdmin", "api"];
const activeRequests = Object.fromEntries(GROUPS.map(name => [name, 0]));

const DEFAULT_SETTINGS = Object.freeze({
  minSamples: 20,
  alertConsecutive: 3,
  alertCooldownMinutes: 30,
  slo: {
    api: { targetPct: 99, p95Ms: 1200, errorRatePct: 2 },
    auth: { targetPct: 99.5, p95Ms: 800, errorRatePct: 2 },
    adminApi: { targetPct: 99, p95Ms: 1200, errorRatePct: 2 },
    publicPages: { targetPct: 99.5, p95Ms: 800, errorRatePct: 1 },
    bffWeb: { targetPct: 99, p95Ms: 1200, errorRatePct: 2 },
    bffMobile: { targetPct: 99, p95Ms: 1200, errorRatePct: 2 },
    bffAdmin: { targetPct: 99, p95Ms: 1800, errorRatePct: 2 },
    webhooks: { targetPct: 99, p95Ms: 3000, errorRatePct: 5 },
    jobs: { targetPct: 99, p95Ms: 5000, errorRatePct: 5 }
  },
  capacity: {
    requestRps: 40,
    jobBacklog: 100,
    webhookBacklog: 100,
    socketConnections: 500,
    eventLoopP95Ms: 100,
    processRssMb: 1024,
    processCpuPct: 80,
    mongoLatencyMs: 100,
    redisLatencyMs: 50
  }
});

const distributions = Object.fromEntries(GROUPS.map(name => [name, new Map()]));
const baselineCache = new Map();
const watchers = new Set();
let latestLocal = null;
let lastCpu = process.cpuUsage();
let lastCpuAt = performance.now();
let backgroundPending = false;
const breachState = new Map();
const loop = monitorEventLoopDelay({ resolution: 20 });
let backgroundTimer = null;
let viewerTimer = null;
let loopTimer = null;
let tick = 0;
let lastBaselineBucket = 0;
let lastLoop = { p50Ms: null, p95Ms: null, p99Ms: null, maxMs: null };

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function number(value, fallback, min, max) {
  const result = Number(value);
  return Number.isFinite(result) && result >= min && result <= max ? result : fallback;
}

function normalizeSettings(raw = {}) {
  const next = clone(DEFAULT_SETTINGS);
  next.minSamples = number(raw.minSamples, next.minSamples, 1, 10000);
  next.alertConsecutive = number(raw.alertConsecutive, next.alertConsecutive, 1, 20);
  next.alertCooldownMinutes = number(raw.alertCooldownMinutes, next.alertCooldownMinutes, 1, 1440);
  for (const name of GROUPS) {
    const source = raw.slo?.[name] || {};
    next.slo[name] = {
      targetPct: number(source.targetPct, next.slo[name].targetPct, 90, 100),
      p95Ms: number(source.p95Ms, next.slo[name].p95Ms, 10, 120000),
      errorRatePct: number(source.errorRatePct, next.slo[name].errorRatePct, 0, 100)
    };
  }
  for (const [key, fallback] of Object.entries(next.capacity))
    next.capacity[key] = number(raw.capacity?.[key], fallback, 1, 1_000_000);
  return next;
}

function settings() {
  return normalizeSettings(config.get(CONFIG_KEY, {}) || {});
}

async function updateSettings(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AppError(400, "errors.validation");
  const current = settings();
  const merged = {
    ...current,
    ...input,
    slo: { ...current.slo, ...(input.slo || {}) },
    capacity: { ...current.capacity, ...(input.capacity || {}) }
  };
  for (const name of GROUPS) merged.slo[name] = { ...current.slo[name], ...(input.slo?.[name] || {}) };
  const normalized = normalizeSettings(merged);
  for (const key of ["minSamples", "alertConsecutive", "alertCooldownMinutes"])
    if (input[key] !== undefined && Number(input[key]) !== normalized[key])
      throw new AppError(400, "errors.validation");
  for (const name of GROUPS) {
    for (const key of ["targetPct", "p95Ms", "errorRatePct"])
      if (input.slo?.[name]?.[key] !== undefined && Number(input.slo[name][key]) !== normalized.slo[name][key])
        throw new AppError(400, "errors.validation");
  }
  for (const key of Object.keys(current.capacity))
    if (input.capacity?.[key] !== undefined && Number(input.capacity[key]) !== normalized.capacity[key])
      throw new AppError(400, "errors.validation");
  await config.set(CONFIG_KEY, normalized, "object", "SLO and capacity thresholds", false);
  metricCache = null;
  return normalized;
}

function classify(req) {
  const path = String(req.path || req.originalUrl || "")
    .split("?")[0]
    .toLowerCase();
  if (["/mcp/zalo/events/wait", "/mcp/telegram/events/wait", "/mcp/facebook/events/wait"].includes(path)) return null;
  if (path.startsWith("/api/bff/v1/web/")) return "bffWeb";
  if (path.startsWith("/api/bff/v1/mobile/")) return "bffMobile";
  if (path.startsWith("/api/bff/v1/admin/")) return "bffAdmin";
  if (path.startsWith("/api/auth/")) return "auth";
  if (path.startsWith("/api/admin/")) return "adminApi";
  if (path.startsWith("/api/")) return "api";
  if (["GET", "HEAD"].includes(req.method) && !path.startsWith("/api/")) return "publicPages";
  return null;
}

function record(name, durationMs, ok = true, statusCode = 200) {
  if (!Object.hasOwn(distributions, name)) return;
  const value = Number(durationMs);
  if (!Number.isFinite(value) || value < 0) return;
  const bucket = Math.floor(Date.now() / 10000) * 10000;
  const distribution = distributions[name];
  if (!distribution.has(bucket)) {
    for (const at of distribution.keys()) if (at < bucket - WINDOW_MS + 10000) distribution.delete(at);
    distribution.set(bucket, {
      histogram: clusterCapacity.BOUNDS.map(() => 0),
      count: 0,
      errors: 0,
      serverErrors: 0,
      throttled: 0,
      timeouts: 0
    });
  }
  const metric = distribution.get(bucket);
  metric.count += 1;
  metric.errors += ok === true ? 0 : 1;
  metric.serverErrors += Number(statusCode >= 500);
  metric.throttled += Number(statusCode === 429);
  metric.timeouts += Number(statusCode === 408 || statusCode === 504);
  metric.histogram[clusterCapacity.BOUNDS.findIndex(bound => value <= bound)] += 1;
}

function recordJob(durationMs, ok = true) {
  record("jobs", durationMs, ok, ok ? 200 : 500);
}

function recordWebhook(durationMs, ok = true, statusCode = 0) {
  record("webhooks", durationMs, ok, statusCode);
}

function middleware(req, res, next) {
  const group = classify(req);
  if (!group) return next();
  const started = performance.now();
  activeRequests[group]++;
  let completed = false;
  const complete = () => {
    if (completed) return;
    completed = true;
    activeRequests[group] = Math.max(0, activeRequests[group] - 1);
    res.off?.("close", complete);
  };
  res.once("close", complete);
  res.once("finish", () => {
    complete();
    const code = Number(res.statusCode) || 0;
    record(group, performance.now() - started, code < 500 && code !== 429, code);
  });
  next();
}

function percentile(sorted, value) {
  if (!sorted.length) return null;
  const index = Math.max(0, Math.min(sorted.length - 1, Math.ceil((value / 100) * sorted.length) - 1));
  return Math.round(sorted[index] * 10) / 10;
}

function summary(name, policy, minSamples) {
  const bucket = Math.floor(Date.now() / 10000) * 10000;
  const distribution = distributions[name];
  for (const at of distribution.keys()) if (at < bucket - WINDOW_MS + 10000) distribution.delete(at);
  const values = [...distribution.entries()];
  const histogram = clusterCapacity.BOUNDS.map((_, i) => values.reduce((sum, [, item]) => sum + item.histogram[i], 0));
  const samples = values.reduce((sum, [, item]) => sum + item.count, 0);
  const errors = values.reduce((sum, [, item]) => sum + item.errors, 0);
  const errorRatePct = samples ? Math.round((errors / samples) * 10000) / 100 : 0;
  const availabilityPct = samples ? 100 - errorRatePct : null;
  const recent = values.filter(([at]) => at >= bucket - 50000).reduce((sum, [, item]) => sum + item.count, 0);
  const latency = {
    p50Ms: clusterCapacity.percentile(histogram, 50),
    p95Ms: clusterCapacity.percentile(histogram, 95),
    p99Ms: clusterCapacity.percentile(histogram, 99)
  };
  const enough = samples >= minSamples;
  const overflow = histogram.at(-1) > 0;
  const breach =
    enough &&
    ((latency.p95Ms ?? (overflow ? Infinity : 0)) > policy.p95Ms ||
      errorRatePct > policy.errorRatePct ||
      availabilityPct < policy.targetPct);
  return {
    name,
    inFlight: activeRequests[name],
    serverErrors: values.reduce((sum, [, item]) => sum + item.serverErrors, 0),
    throttled: values.reduce((sum, [, item]) => sum + item.throttled, 0),
    timeouts: values.reduce((sum, [, item]) => sum + item.timeouts, 0),
    counterCoverage: true,
    samples,
    errors,
    errorRatePct,
    availabilityPct,
    ratePerSecond: Math.round((recent / 60) * 100) / 100,
    latency,
    policy,
    histogram,
    overflow,
    status: enough ? (breach ? "breach" : "healthy") : "insufficient"
  };
}

async function dependencyMetrics() {
  const now = new Date();
  const startedMongo = performance.now();
  let mongoLatencyMs = null;
  let mongoStatus = "down";
  if (mongoose.connection.readyState === 1) {
    try {
      await mongoose.connection.db.admin().command({ ping: 1 }, { maxTimeMS: 2000 });
      mongoLatencyMs = Math.round((performance.now() - startedMongo) * 10) / 10;
      mongoStatus = "up";
    } catch {}
  }
  let redis = { status: "disabled", latencyMs: null };
  try {
    const state = await require("./cache").snapshot();
    redis = {
      status: state.distributed?.status || (state.driver === "memory" ? "disabled" : "degraded"),
      latencyMs: state.distributed?.latencyMs ?? null
    };
  } catch {
    redis = { status: "degraded", latencyMs: null };
  }
  const queue = async (model, dateField) => {
    const unavailable = { status: "unavailable", backlog: null, running: null, oldestQueuedSeconds: null };
    if (mongoStatus !== "up") return unavailable;
    try {
      const queued = { status: { $in: ["queued", "retry"] } };
      const [backlog, running, oldest] = await Promise.all([
        model.countDocuments(queued).maxTimeMS(1500),
        model.countDocuments({ status: "running" }).maxTimeMS(1500),
        model
          .findOne(queued)
          .sort({ [dateField]: 1 })
          .select("runAt createdAt")
          .maxTimeMS(1500)
          .lean()
      ]);
      return {
        status: "available",
        backlog,
        running,
        oldestQueuedSeconds: oldest
          ? Math.max(0, Math.round((now - new Date(oldest[dateField] || oldest.createdAt)) / 1000))
          : 0
      };
    } catch {
      return unavailable;
    }
  };
  const [jobs, webhooks] = await Promise.all([queue(CoreJob, "runAt"), queue(WebhookDelivery, "createdAt")]);
  return {
    mongodb: { status: mongoStatus, latencyMs: mongoLatencyMs },
    redis,
    jobs,
    webhooks
  };
}

function capacityChecks(capacity, policy) {
  return [
    ["requestRps", capacity.requestRatePerSecond, policy.requestRps],
    ["jobBacklog", capacity.jobs.backlog, policy.jobBacklog],
    ["webhookBacklog", capacity.webhooks.backlog, policy.webhookBacklog],
    ["socketConnections", capacity.socketConnections, policy.socketConnections],
    ["eventLoopP95Ms", capacity.eventLoop.p95Ms, policy.eventLoopP95Ms],
    ["processRssMb", capacity.process.rssMb, policy.processRssMb],
    ["processCpuPct", capacity.process.cpuPct, policy.processCpuPct],
    ["mongoLatencyMs", capacity.mongodb.latencyMs, policy.mongoLatencyMs],
    ["redisLatencyMs", capacity.redis.latencyMs, policy.redisLatencyMs]
  ];
}

function capacityBreaches(capacity, policy) {
  return capacityChecks(capacity, policy)
    .filter(([, value, limit]) => Number.isFinite(value) && value > limit)
    .map(([key, value, limit]) => ({ key, value, limit }));
}

let metricCache = null,
  metricPending = null;
async function metrics({ force = false } = {}) {
  if (metricPending) return metricPending;
  if (!force && metricCache && Date.now() - Date.parse(metricCache.measuredAt) < SNAPSHOT_TTL_MS) return metricCache;
  metricPending = current()
    .then(value => {
      metricCache = value;
      return value;
    })
    .finally(() => {
      metricPending = null;
    });
  return metricPending;
}
async function current() {
  const policy = settings();
  const slo = Object.fromEntries(GROUPS.map(name => [name, summary(name, policy.slo[name], policy.minSamples)]));
  const deps = await dependencyMetrics();
  const io = require("./realtime").io;
  const memory = process.memoryUsage();
  const cpu = process.cpuUsage(lastCpu);
  const cpuAt = performance.now();
  const cpuPct = Math.round(((cpu.user + cpu.system) / Math.max(1, (cpuAt - lastCpuAt) * 1000)) * 1000) / 10;
  lastCpu = process.cpuUsage();
  lastCpuAt = cpuAt;
  const requestRatePerSecond =
    Math.round(
      (slo.auth.ratePerSecond +
        slo.adminApi.ratePerSecond +
        slo.publicPages.ratePerSecond +
        slo.bffWeb.ratePerSecond +
        slo.bffMobile.ratePerSecond +
        slo.bffAdmin.ratePerSecond +
        slo.api.ratePerSecond) *
        100
    ) / 100;
  const capacity = {
    requestRatePerSecond,
    socketConnections: io?.sockets?.sockets?.size || 0,
    eventLoop: lastLoop,
    process: {
      cpuPct,
      rssMb: Math.round((memory.rss / 1024 / 1024) * 10) / 10,
      heapUsedMb: Math.round((memory.heapUsed / 1024 / 1024) * 10) / 10,
      memoryUsedPct: Math.round(((os.totalmem() - os.freemem()) / os.totalmem()) * 1000) / 10
    },
    ...deps
  };
  latestLocal = {
    measuredAt: new Date().toISOString(),
    windowMinutes: WINDOW_MS / 60000,
    settings: policy,
    slo,
    capacity,
    errorBudget: sloBudget.localBucket(distributions, PROCESS_STARTED_AT)
  };
  const cluster = await clusterCapacity.snapshot(latestLocal);
  const breaches = capacityBreaches(cluster.capacity, policy.capacity);
  const sloBreaches = Object.values(cluster.slo).filter(item => item.status === "breach");
  const incomplete = [deps.jobs.status, deps.webhooks.status].includes("unavailable");
  return {
    ...cluster,
    status:
      sloBreaches.length || breaches.length || cluster.cluster.status !== "healthy"
        ? "warning"
        : incomplete
          ? "partial"
          : Object.values(cluster.slo).every(item => item.status === "insufficient")
            ? "insufficient"
            : "healthy",
    breaches
  };
}

async function history(hours = 24) {
  const safeHours = Math.max(1, Math.min(168, Math.trunc(Number(hours)) || 24));
  const entry = baselineCache.get(safeHours);
  if (entry && Date.now() - entry.startedAt < BACKGROUND_INTERVAL_MS) return entry.result;
  const next = { startedAt: Date.now(), result: readHistory(safeHours) };
  baselineCache.delete(safeHours);
  baselineCache.set(safeHours, next);
  if (baselineCache.size > 16) baselineCache.delete(baselineCache.keys().next().value);
  const result = await next.result;
  if (!result.available && baselineCache.get(safeHours) === next) baselineCache.delete(safeHours);
  return result;
}

async function readHistory(safeHours) {
  const now = Date.now();
  const from = new Date(now - safeHours * 3600000);
  const earliest = new Date(Math.min(+from, now - 6 * 3600000 - sloBudget.BUCKET_MS));
  let items = [];
  let available = false;
  if (mongoose.connection.readyState === 1) {
    try {
      items = await Sample.find({ measuredAt: { $gte: earliest, $lte: new Date(now) } })
        .sort({ measuredAt: -1 })
        .limit(2016)
        .select("measuredAt summary.status summary.capacity summary.clusterComplete summary.budget")
        .maxTimeMS(2000)
        .lean();
      items.reverse();
      available = true;
    } catch {}
  }
  const budgetBuckets = items.map(item => item.summary?.budget);
  items = items.filter(item => +item.measuredAt >= +from);
  const values = items.map(item => item.summary || {});
  const requestRates = values.map(item => item.capacity?.requestRatePerSecond).filter(Number.isFinite);
  const jobBacklogs = values.map(item => item.capacity?.jobs?.backlog).filter(Number.isFinite);
  const webhookBacklogs = values.map(item => item.capacity?.webhooks?.backlog).filter(Number.isFinite);
  const sockets = values.map(item => item.capacity?.socketConnections).filter(Number.isFinite);
  const avg = list => (list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 100) / 100 : null);
  const peak = list => (list.length ? Math.max(...list) : null);
  const readings = items.map(item => ({
    measuredAt: item.measuredAt,
    status: item.summary?.status || "unknown",
    clusterComplete: item.summary?.clusterComplete,
    requestRatePerSecond: item.summary?.capacity?.requestRatePerSecond ?? null,
    jobBacklog: item.summary?.capacity?.jobs?.backlog ?? null,
    webhookBacklog: item.summary?.capacity?.webhooks?.backlog ?? null,
    socketConnections: item.summary?.capacity?.socketConnections ?? null,
    eventLoopP95Ms: item.summary?.capacity?.eventLoop?.p95Ms ?? null
  }));
  return {
    available,
    hours: safeHours,
    samples: items.length,
    from,
    summary: {
      averageRequestRps: avg(requestRates),
      peakRequestRps: peak(requestRates),
      peakJobBacklog: peak(jobBacklogs),
      peakWebhookBacklog: peak(webhookBacklogs),
      peakSocketConnections: peak(sockets)
    },
    items: readings,
    trend: sloBudget.trend(readings, +from, now, safeHours),
    budgetBuckets,
    calculatedAt: now
  };
}

async function snapshot({ force = false, historyHours = 24 } = {}) {
  const [value, baseline] = await Promise.all([metrics({ force }), history(historyHours)]);
  const { budgetBuckets, calculatedAt, ...publicBaseline } = baseline;
  const { errorBudget, ...publicValue } = value;
  return {
    ...publicValue,
    baseline: publicBaseline,
    budget: sloBudget.summary(budgetBuckets, value.settings, calculatedAt)
  };
}

async function persist(value) {
  const measuredAt = new Date(value.measuredAt);
  const bucket = new Date(Math.floor(measuredAt.getTime() / BASELINE_INTERVAL_MS) * BASELINE_INTERVAL_MS);
  const summaryValue = {
    status: value.status,
    slo: value.slo,
    capacity: value.capacity,
    breaches: value.breaches,
    clusterComplete: value.cluster.status === "healthy",
    budget: value.errorBudget
  };
  await Sample.updateOne({ bucket }, { $setOnInsert: { bucket, measuredAt, summary: summaryValue } }, { upsert: true });
  baselineCache.clear();
}

function severe(breach) {
  return Number(breach.ratio) >= 2;
}

async function evaluate(value) {
  const active = [];
  if (value.cluster?.status === "degraded") active.push({ key: "cluster.degraded", ratio: 1, details: value.cluster });
  for (const [name, item] of Object.entries(value.slo)) {
    if (item.status !== "breach") continue;
    const allowedError = Math.max(0.01, Math.min(item.policy.errorRatePct, 100 - item.policy.targetPct));
    const latencyRatio = (item.latency.p95Ms ?? (item.overflow ? 120000 : 0)) / item.policy.p95Ms;
    const errorRatio = item.errorRatePct / allowedError;
    active.push({
      key: "slo." + name,
      ratio: Math.max(latencyRatio, errorRatio),
      details: item
    });
  }
  for (const item of value.breaches)
    active.push({
      key: "capacity." + item.key,
      ...item,
      ratio: Number(item.value) / Math.max(1, Number(item.limit)),
      details: item
    });

  const activeKeys = new Set(active.map(item => item.key));
  for (const item of active) {
    const state = breachState.get(item.key) || { streak: 0, lastAlertAt: 0, incidentId: null };
    state.streak += 1;
    const waitMs = value.settings.alertCooldownMinutes * 60000;
    if (state.streak >= value.settings.alertConsecutive && Date.now() - state.lastAlertAt >= waitMs) {
      const incident = await require("./incidents").capture({
        message: item.key + ".breach",
        path: item.key,
        level: "warn",
        alert: severe(item),
        details: item.details
      });
      state.lastAlertAt = Date.now();
      state.incidentId = String(incident._id);
      require("./eventBus")
        .emit("slo.threshold.breached", { key: item.key, details: item.details }, { source: "slo-capacity" })
        .catch(() => {});
    }
    breachState.set(item.key, state);
  }

  for (const [key, state] of breachState) {
    if (activeKeys.has(key)) continue;
    const group = key.startsWith("slo.") ? value.slo[key.slice(4)] : null;
    const unknownCapacity =
      key.startsWith("capacity.") &&
      capacityChecks(value.capacity, value.settings.capacity).some(
        ([name, reading]) => key === "capacity." + name && !Number.isFinite(reading)
      );
    if (group?.status === "insufficient" || unknownCapacity || value.cluster?.status === "degraded") {
      state.streak = 0;
      continue;
    }
    if (state.incidentId) {
      await require("./incidents")
        .setStatus(state.incidentId, "resolved")
        .catch(() => {});
      require("./eventBus")
        .emit("slo.threshold.recovered", { key }, { source: "slo-capacity" })
        .catch(() => {});
    }
    breachState.delete(key);
  }
}

function publish(value) {
  for (const socket of watchers)
    if (
      socket.connected &&
      require("./adminPermissions").can(socket.data.user || { role: socket.data.role }, "system.read")
    )
      socket.emit("system:capacity", value);
}

async function refresh() {
  const value = await snapshot({ force: true });
  publish(value);
  return value;
}

function startViewerTimer() {
  if (viewerTimer || !watchers.size) return;
  viewerTimer = setInterval(() => refresh().catch(() => {}), VIEW_INTERVAL_MS);
  viewerTimer.unref?.();
}

async function subscribe(socket) {
  if (
    !require("./adminPermissions").can(socket.data.user || { role: socket.data.role }, "system.read") ||
    !socket.data.userId
  )
    throw new AppError(403, "errors.forbidden");
  watchers.add(socket);
  startViewerTimer();
  return snapshot();
}

function unsubscribe(socket) {
  watchers.delete(socket);
  if (!watchers.size && viewerTimer) {
    clearInterval(viewerTimer);
    viewerTimer = null;
  }
}

function updateLoop() {
  const ns = 1e6;
  lastLoop = {
    p50Ms: Math.round((loop.percentile(50) / ns) * 10) / 10,
    p95Ms: Math.round((loop.percentile(95) / ns) * 10) / 10,
    p99Ms: Math.round((loop.percentile(99) / ns) * 10) / 10,
    maxMs: Math.round((loop.max / ns) * 10) / 10
  };
  loop.reset();
}

async function background() {
  if (backgroundPending) return;
  backgroundPending = true;
  try {
    const value = await metrics({ force: true });
    if (value.cluster.localOnly) return;
    tick += 1;
    if (tick % 5 === 0) await clusterCapacity.persist(latestLocal);
    const owner = await clusterCapacity.coordinator();
    if (!owner) return;
    breachState.clear();
    for (const [key, state] of Object.entries(owner.breaches || {})) breachState.set(key, state);
    await evaluate(value);
    const fenced = await clusterCapacity.saveBreaches(breachState);
    if (fenced.matchedCount !== 1) return;
    const budgetBucket = value.errorBudget?.endsAt;
    if (
      budgetBucket &&
      budgetBucket !== lastBaselineBucket &&
      Date.parse(value.measuredAt) - budgetBucket >= sloBudget.PUBLISH_DELAY_MS - BACKGROUND_INTERVAL_MS
    ) {
      await persist(value);
      lastBaselineBucket = budgetBucket;
    }
  } finally {
    backgroundPending = false;
  }
}

async function init() {
  await Sample.init();
  await clusterCapacity.init();
  loop.enable();
  updateLoop();
  if (!loopTimer) {
    loopTimer = setInterval(updateLoop, 10_000);
    loopTimer.unref?.();
  }
  if (!backgroundTimer) {
    backgroundTimer = setInterval(
      () => background().catch(error => require("./logger").warn("slo.capacity_failed", { error })),
      BACKGROUND_INTERVAL_MS
    );
    backgroundTimer.unref?.();
    background().catch(error => require("./logger").warn("slo.capacity_failed", { error }));
  }
}

function stop() {
  if (backgroundTimer) clearInterval(backgroundTimer);
  if (viewerTimer) clearInterval(viewerTimer);
  if (loopTimer) clearInterval(loopTimer);
  backgroundTimer = null;
  viewerTimer = null;
  loopTimer = null;
  watchers.clear();
  loop.disable();
}

module.exports = {
  DEFAULT_SETTINGS,
  GROUPS,
  settings,
  updateSettings,
  classify,
  middleware,
  record,
  recordJob,
  recordWebhook,
  snapshot,
  metrics,
  refresh,
  history,
  subscribe,
  unsubscribe,
  init,
  stop,
  __test: { normalizeSettings, percentile, summary, capacityBreaches, evaluate }
};
