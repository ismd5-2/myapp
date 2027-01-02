/**
 * Request telemetry and route catalogue. Stream is intentionally stateless:
 * with recording disabled it never keeps a per-request array or writes Mongo.
 */
const tablePresentation = require("./tablePresentation");
const { match } = require("path-to-regexp");
const Config = require("../models/Config");
const Event = require("../models/ApiMonitorEvent");
const AppError = require("./appError");
const validation = require("./validation");
const { emitLocalPermission, apiMonitorWatching } = require("./realtime");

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
    /^\/api\/admin\/core\/(?:load-balancer|api-management|zalo|telegram|mcp|fcm|permissions)(?:\/|$)/i.test(route)
  );
}
function routeFor(method, path) {
  return catalog.find(x => (x.method === method || (method === "HEAD" && x.method === "GET")) && x.test(path));
}
// Authorized API detail views retain the JSON values actually sent by Express.
// Bound diagnostic memory/record size without masking individual fields.
function responseSnapshot(value, serialized = false) {
  try {
    const json = serialized ? String(value) : JSON.stringify(value);
    if (json === undefined) return null;
    const bytes = Buffer.byteLength(json);
    if (bytes > 262144)
      return {
        type: "truncated-json",
        truncated: true,
        totalBytes: bytes,
        preview: new TextDecoder().decode(Buffer.from(json.slice(0, 262144)).subarray(0, 262144), { stream: true })
      };
    return JSON.parse(json);
  } catch {
    return { type: "unavailable" };
  }
}
const CATEGORIES = [
  ["auth", /^\/api\/auth(?:\/|$)/i],
  ["addons", /^\/api\/(?:(?:admin\/|core\/v1\/)?addons)(?:\/|$)/i],
  ["commerce", /^\/api\/(?:shop|admin\/commerce)(?:\/|$)/i],
  ["wallet", /^\/api\/(?:wallet|admin\/(?:wallets|deposits))(?:\/|$)/i],
  ["affiliate", /^\/api\/(?:admin\/)?affiliate(?:\/|$)/i],
  ["notifications", /^\/api\/(?:core\/v1\/)?notifications(?:\/|$)/i],
  ["bff", /^\/api\/bff(?:\/|$)/i],
  [
    "integrations",
    /^\/api\/(?:integrations|admin\/core\/(?:webhooks|api-management|zalo|telegram|mcp|fcm|credentials))(?:\/|$)/i
  ],
  ["admin", /^\/api\/admin(?:\/|$)/i],
  ["system", /^\/api\/(?:system|setup)(?:\/|$)/i],
  ["core", /^\/api\/core(?:\/|$)/i]
];
const categoryFor = route => CATEGORIES.find(([, test]) => test.test(route))?.[0] || "other";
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
    { returnDocument: "after", upsert: true, runValidators: true }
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
    category: categoryFor(x.route),
    ...(x.version ? { version: x.version } : {}),
    protected: protectedRoute(x.route),
    enabled: protectedRoute(x.route) || !policy.disabled.includes(x.id)
  }));
}
function middleware(req, res, next) {
  if (!req.path.startsWith("/api/") || req.path.startsWith("/api/admin/core/api-monitor")) return next();
  let preview;
  const requestPath = String(req.originalUrl || req.url || req.path)
    .split("?")[0]
    .slice(0, 2048);
  const requestHost = String(req.get("host") || "");
  const origin =
    requestHost.length <= 255 && /^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d{1,5})?$/i.test(requestHost)
      ? req.protocol + "://" + requestHost
      : "";
  const send = res.send;
  res.send = function (body) {
    // Express has already serialized the response here: capture what was sent
    // without serializing a potentially large object a second time.
    if (
      !res.locals?.mcpPrivate &&
      !res.locals?.realtimePrivate &&
      (policy.record || apiMonitorWatching()) &&
      /(?:application\/json|\+json)\b/i.test(String(res.get("content-type") || "")) &&
      (typeof body === "string" || Buffer.isBuffer(body))
    )
      preview = responseSnapshot(body, true);
    return send.call(this, body);
  };
  const begin = process.hrtime.bigint();
  active++;
  total++;
  const watching = apiMonitorWatching();
  const path = req.path;
  const start = new Date();
  const describe = () => ({
    requestId: req.id,
    ...(/^(?!0{32}$)[a-f0-9]{32}$/.test(req.traceId || "") ? { traceId: req.traceId } : {}),
    method: req.method,
    route: (routeFor(req.method, path)?.route || require("./traceObservability").safePath(req)).slice(0, 220),
    at: start.toISOString(),
    node: String(process.env.CLUSTER_NODE_LABEL || process.env.HOSTNAME || "app").slice(0, 80)
  });
  let base = watching || policy.record ? describe() : null;
  if (watching) broadcast("start", { ...base, active });
  let finished = false;
  const complete = () => {
    if (finished) return;
    finished = true;
    active = Math.max(0, active - 1);
    const code = res.writableFinished ? res.statusCode : 499;
    if (code >= 400) failed++;
    // Recording and live delivery are independent. A remote observer can
    // subscribe or leave while this request is running.
    const live = apiMonitorWatching();
    if (!live && !policy.record) return;
    base ??= describe();
    const entry = {
      ...base,
      url: (origin + requestPath).slice(0, 2048),
      route: base.route,
      durationMs: Math.round(Number(process.hrtime.bigint() - begin) / 1e5) / 10,
      statusCode: code,
      success: code < 400,
      message:
        code === 499
          ? "client_disconnected"
          : String(preview?.message || (code >= 400 ? res.statusMessage || "HTTP error" : "")).slice(0, 240),
      ip: String(req.ip || "").slice(0, 80),
      actor: req.user
        ? { id: String(req.user._id || ""), name: String(req.user.name || req.user.username || "").slice(0, 100) }
        : null,
      source: { origin: getOrigin(req), agent: String(req.get("user-agent") || "").slice(0, 120) },
      category: categoryFor(base.route),
      response: preview !== undefined ? preview : { type: res.get("content-type") || "non-json" }
    };
    if (live) broadcast("finish", { ...entry, active });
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
  const limit = query.limit === undefined ? 10 : Number(query.limit);
  if (
    (query.limit !== undefined && !/^[1-9]\d*$/.test(String(query.limit))) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    throw new AppError(400, "errors.validation");
  const filter = {};
  if (query.traceId !== undefined && query.traceId !== "") filter.traceId = validation.traceId(query.traceId);
  if (query.before !== undefined && query.cursor !== undefined && query.before !== query.cursor)
    throw new AppError(400, "errors.validation");
  const cursor = query.cursor ?? query.before;
  if (cursor !== undefined) {
    require("./validation").objectId(cursor);
    filter._id = { $lt: cursor };
  }
  if (query.method) {
    if (!/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(query.method)) throw new AppError(400, "errors.validation");
    filter.method = query.method;
  }
  if (query.result !== undefined && query.result !== "") {
    if (!["success", "error"].includes(query.result)) throw new AppError(400, "errors.validation");
    filter.success = query.result === "success";
  }
  const conditions = [];
  if (query.category) {
    if (typeof query.category !== "string" || ![...CATEGORIES.map(([id]) => id), "other"].includes(query.category))
      throw new AppError(400, "errors.validation");
    // New records use a category index; older records can still be classified
    // by route, so changing the UI does not hide historical events.
    const position = CATEGORIES.findIndex(([id]) => id === query.category);
    const legacy = [{ category: { $exists: false } }];
    if (position >= 0) legacy.push({ route: CATEGORIES[position][1] });
    const excluded = position >= 0 ? CATEGORIES.slice(0, position) : CATEGORIES;
    if (excluded.length) legacy.push({ $nor: excluded.map(([, route]) => ({ route })) });
    conditions.push({ $or: [{ category: query.category }, { $and: legacy }] });
  }
  if (query.q !== undefined && query.q !== "") {
    if (typeof query.q !== "string" || query.q.length > 100) throw new AppError(400, "errors.validation");
    const regex = { $regex: require("./validation").escapeRegex(query.q.trim()), $options: "i" };
    conditions.push({ $or: ["route", "requestId", "actor.name", "ip"].map(field => ({ [field]: regex })) });
  }
  for (const [name, op] of [
    ["from", "$gte"],
    ["to", "$lte"]
  ]) {
    if (query[name] === undefined || query[name] === "") continue;
    const date = new Date(query[name]);
    if (typeof query[name] !== "string" || !Number.isFinite(date.getTime()))
      throw new AppError(400, "errors.validation");
    filter.at = { ...filter.at, [op]: date };
  }
  if (filter.at?.$gte && filter.at?.$lte && filter.at.$gte > filter.at.$lte)
    throw new AppError(400, "errors.validation");
  if (conditions.length) filter.$and = conditions;
  const result = await tablePresentation.mongoPage(Event, filter, query, {
    limit,
    // The mobile history list never needs a response body or actor metadata.
    select: query.view === "summary" ? "at method route statusCode success durationMs traceId category" : undefined,
    maxTimeMS: 2500,
    serialize: row => ({ ...row, category: row.category || categoryFor(row.route || "") })
  });
  return {
    ...result,
    recording: policy.record,
    limit,
    hasMore: Boolean(result.nextCursor)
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
  responseSnapshot,
  categoryFor,
  routeFor,
  protectedRoute,
  refresh,
  syncAddonCatalog
};
