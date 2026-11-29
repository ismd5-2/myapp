const mongoose = require("mongoose");
const CoreEvent = require("../models/CoreEvent");
const AppError = require("./appError");
const requestScope = require("./requestScope");

const listeners = new Map();
const queued = new Map();

function validName(name) {
  return /^[a-z][a-z0-9_.:-]{2,140}$/i.test(String(name || ""));
}

function on(name, handler) {
  if (!validName(name) || typeof handler !== "function") throw new Error("Invalid event listener");
  const set = listeners.get(name) || new Set();
  set.add(handler);
  listeners.set(name, set);
  return () => set.delete(handler);
}

function onJob(name, jobName, options = {}) {
  if (!validName(name)) throw new Error("Invalid event name");
  const set = queued.get(name) || new Set();
  const registration = {
    jobName,
    ruleId: options.ruleId || jobName,
    version: options.version || 1,
    target: options.target || "",
    instance: options.instance || "",
    sourceSha: options.sourceSha || "",
    rule: options.rule || null
  };
  set.add(registration);
  queued.set(name, set);
  return () => set.delete(registration);
}

function cleanText(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function resourceOf(name, source, payload, options) {
  const explicit = options.resource;
  if (explicit && typeof explicit === "object" && !Array.isArray(explicit)) {
    return { type: cleanText(explicit.type, 80), id: cleanText(explicit.id, 240) };
  }
  const value = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
  if (value.userId) return { type: "user", id: cleanText(String(value.userId), 240) };
  if (source === "incidents" && value.id) return { type: "incident", id: cleanText(String(value.id), 240) };
  if (source === "migrations" && value.id) return { type: "migration", id: cleanText(String(value.id), 240) };
  if (source === "features" && value.key) return { type: "feature", id: cleanText(String(value.key), 240) };
  if (source === "permission" && value.key) return { type: "permission-role", id: cleanText(String(value.key), 240) };
  if (source === "repair" && value.tool) return { type: "repair", id: cleanText(String(value.tool), 240) };
  if (source === "retention" && value.key) return { type: "retention", id: cleanText(String(value.key), 240) };
  const parts = String(name || "").split(".");
  return { type: cleanText(parts[0], 80), id: cleanText(String(value.id || value.key || ""), 240) };
}

function context(name, payload, options) {
  const req = requestScope.request();
  const requestId = cleanText(options.requestId || req?.id || req?.requestId, 160);
  const correlationId = cleanText(options.correlationId || requestId, 160);
  const actorValue = options.actor || req?.user?._id || req?.user?.id || null;
  const actor = actorValue && mongoose.Types.ObjectId.isValid(actorValue) ? actorValue : null;
  const source = cleanText(String(options.source || "core"), 100) || "core";
  return { requestId, correlationId, actor, source, resource: resourceOf(name, source, payload, options) };
}

async function emit(name, payload = {}, options = {}) {
  if (!validName(name)) throw new Error("Invalid event name");
  const safePayload = require("./logger").clean(payload);
  const meta = context(name, safePayload, options);
  const entry = await CoreEvent.create({
    name,
    jobDeliveries: require("./eventDeliveries").snapshots([...(queued.get(name) || [])]),
    webhookPending: options.webhooks !== false,
    payload: safePayload,
    ...meta
  });

  if (options.webhooks !== false) {
    try {
      await require("./webhooks").dispatch(entry);
    } catch (error) {
      require("./logger").error("webhook.dispatch_failed", { error, event: name });
    }
  }

  const eventContext = {
    id: String(entry._id),
    name,
    requestId: meta.requestId,
    correlationId: meta.correlationId,
    resource: meta.resource
  };
  for (const handler of listeners.get(name) || []) {
    Promise.resolve()
      .then(() => handler(payload, eventContext))
      .catch(error => require("./logger").error("event.listener_failed", { error, event: name }));
  }

  require("./eventDeliveries").start();

  return { ...eventContext, createdAt: entry.createdAt };
}

function exact(value, max) {
  const clean = cleanText(String(value || ""), max);
  if (/[\u0000-\u001f\u007f]/.test(clean)) throw new AppError(400, "errors.validation");
  return clean;
}

function date(value) {
  if (!value) return null;
  const result = new Date(String(value));
  if (!Number.isFinite(result.getTime())) throw new AppError(400, "errors.validation");
  return result;
}

const REGEX_META = new Set(["\\", "^", "$", ".", "*", "+", "?", "(", ")", "[", "]", "{", "}", "|"]);
function escaped(value) {
  return [...String(value)].map(char => (REGEX_META.has(char) ? "\\" + char : char)).join("");
}

async function list(options = {}) {
  const safePage = Math.max(1, Number(options.page) || 1);
  const safeLimit = Math.max(1, Math.min(100, Number(options.limit) || 10));
  const filter = {};
  for (const [key, field, max] of [
    ["name", "name", 140],
    ["source", "source", 100],
    ["requestId", "requestId", 160],
    ["correlationId", "correlationId", 160],
    ["resourceType", "resource.type", 80],
    ["resourceId", "resource.id", 240]
  ]) {
    const value = exact(options[key], max);
    if (value) filter[field] = value;
  }
  if (options.actor) {
    const actor = exact(options.actor, 64);
    if (!mongoose.Types.ObjectId.isValid(actor)) throw new AppError(400, "errors.validation");
    filter.actor = actor;
  }
  const from = date(options.from);
  const to = date(options.to);
  if (from || to) filter.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  if (from && to && from > to) throw new AppError(400, "errors.validation");

  const q = exact(options.q, 120);
  if (q) {
    const regex = new RegExp(escaped(q), "i");
    filter.$or = [
      { name: regex },
      { source: regex },
      { requestId: regex },
      { correlationId: regex },
      { "resource.type": regex },
      { "resource.id": regex }
    ];
  }

  const retention = require("./retention");
  const cutoff = retention.cutoff("coreEvents");
  const [items, total, recordsTotal, oldest, newest, expiring] = await Promise.all([
    CoreEvent.find(filter)
      .select("-jobDeliveries.token")
      .sort({ _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .populate("actor", "name email username")
      .lean(),
    CoreEvent.countDocuments(filter),
    options.includeTotal && Object.keys(filter).length ? CoreEvent.countDocuments({}) : null,
    CoreEvent.findOne({}).sort({ _id: 1 }).select("createdAt").lean(),
    CoreEvent.findOne({}).sort({ _id: -1 }).select("createdAt").lean(),
    CoreEvent.countDocuments({ createdAt: { $lt: cutoff } })
  ]);
  return {
    items,
    total,
    ...(options.includeTotal ? { recordsTotal: recordsTotal ?? total } : {}),
    page: safePage,
    limit: safeLimit,
    retention: {
      days: retention.days("coreEvents"),
      cutoff,
      expiring,
      oldestAt: oldest?.createdAt || null,
      newestAt: newest?.createdAt || null
    }
  };
}

module.exports = { on, onJob, emit, list, resourceOf };
