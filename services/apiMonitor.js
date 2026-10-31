/**
 * Request telemetry and route catalogue. Stream is intentionally stateless:
 * with recording disabled it never keeps a per-request array or writes Mongo.
 */
const { match } = require("path-to-regexp");
const Config = require("../models/Config");
const Event = require("../models/ApiMonitorEvent");
const AppError = require("./appError");
const { emitLocalPermission } = require("./realtime");

const KEY = "api_monitor_policy";
const mounted = [];
let catalog = [];
let coreCatalog = [];
let addonRefreshedAt = 0;
let addonLoading = null;
let addonSignature = "";
let policy = { record: false, disabled: [] };
let refreshedAt = 0;
let loading = null;
let active = 0;
let total = 0;
let failed = 0;

function addMount(path, handlers) {
  if (typeof path === "string" && path.startsWith("/api/"))
    for (const router of handlers) if (router?.stack) mounted.push({ path, router });
}
function endpoint(method, path, source = "core") {
  const route = (path.replace(/\/+/g, "/").replace(/\/$/, "") || "/").slice(0, 220);
  if (!route.startsWith("/api/")) return null;
  try {
    return { id: method + " " + route, method, route, source, test: match(route, { decode: false }) };
  } catch {
    return null; // unsupported complex legacy Express route: do not block by guesswork
  }
}
function walk(router, prefix, output) {
  for (const layer of router?.stack || []) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const path of paths) {
        if (typeof path !== "string") continue;
        for (const method of Object.keys(layer.route.methods || {})) {
          const item = endpoint(method.toUpperCase(), prefix + (path === "/" ? "" : path));
          if (item) output.set(item.id, item);
        }
      }
    }
    // Express 5 doesn't retain the textual prefix of nested .use() layers.
    // Only flat, provable paths are manageable. Never invent a routable path.
  }
}
function finalize() {
  const all = new Map();
  for (const entry of mounted) walk(entry.router, entry.path, all);
  // Generic installed Addon API transport; routes dynamically registered inside
  // the addon runner are not enumerated as imaginary per-action endpoints.
  const addon = endpoint("POST", "/api/addons/:id/run", "addon-group");
  if (addon) all.set(addon.id, addon);
  coreCatalog = [...all.values()];
  catalog = [...coreCatalog].sort((a, b) => b.route.length - a.route.length);
}
// Compare the installed Addon registry, not request traffic. Both package
// revisions and enabled/disabled status are reflected without an app restart.
function syncAddonCatalog(docs) {
  const installed = (docs || [])
    .filter(a => a.enabled === true && /^[a-z0-9][a-z0-9-]{1,65}$/i.test(a._id))
    .map(a => ({
      id: a._id,
      digest: String(a.digest || "").slice(0, 64),
      version: String(a.manifest?.version || "").slice(0, 50)
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const signature = JSON.stringify(installed);
  if (signature === addonSignature) return false;
  addonSignature = signature;
  const routes = installed
    .map(a => {
      const item = endpoint("POST", "/api/addons/" + a.id + "/run", "addon");
      if (item) item.version = a.version;
      return item;
    })
    .filter(Boolean);
  catalog = [...routes, ...coreCatalog].sort((a, b) => b.route.length - a.route.length);
  // The dashboard fetches a fresh snapshot; never broadcast Addon package
  // metadata, credentials, or the whole route catalogue over Socket.IO.
  broadcast("catalog", { reason: "addons", changedAt: new Date().toISOString() });
  return true;
}
async function refreshAddons() {
  if (Date.now() - addonRefreshedAt < 30000) return;
  if (addonLoading) return addonLoading;
  if (require("mongoose").connection.readyState !== 1) return;
  addonLoading = (async () => {
    try {
      const entries = await require("../models/Addon").find({}).select("_id enabled digest manifest.version").lean();
      syncAddonCatalog(entries);
    } catch {
      // A DB connectivity fault must not hide existing APIs or block the app.
    } finally {
      addonRefreshedAt = Date.now();
      addonLoading = null;
    }
  })();
  return addonLoading;
}
function protectedRoute(route) {
  return (
    /^\/api\/admin\/core\/api-monitor(?:\/|$)/i.test(route) ||
    /^\/api\/system\/(?:health|ready|csrf-token)(?:\/|$)/i.test(route) ||
    /^\/api\/auth(?:\/|$)/i.test(route) ||
    /^\/api\/setup(?:\/|$)/i.test(route) ||
    /^\/api\/admin\/core\/(?:load-balancer|api-management|permissions)(?:\/|$)/i.test(route)
  );
}
function routeFor(method, path) {
  return catalog.find(x => (x.method === method || (method === "HEAD" && x.method === "GET")) && x.test(path));
}
function safePreview(value, depth = 0) {
  if (depth > 3) return "[depth limit]";
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  // An innocently named field (e.g. "value", "result") may contain PII.
  // Reveal structure and length, never arbitrary response string values.
  if (typeof value === "string") return "[string:" + Math.min(value.length, 1000000) + "]";
  if (Array.isArray(value))
    return { type: "array", count: value.length, sample: value.slice(0, 3).map(x => safePreview(x, depth + 1)) };
  if (typeof value !== "object") return null;
  return Object.fromEntries(
    Object.keys(value)
      .slice(0, 16)
      .map(key => {
        const sensitive =
          /(?:pass|secret|token|cookie|authorization|api.?key|credential|otp|totp|session|private|email|phone|account|iban|address|identity|accesskey|dataurl|base64|html|content|notes?|delivery|bank|card|pin|hash|text|body)/i.test(
            key
          );
        return [key, sensitive ? "[redacted]" : safePreview(value[key], depth + 1)];
      })
  );
}
function getOrigin(req) {
  for (const raw of [req.get("origin"), req.get("referer")]) {
    if (!raw) continue;
    try {
      const result = new URL(raw);
      if (["http:", "https:"].includes(result.protocol)) return result.origin.slice(0, 160);
    } catch {
      /* invalid origin */
    }
  }
  return "";
}
function broadcast(kind, event) {
  emitLocalPermission("api.read", "api-monitor:" + kind, event);
}
async function refresh(force = false) {
  if (!force && Date.now() - refreshedAt < 3000) return policy;
  if (loading) return loading;
  loading = (async () => {
    try {
      const row = await Config.findOne({ key: KEY }).select("value").lean();
      const raw = row?.value || {};
      policy = {
        record: raw.record === true,
        disabled: Array.isArray(raw.disabled) ? raw.disabled.filter(x => typeof x === "string").slice(0, 2500) : []
      };
      refreshedAt = Date.now();
    } catch {
      // Monitor failures must not take down authentication, readiness or the site.
      refreshedAt = Date.now();
    } finally {
      loading = null;
    }
    return policy;
  })();
  return loading;
}
async function settings() {
  await Promise.all([refresh(true), refreshAddons()]);
  return { ...policy };
}
async function updateSettings(patch, actor) {
  await refresh(true);
  if (!patch || typeof patch !== "object" || Array.isArray(patch) || typeof patch.record !== "boolean")
    throw new AppError(400, "errors.validation");
  const row = await Config.findOneAndUpdate(
    { key: KEY },
    {
      $set: {
        "value.record": patch.record,
        type: "object",
        public: false,
        description: "API monitor recording and endpoint controls"
      }
    },
    { new: true, upsert: true, runValidators: true }
  );
  policy = { record: row.value?.record === true, disabled: row.value?.disabled || [] };
  refreshedAt = Date.now();
  broadcast("config", { record: policy.record, actor: String(actor?._id || "") });
  return { ...policy };
}
async function toggle(id, enabled, actor) {
  await Promise.all([refresh(true), refreshAddons()]);
  if (typeof enabled !== "boolean") throw new AppError(400, "errors.validation");
  const item = catalog.find(x => x.id === id);
  if (!item) throw new AppError(404, "errors.not_found");
  if (protectedRoute(item.route)) throw new AppError(403, "errors.forbidden");
  // Atomic array update to avoid concurrent toggles overwriting each other.
  const update = enabled ? { $pull: { "value.disabled": id } } : { $addToSet: { "value.disabled": id } };
  await Config.updateOne(
    { key: KEY },
    { $setOnInsert: { type: "object", public: false, value: { record: false, disabled: [] } } },
    { upsert: true }
  );
  await Config.updateOne({ key: KEY }, update);
  await refresh(true);
  broadcast("config", { disabled: policy.disabled, actor: String(actor?._id || "") });
  return { id, enabled: !policy.disabled.includes(id) };
}
function routes() {
  return catalog.map(x => ({
    id: x.id,
    method: x.method,
    path: x.route,
    source: x.source,
    ...(x.version ? { version: x.version } : {}),
    protected: protectedRoute(x.route),
    enabled: protectedRoute(x.route) || !policy.disabled.includes(x.id)
  }));
}
function middleware(req, res, next) {
  if (!req.path.startsWith("/api/") || req.path.startsWith("/api/admin/core/api-monitor")) return next();
  let preview;
  const sendJson = res.json;
  res.json = function (data) {
    // Capture only redacted JSON structure; never request bodies or Set-Cookie.
    if (data && typeof data === "object") {
      const sensitive =
        /^\/api\/(?:auth|addons|admin\/(?:credentials|code-editor|database|wallets|core\/(?:credentials|database))|wallet|shop\/checkout)(?:\/|$)/i.test(
          req.path
        );
      preview = {
        status: data.status,
        code: data.code,
        message: typeof data.message === "string" ? data.message.slice(0, 160) : "",
        data: sensitive
          ? {
              type: "redacted",
              keys: data.data && typeof data.data === "object" ? Object.keys(data.data).slice(0, 15) : []
            }
          : safePreview(data.data)
      };
    }
    return sendJson.call(this, data);
  };
  const begin = process.hrtime.bigint();
  active++;
  total++;
  const route = routeFor(req.method, req.path);
  const base = {
    requestId: req.id,
    method: req.method,
    route: route?.route || require("./traceObservability").safePath(req),
    at: new Date().toISOString(),
    node: String(process.env.CLUSTER_NODE_LABEL || process.env.HOSTNAME || "app").slice(0, 80)
  };
  broadcast("start", { ...base, active });
  let finished = false;
  const complete = () => {
    if (finished) return;
    finished = true;
    active = Math.max(0, active - 1);
    const code = res.writableFinished ? res.statusCode : 499;
    const entry = {
      ...base,
      url: (
        (String(req.hostname || "").match(/^[a-z0-9.-]{1,180}$/i) ? req.protocol + "://" + req.hostname : "") +
        (route?.route || "/api/:unmatched")
      ).slice(0, 300),
      route: route?.route || require("./traceObservability").safePath(req),
      durationMs: Math.round(Number(process.hrtime.bigint() - begin) / 1e5) / 10,
      statusCode: code,
      success: code < 400,
      message:
        code === 499
          ? "client_disconnected"
          : preview?.message || (code >= 400 ? res.statusMessage || "HTTP error" : ""),
      ip: String(req.ip || "").slice(0, 80),
      actor: req.user
        ? { id: String(req.user._id || ""), name: String(req.user.name || req.user.username || "").slice(0, 100) }
        : null,
      source: { origin: getOrigin(req), agent: String(req.get("user-agent") || "").slice(0, 120) },
      response: preview || { type: res.get("content-type") || "non-json" }
    };
    if (!entry.success) failed++;
    broadcast("finish", { ...entry, active });
    // History OFF: no per-request records are allocated in DB or local replay memory.
    if (policy.record) Event.create(entry).catch(() => {});
  };
  res.once("finish", complete);
  res.once("close", complete);
  next();
}
function gate(req, res, next) {
  Promise.all([refresh(), refreshAddons()]).then(() => {
    const item = routeFor(req.method, req.path);
    if (item && !protectedRoute(item.route) && policy.disabled.includes(item.id))
      return res.apiError(503, "api_monitor.disabled");
    next();
  }, next);
}
async function history(query = {}) {
  await refresh(true);
  if (!policy.record) return { items: [], nextCursor: null, recording: false };
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new AppError(400, "errors.validation");
  const filter = {};
  if (query.before) {
    require("./validation").objectId(query.before);
    filter._id = { $lt: query.before };
  }
  if (query.method) {
    if (!/^(GET|POST|PUT|PATCH|DELETE)$/.test(query.method)) throw new AppError(400, "errors.validation");
    filter.method = query.method;
  }
  const rows = await Event.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  return {
    items: rows.slice(0, limit),
    nextCursor: rows.length > limit ? String(rows[limit - 1]._id) : null,
    recording: true
  };
}
module.exports = {
  addMount,
  finalize,
  middleware,
  gate,
  routes,
  settings,
  updateSettings,
  toggle,
  history,
  stats: () => ({ active, total, failed }),
  safePreview,
  routeFor,
  protectedRoute,
  refresh,
  syncAddonCatalog
};
