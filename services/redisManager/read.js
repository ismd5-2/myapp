"use strict";
const { EJSON } = require("bson");
const inspector = require("../redisInspector");
const { need, can, invalid, hash, prefix, name, classify } = require("./policy");
const { snapshot } = require("./storage");
const audit = require("../audit");
const history = require("../adminOperationHistory");
const { isSensitiveKey } = require("../config");
const { performance } = require("node:perf_hooks");

function metadata(req, target, item) {
  const { key, type, ttlMs, memoryBytes } = item;
  let kind = "protected",
    label = null;
  try {
    const details = classify(name(key));
    kind = details.kind;
    if (kind === "cache") {
      if (target.id !== "main" || !can(req, details.grant)) kind = "protected";
      else label = details.namespace + " / " + details.id;
    }
    if (kind === "limit" && (target.id !== "main" || !can(req, "redis.sensitive") || !can(req, "security.read")))
      kind = "protected";
  } catch {
    kind = "protected";
  }
  const masked = kind === "protected";
  return {
    ref: hash(String(req.user._id) + target.fingerprint + key),
    type,
    ttlMs,
    memoryBytes,
    kind,
    key: masked ? null : key,
    label: masked ? "••• " + hash(key).slice(0, 10) : label || key
  };
}
async function browse(req, target, run, input) {
  const page = await inspector.scan(input, String(req.user._id) + ":" + target.fingerprint, run, 40);
  return { ...page, items: page.items.filter(x => x.type !== "none").map(item => metadata(req, target, item)) };
}
function sanitizeConfig(obj) {
  const out = Object.create(null);
  for (const [k, v] of Object.entries(obj || {})) {
    if (
      !isSensitiveKey(k) &&
      /^(site_name|app_name|site_title|timezone|site_timezone|default_language|registration_enabled|allow_registration|maintenance_mode|single_login_session|analytics_enabled|setup_completed)$/.test(
        k
      ) &&
      ["string", "number", "boolean"].includes(typeof v)
    )
      out[k] = v;
  }
  return out;
}
function pick(obj, fields) {
  if (!obj) return null;
  return Object.fromEntries(fields.filter(f => Object.hasOwn(obj, f)).map(f => [f, obj[f]]));
}
async function cacheSources({ namespace, id }, raw) {
  const cached = EJSON.parse(raw)?.value;
  const local = require("../cache").peek(namespace, id);
  let source, fields;
  if (namespace === "config") {
    const docs = await require("../../models/Config")
      .find({ key: { $in: Object.keys(sanitizeConfig({ ...local, ...cached })) } })
      .select("key value")
      .lean();
    return {
      cached: sanitizeConfig(cached),
      local: sanitizeConfig(local),
      source: sanitizeConfig(Object.fromEntries(docs.map(d => [d.key, d.value])))
    };
  }
  if (namespace === "users") {
    fields = ["name", "username", "role", "active", "status"];
    if (/^[a-f0-9]{24}$/i.test(id))
      source = await require("../../models/User").findById(id).select(fields.join(" ")).lean();
  } else if (namespace === "features") {
    fields = ["name", "enabled", "rollout"];
    source = await require("../../models/FeatureFlag").findOne({ key: id }).select(fields.join(" ")).lean();
  } else {
    fields = ["name", "grants"];
    source = await require("../../models/PermissionRole")
      .findOne({ key: id, _trash: { $exists: false } })
      .select(fields.join(" "))
      .lean();
  }
  return { cached: pick(cached, fields), local: pick(local, fields), source: pick(source, fields) };
}
async function stream(run, key, cursor, group) {
  if (cursor && (typeof cursor !== "string" || !/^\d{1,20}-\d{1,20}$/.test(cursor))) invalid();
  const [events, groups] = await Promise.all([
    run(["XREVRANGE", key, cursor ? "(" + cursor : "+", "-", "COUNT", 10]),
    run(["XINFO", "GROUPS", key])
  ]);
  const items = groups.slice(0, 50).map(row =>
    !Array.isArray(row)
      ? pick(row, ["name", "consumers", "pending"])
      : {
          name: row[row.indexOf("name") + 1],
          consumers: row[row.indexOf("consumers") + 1],
          pending: row[row.indexOf("pending") + 1]
        }
  );
  const pending = group && items.some(g => g.name === group) ? await run(["XPENDING", key, group, "-", "+", 20]) : [];
  const value = { events, groups: items, pending };
  if (Buffer.byteLength(JSON.stringify(value)) > 131072) invalid("redis_manager.too_large", 413);
  return { value, next: events.length === 10 ? events.at(-1)[0] : null };
}
async function detail(req, target, run, input) {
  need(req, "redis.inspect");
  const key = name(input.key),
    meta = classify(key);
  if (meta.kind === "protected" || (meta.kind !== "data" && target.id !== "main")) invalid("errors.forbidden", 403);
  if (meta.kind === "cache") need(req, meta.grant);
  if (meta.kind === "limit") need(req, "security.read", "redis.sensitive");
  const state = await snapshot(run, key);
  if (state.type === "none") invalid("redis_manager.conflict", 409);
  const result = { key, kind: meta.kind, type: state.type, stamp: state.stamp, expiry: state.expiry };
  if (meta.kind === "cache") {
    if (state.type !== "string") invalid();
    result.namespace = meta.namespace;
    result.id = meta.id;
    result.value = await cacheSources(meta, state.value);
  } else if (meta.kind === "limit") {
    if (state.type !== "string" || !/^\d+$/.test(state.value)) invalid();
    result.value = state.value;
  } else if (state.type === "stream") {
    Object.assign(result, await stream(run, key, input.cursor, input.group));
    result.expiry = await run(["PEXPIRETIME", key]);
  } else result.value = state.value;
  return result;
}
const commands = new Set(["TYPE", "TTL", "PTTL", "STRLEN", "LLEN", "HLEN", "SCARD", "ZCARD", "XLEN"]);
async function consoleRead(req, target, run, input) {
  need(req, "redis.console");
  const tokens = typeof input.line === "string" ? input.line.trim().split(/\s+/) : [];
  const op = tokens[0]?.toUpperCase();
  if (!(
    (op === "PING" && tokens.length === 1) ||
    (commands.has(op) && tokens.length === 2 && classify(name(tokens[1])).kind === "data")
  ))
    invalid("redis_manager.console_help");
  await audit.record(
    req,
    {
      action: "operations.redis.console",
      resource: "redis",
      target: hash(tokens[1] || ""),
      metadata: { op, connection: target.id }
    },
    { strict: true }
  );
  return { result: await run([op, ...tokens.slice(1)]) };
}
async function status(req, target, run, input) {
  const start = performance.now();
  const sample = await inspector.server(run, target.id + ":dashboard");
  const latency = performance.now() - start;
  const metrics = [
    "redisMemoryBytes",
    "redisCpuPct",
    "redisClients",
    "redisServerHitRatePct",
    "redisLatencyMs",
    "redisEvictionsInSample",
    "redisErrorsInSample"
  ];
  const rows = target.id === "main" ? await history.series(8, input.period === "30d" ? "1h" : "5m") : [];
  const cache = target.id === "main" ? require("../cache").stats() : null;
  return {
    sample,
    latency,
    localHit: cache?.hitRate ?? null,
    l2Hits: cache?.distributed?.hits ?? null,
    l2Misses: cache?.distributed?.misses ?? null,
    rows: rows.map(({ at, identity, values }) => ({ at, identity, values: pick(values, metrics) }))
  };
}
async function integrations(req, target, run, input) {
  if (target.id !== "main") invalid();
  const result = {};
  if (can(req, "jobs.read")) {
    const Job = require("../../models/CoreJob");
    result.jobs = await Job.find({
      status: { $in: ["queued", "retry", "running", "failed"] },
      archivedAt: null,
      _trash: { $exists: false }
    })
      .select("name status attempts updatedAt")
      .sort({ updatedAt: -1 })
      .limit(30)
      .lean();
  }
  if (input.userId) {
    need(req, "redis.sensitive", "users.read");
    if (typeof input.userId !== "string" || !/^([0-9a-f]{24})$/i.test(input.userId)) invalid();
    result.sessions = await require("../../models/AuthSession")
      .find({ user: input.userId, revokedAt: null, expiresAt: { $gt: new Date() } })
      .select("-_id lastUsedAt expiresAt")
      .sort({ lastUsedAt: -1 })
      .limit(30)
      .lean();
  }
  result.prefix = prefix();
  return result;
}
module.exports = { browse, detail, consoleRead, status, integrations, metadata };
