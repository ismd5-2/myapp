"use strict";
const crypto = require("node:crypto");
const { createClient } = require("redis");
const AppError = require("./appError");
const Preview = require("../models/AdminOperationPreview");
const permission = require("./adminPermissions");
const prefix = () =>
  String(process.env.REDIS_PREFIX || "app")
    .trim()
    .replace(/[^a-z0-9_.-]/gi, "_")
    .slice(0, 80) || "app";
const LUA_REVISION = String.raw`
local kind = redis.call('TYPE', KEYS[1]).ok
if kind == 'none' then return {kind, '', -2, -1} end
local dump = redis.call('DUMP', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
local now = redis.call('TIME')
local expiry = ttl < 0 and -1 or (tonumber(now[1])*1000 + math.floor(tonumber(now[2])/1000) + ttl)
return {kind, redis.sha1hex(dump), ttl, expiry}
`;
const LUA_MUTATE = String.raw`
local kind = redis.call('TYPE', KEYS[1]).ok
local dump = redis.call('DUMP', KEYS[1])
if kind ~= ARGV[1] or not dump or redis.sha1hex(dump) ~= ARGV[2] then return {0, 'cas_conflict'} end
local ttl = redis.call('PTTL', KEYS[1])
local now = redis.call('TIME')
local expiry = ttl < 0 and -1 or (tonumber(now[1])*1000 + math.floor(tonumber(now[2])/1000) + ttl)
if math.abs(expiry - tonumber(ARGV[3])) > 5 then return {0, 'ttl_conflict'} end
local action = ARGV[4]
local mode = ARGV[5]
local values
if action == 'edit' then
  local parsed
  parsed, values = pcall(cjson.decode, ARGV[6])
  if not parsed then return {0, 'invalid_value'} end
  -- Validate all arguments before any mutation: Redis Lua errors do not roll back writes.
  if kind == 'string' then
    if type(values) ~= 'string' then return {0, 'invalid_value'} end
  elseif kind == 'hash' then
    if type(values) ~= 'table' or type(values.field) ~= 'string' or type(values.value) ~= 'string' then return {0, 'invalid_value'} end
  elseif kind == 'list' then
    if type(values) ~= 'table' or type(values.index) ~= 'number' or values.index < 0 or values.index % 1 ~= 0 or values.index >= redis.call('LLEN', KEYS[1]) or type(values.value) ~= 'string' then return {0, 'invalid_value'} end
  elseif kind == 'set' then
    if type(values) ~= 'string' then return {0, 'invalid_value'} end
  elseif kind == 'zset' then
    if type(values) ~= 'table' or type(values.member) ~= 'string' or type(values.score) ~= 'number' or values.score == math.huge or values.score == -math.huge then return {0, 'invalid_value'} end
  else return {0, 'unsupported_type'} end
  if mode ~= 'preserve' and mode ~= 'persist' and (not string.match(mode, '^%d+$') or tonumber(mode) < 1 or tonumber(mode) > 9007199254740991) then return {0, 'invalid_ttl'} end
elseif action ~= 'delete' then return {0, 'invalid_action'} end
if #KEYS > 1 then
  redis.call('INCR', KEYS[2]); redis.call('PEXPIRE', KEYS[2], 600000)
  redis.call('PUBLISH', ARGV[7], ARGV[8])
end
if action == 'delete' then redis.call('DEL', KEYS[1])
else
  if kind == 'string' then redis.call('SET', KEYS[1], values, 'KEEPTTL')
  elseif kind == 'hash' then redis.call('HSET', KEYS[1], values.field, values.value)
  elseif kind == 'list' then redis.call('LSET', KEYS[1], values.index, values.value)
  elseif kind == 'set' then redis.call('SADD', KEYS[1], values)
  elseif kind == 'zset' then redis.call('ZADD', KEYS[1], values.score, values.member) end
  if mode == 'persist' then redis.call('PERSIST', KEYS[1])
  elseif mode ~= 'preserve' then redis.call('PEXPIRE', KEYS[1], mode) end
end
return {1, 'applied'}
`;
let client = null,
  connecting = null,
  stopped = false,
  previousServer = null;
function configured() {
  return Boolean(process.env.REDIS_URL);
}
function stop() {
  stopped = true;
  try {
    client?.destroy();
  } catch {}
  client = null;
  connecting = null;
  previousServer = null;
  previousByAlias.clear();
  scans.clear();
}
async function connection() {
  if (!configured()) throw new AppError(503, "errors.service_unavailable");
  if (client?.isReady) return client;
  if (connecting) return connecting;
  stopped = false;
  const next = createClient({
    url: process.env.REDIS_URL,
    disableOfflineQueue: true,
    commandsQueueMaxLength: 64,
    socket: { connectTimeout: 2000, reconnectStrategy: false }
  });
  next.on("error", () => {});
  client = next;
  let timeout;
  const pending = Promise.race([
    next.connect(),
    new Promise((_, reject) => {
      timeout = setTimeout(() => {
        next.destroy();
        reject(new AppError(504, "errors.timeout"));
      }, 2500);
    })
  ])
    .then(() => {
      if (stopped || client !== next) throw new Error("inspector_stopped");
      return next;
    })
    .catch(error => {
      try {
        next.destroy();
      } catch {}
      if (client === next) client = null;
      throw new AppError(
        /NOPERM|NOAUTH|WRONGPASS/.test(error.message) ? 403 : 503,
        /NOPERM|NOAUTH|WRONGPASS/.test(error.message) ? "errors.forbidden" : "errors.service_unavailable"
      );
    })
    .finally(() => {
      clearTimeout(timeout);
      if (connecting === pending) connecting = null;
    });
  connecting = pending;
  return pending;
}
async function command(parts) {
  const current = await connection(),
    controller = new AbortController();
  let timeout;
  try {
    return await Promise.race([
      current.withCommandOptions({ abortSignal: controller.signal }).sendCommand(parts.map(String)),
      new Promise((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          if (client === current) {
            client = null;
            current.destroy();
          }
          reject(new AppError(504, "errors.timeout"));
        }, 2000);
      })
    ]);
  } catch (error) {
    if (/NOPERM|NOAUTH/.test(error.message)) throw new AppError(403, "errors.forbidden");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
function key(value) {
  if (typeof value !== "string" || !value.length || Buffer.byteLength(value) > 4096 || value.includes("\0"))
    throw new AppError(400, "errors.validation");
  return value;
}
function classify(value) {
  const managed = value.startsWith(prefix() + ":cache:");
  const sensitive =
    /(?:^|[:._-])(session|sessions|token|secret|password|jwt|auth|lock|lease|rate.?limit|cache-lock|cache-revision)(?:[:._-]|$)/i.test(
      value
    );
  return {
    managedCache: managed,
    sensitive,
    category: sensitive ? "sensitive" : managed ? "application_cache" : "data"
  };
}
function assertKey(req, value, write = false, confirmed = false) {
  key(value);
  if (!permission.can(req.user, "cache.inspect") || (write && !permission.can(req.user, "cache.write")))
    throw new AppError(403, "errors.forbidden");
  if (classify(value).sensitive && (req.user.role !== "admin" || (write && confirmed !== true)))
    throw new AppError(403, "errors.forbidden");
}
const scans = new Map();
async function scan(input = {}, owner = "", execute = command, size = 10) {
  const now = Date.now();
  for (const [id, value] of scans) if (value.expiresAt <= now) scans.delete(id);
  const prefixText = String(input.prefix || "");
  if (
    prefixText.length > 512 ||
    (input.type && !["string", "hash", "set", "list", "zset", "stream"].includes(input.type))
  )
    throw new AppError(400, "errors.validation");
  let id, state;
  if (input.cursor && input.cursor !== "0") {
    id = String(input.cursor);
    state = scans.get(id);
    if (
      !state ||
      state.owner !== String(owner) ||
      state.prefix !== prefixText ||
      state.type !== (input.type || "") ||
      state.busy
    )
      throw new AppError(409, "errors.validation");
  } else {
    if (scans.size >= 100) throw new AppError(429, "errors.too_many_requests");
    id = crypto.randomBytes(16).toString("hex");
    state = {
      owner: String(owner),
      prefix: prefixText,
      type: input.type || "",
      cursor: "0",
      started: false,
      remaining: [],
      seen: new Set(),
      byteSize: 0,
      expiresAt: now + 120000,
      busy: false
    };
    scans.set(id, state);
  }
  state.busy = true;
  const checkpoint = {
    cursor: state.cursor,
    started: state.started,
    remaining: [...state.remaining],
    seen: new Set(state.seen),
    byteSize: state.byteSize
  };
  try {
    const escaped = Array.from(state.prefix)
      .map(char => (["\\", "*", "?", "[", "]"].includes(char) ? "\\" + char : char))
      .join("");
    const items = [];
    let batches = 0;
    while (items.length < size) {
      if (!state.remaining.length) {
        if ((state.started && state.cursor === "0") || batches >= 5) break;
        const response = await execute([
          "SCAN",
          state.cursor,
          "MATCH",
          escaped + "*",
          "COUNT",
          String(size),
          ...(state.type ? ["TYPE", state.type] : [])
        ]);
        state.started = true;
        state.cursor = String(response[0]);
        state.remaining = [...new Set(response[1])];
        batches++;
        if (state.remaining.length > 1000) {
          scans.delete(id);
          throw new AppError(503, "errors.service_unavailable");
        }
      }
      const name = state.remaining.shift();
      if (name === undefined || state.seen.has(name)) continue;
      if (state.seen.size >= 5000) {
        scans.delete(id);
        throw new AppError(413, "errors.validation");
      }
      state.byteSize += Buffer.byteLength(name);
      if (state.byteSize > 1048576) {
        scans.delete(id);
        throw new AppError(413, "errors.validation");
      }
      state.seen.add(name);
      const [type, ttlMs] = await Promise.all([execute(["TYPE", name]), execute(["PTTL", name])]);
      let memoryBytes = null;
      try {
        const size = await execute(["MEMORY", "USAGE", name, "SAMPLES", "5"]);
        memoryBytes = size === null ? null : Number(size);
      } catch {}
      items.push({ key: name, type, ttlMs: Number(ttlMs), memoryBytes, ...classify(name) });
    }
    const hasMore = state.remaining.length > 0 || state.cursor !== "0" || !state.started;
    state.expiresAt = Date.now() + 120000;
    scans.delete(id);
    const nextId = hasMore ? crypto.randomBytes(16).toString("hex") : null;
    if (nextId) scans.set(nextId, state);
    return {
      items,
      nextCursor: nextId,
      hasMore,
      approximate: true,
      scanCountHint: size,
      sampled: state.seen.size,
      budgetKeys: 5000,
      budgetKeyBytes: 1048576
    };
  } catch (error) {
    // A failed metadata request must not consume a key or advance its cursor.
    if (!input.cursor || input.cursor === "0") scans.delete(id);
    else if (scans.has(id)) Object.assign(state, checkpoint);
    throw error;
  } finally {
    state.busy = false;
  }
}
async function detail(req, input = {}) {
  const name = key(input.key);
  assertKey(req, name);
  const revision = await command(["EVAL", LUA_REVISION, "1", name]);
  const [type, digest, ttlMs, expiresAt] = revision;
  if (type === "none") return { key: name, state: "missing", type, ttlMs: -2, ...classify(name) };
  const cursor = String(input.cursor || "0");
  if (!(type === "stream" ? /^(?:0|\d{1,20}-\d{1,20})$/ : /^\d{1,30}$/).test(cursor))
    throw new AppError(400, "errors.validation");
  if ((type === "list" || type === "string") && Number(cursor) > Number.MAX_SAFE_INTEGER - 8192)
    throw new AppError(400, "errors.validation");
  let result,
    nextCursor = null;
  if (type === "string") {
    const length = Number(await command(["STRLEN", name]));
    if (input.full === true && req.user.role === "admin") result = await command(["GET", name]);
    else {
      const offset = Number(cursor);
      result = await command(["GETRANGE", name, cursor, String(offset + 8191)]);
      nextCursor = offset + 8192 < length ? String(offset + 8192) : null;
    }
  } else if (type === "hash" || type === "set" || type === "zset") {
    const response = await command([
      type === "hash" ? "HSCAN" : type === "set" ? "SSCAN" : "ZSCAN",
      name,
      cursor,
      "COUNT",
      "10"
    ]);
    nextCursor = String(response[0]) === "0" ? null : String(response[0]);
    result = response[1];
  } else if (type === "list") {
    const index = Number(cursor);
    result = await command(["LRANGE", name, String(index), String(index + 9)]);
    nextCursor = index + 10 < Number(await command(["LLEN", name])) ? String(index + 10) : null;
  } else if (type === "stream") {
    result = await command(["XRANGE", name, cursor === "0" ? "-" : "(" + cursor, "+", "COUNT", "10"]);
    nextCursor = result.length === 10 ? result.at(-1)[0] : null;
  }
  return {
    key: name,
    state: "available",
    type,
    ttlMs: Number(ttlMs),
    expiresAt: Number(expiresAt),
    revision: String(digest),
    value: result ?? null,
    nextCursor,
    ...classify(name)
  };
}
function normalizeMutation(input) {
  const name = key(input.key),
    action = input.action;
  if (!["edit", "delete"].includes(action)) throw new AppError(400, "errors.validation");
  const ttl =
    input.ttl === "persist"
      ? "persist"
      : input.ttl === "preserve" || input.ttl === undefined
        ? "preserve"
        : String(input.ttl);
  if (
    !["persist", "preserve"].includes(ttl) &&
    (!/^\d+$/.test(ttl) || !Number.isSafeInteger(Number(ttl)) || Number(ttl) <= 0)
  )
    throw new AppError(400, "errors.validation");
  return {
    key: name,
    action,
    ttl: /^\d+$/.test(ttl) ? String(Number(ttl)) : ttl,
    expectedRevision: String(input.expectedRevision || ""),
    expectedExpiry: Number(input.expectedExpiry),
    value: action === "edit" ? input.value : null,
    confirmedSensitive: input.confirmedSensitive === true
  };
}
const digest = input =>
  crypto
    .createHash("sha256")
    .update(JSON.stringify(normalizeMutation(input)))
    .digest("hex");
const edits = {
  string: value => typeof value === "string",
  set: value => typeof value === "string",
  hash: value => typeof value?.field === "string" && typeof value.value === "string",
  list: value => Number.isSafeInteger(value?.index) && value.index >= 0 && typeof value.value === "string",
  zset: value => typeof value?.member === "string" && Number.isFinite(value.score)
};
async function preview(req, input) {
  const plan = normalizeMutation(input);
  assertKey(req, plan.key, true, plan.confirmedSensitive);
  const revision = await command(["EVAL", LUA_REVISION, "1", plan.key]);
  if (revision[0] === "none") throw new AppError(409, "errors.not_found");
  if (
    plan.expectedRevision !== String(revision[1]) ||
    !Number.isFinite(plan.expectedExpiry) ||
    Math.abs(plan.expectedExpiry - Number(revision[3])) > 5
  )
    throw new AppError(409, "errors.validation");
  if (plan.action === "edit" && (!Object.hasOwn(edits, revision[0]) || !edits[revision[0]](plan.value)))
    throw new AppError(400, "errors.validation");
  const record = await Preview.create({
    owner: req.user._id,
    kind: "redis",
    target: plan.key,
    digest: digest(plan),
    revision,
    expiresAt: new Date(Date.now() + 120000)
  });
  return {
    id: String(record._id),
    key: plan.key,
    type: revision[0],
    ttlMs: Number(revision[2]),
    expiresAt: record.expiresAt,
    action: plan.action,
    ttl: plan.ttl,
    ...classify(plan.key),
    valueBytes: Buffer.byteLength(JSON.stringify(plan.value) || "")
  };
}
async function apply(req, id, input) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw new AppError(400, "errors.validation");
  const plan = normalizeMutation(input);
  assertKey(req, plan.key, true, plan.confirmedSensitive);
  const record = await Preview.findOneAndUpdate(
    {
      _id: id,
      owner: req.user._id,
      kind: "redis",
      target: plan.key,
      digest: digest(plan),
      usedAt: { $exists: false },
      expiresAt: { $gt: new Date() }
    },
    { $set: { usedAt: new Date() } },
    { returnDocument: "after" }
  );
  if (!record) throw new AppError(409, "errors.validation");
  const keys = [plan.key];
  let message = "";
  if (classify(plan.key).managedCache) {
    const rest = plan.key.slice((prefix() + ":cache:").length),
      colon = rest.lastIndexOf(":"),
      namespace = rest.slice(0, colon),
      encoded = rest.slice(colon + 1);
    if (!/^[A-Za-z0-9._-]{1,120}$/.test(namespace) || !/^[A-Za-z0-9_-]*$/.test(encoded))
      throw new AppError(400, "errors.validation");
    keys.push(prefix() + ":cache-revision:key:" + namespace + ":" + encoded);
    message = JSON.stringify({
      op: "key",
      namespace,
      key: Buffer.from(encoded, "base64url").toString(),
      source: "admin-inspector",
      at: Date.now()
    });
  }
  const args = [
    record.revision[0],
    record.revision[1],
    String(record.revision[3]),
    plan.action,
    plan.ttl,
    JSON.stringify(plan.value),
    prefix() + ":cache:invalidate",
    message
  ];
  const result = await command(["EVAL", LUA_MUTATE, String(keys.length), ...keys, ...args]);
  await require("./audit").record(req, {
    action: "operations.redis." + plan.action,
    resource: "redis",
    target: crypto.createHash("sha256").update(plan.key).digest("hex"),
    metadata: {
      previewId: id,
      type: record.revision[0],
      outcome: result[1],
      ttlPolicy: plan.ttl,
      sensitive: classify(plan.key).sensitive
    }
  });
  if (Number(result[0]) !== 1) throw new AppError(409, "errors.validation");
  return { applied: true, action: plan.action };
}
function parseInfo(raw) {
  const result = {};
  for (const line of String(raw).split(/\r?\n/)) {
    const index = line.indexOf(":");
    if (index > 0 && !line.startsWith("#")) result[line.slice(0, index)] = line.slice(index + 1);
  }
  return result;
}
function serverWindow(previous, current, now = Date.now()) {
  const keys = ["keyspace_hits", "keyspace_misses", "evicted_keys"];
  const valid =
    previous &&
    previous.runId === current.run_id &&
    now > previous.at &&
    keys.every(key => Number.isFinite(Number(current[key])) && Number(current[key]) >= previous[key]);
  if (!valid)
    return { state: "insufficient_data", reset: Boolean(previous), hitRatePct: null, evictions: null, windowMs: null };
  const hits = Number(current.keyspace_hits) - previous.keyspace_hits,
    misses = Number(current.keyspace_misses) - previous.keyspace_misses;
  return {
    state: "available",
    reset: false,
    hits,
    misses,
    hitRatePct: hits + misses ? (hits / (hits + misses)) * 100 : null,
    evictions: Number(current.evicted_keys) - previous.evicted_keys,
    windowMs: now - previous.at
  };
}
const previousByAlias = new Map();
let warning = "";
function observe(state, info = {}) {
  const current =
    state === "unavailable"
      ? "offline"
      : Number(info.maxmemory) > 0 && Number(info.used_memory) >= 0.9 * Number(info.maxmemory)
        ? "memory"
        : "";
  if (current && current !== warning) require("./logger").error("redis_manager." + current, { alert: true });
  warning = current;
}
async function server(execute = command, alias = "main") {
  if (alias === "main" && !configured()) return { state: "not_configured" };
  try {
    const info = parseInfo(await execute(["INFO", "all"]));
    const allowed = [
      "redis_version",
      "run_id",
      "uptime_in_seconds",
      "used_memory",
      "used_memory_rss",
      "used_cpu_sys",
      "used_cpu_user",
      "maxmemory",
      "maxmemory_policy",
      "mem_fragmentation_ratio",
      "evicted_keys",
      "expired_keys",
      "connected_clients",
      "blocked_clients",
      "keyspace_hits",
      "keyspace_misses",
      "role",
      "connected_slaves",
      "master_link_status",
      "master_last_io_seconds_ago",
      "aof_enabled",
      "aof_last_write_status",
      "rdb_last_bgsave_status",
      "rdb_last_save_time",
      "rdb_changes_since_last_save",
      "instantaneous_ops_per_sec"
    ];
    if (alias === "main") observe("available", info);
    const now = Date.now(),
      previous = alias === "main" ? previousServer : previousByAlias.get(alias),
      window = serverWindow(previous, info, now);
    const cpu = Number(info.used_cpu_sys) + Number(info.used_cpu_user);
    const cpuPct =
      window.windowMs && Number.isFinite(cpu) && cpu >= previous?.cpu
        ? ((cpu - previous.cpu) * 100000) / window.windowMs
        : null;
    const sample = {
      cpu,
      at: now,
      runId: info.run_id,
      keyspace_hits: Number(info.keyspace_hits),
      keyspace_misses: Number(info.keyspace_misses),
      evicted_keys: Number(info.evicted_keys)
    };
    if (alias === "main") previousServer = sample;
    else previousByAlias.set(alias, sample);
    let slowlog = { state: "unavailable", items: [] };
    try {
      const rows = await execute(["SLOWLOG", "GET", "10"]);
      slowlog = {
        state: "available",
        items: rows.map(row => ({
          id: row[0],
          timestamp: row[1],
          durationUs: row[2],
          command: String(row[3]?.[0] || "")
            .replace(/[^A-Z]/gi, "")
            .slice(0, 32),
          argumentCount: Math.max(0, (row[3]?.length || 0) - 1)
        }))
      };
    } catch (error) {
      slowlog.state = error.statusCode === 403 ? "permission_denied" : "unavailable";
    }
    return {
      state: "available",
      measuredAt: new Date().toISOString(),
      info: Object.fromEntries(allowed.filter(k => k in info).map(k => [k, info[k]])),
      slowlog,
      cpuPct,
      scope: "redis_server",
      source: "INFO/SLOWLOG",
      window,
      valuesCollected: false
    };
  } catch (error) {
    if (alias === "main" && error.statusCode !== 403) observe("unavailable");
    return {
      state: error.statusCode === 403 ? "permission_denied" : "unavailable",
      measuredAt: new Date().toISOString()
    };
  }
}
module.exports = {
  scan,
  detail,
  preview,
  apply,
  server,
  stop,
  command,
  classify,
  normalizeMutation,
  parseInfo,
  serverWindow,
  LUA_REVISION,
  LUA_MUTATE
};
