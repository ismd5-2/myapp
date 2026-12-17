"use strict";
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const cluster = require("./clusterCapacity");
const shapes = new Map(),
  inflight = new Map(),
  pool = { checkedOut: 0, failed: 0, created: 0, closed: 0 };
let attached = null,
  pending = null,
  cache = null,
  historyState = "not_configured",
  lastPersist = 0;
const BOOT_ID = crypto.randomUUID(),
  WINDOW_MS = 900000;
const SECRET = /pass(word)?|token|secret|api.?key|authorization|cookie|session|otp|credential|private.?key/i;
const COMMANDS = new Set(["find", "aggregate", "count", "distinct", "insert", "update", "delete", "findAndModify"]);
function shape(value, depth = 0, budget = { left: 256 }) {
  if (budget.left-- <= 0) return "?budget";
  if (depth > 6) return "?depth";
  if (value === null) return "?null";
  if (Array.isArray(value)) return value.length ? [shape(value[0], depth + 1, budget), "?array"] : [];
  if (value && typeof value === "object") {
    if (value._bsontype || value instanceof Date || Buffer.isBuffer(value)) return "?bson";
    const result = Object.create(null);
    for (const key of Object.keys(value).sort().slice(0, 40)) {
      if (budget.left <= 0) {
        result["?truncated"] = true;
        break;
      }
      const label = SECRET.test(key)
        ? "?sensitive_field"
        : /^[$A-Za-z_][$A-Za-z0-9_.]{0,79}$/.test(key) && !["__proto__", "constructor", "prototype"].includes(key)
          ? key
          : "?field";
      result[label] = shape(value[key], depth + 1, budget);
    }
    return result;
  }
  return "?" + typeof value;
}
// Existing history has no namespace. Keep it out of scoped Advisor reports.
function namespaceId(database, collection) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify([database, collection]))
    .digest("hex");
}
// Persist only recognized operator names. Unknown operators/field names and literal values stay out.
const OPERATORS = new Set([
  "$match",
  "$sort",
  "$group",
  "$project",
  "$count",
  "$lookup",
  "$unwind",
  "$limit",
  "$skip",
  "$or",
  "$and",
  "$eq",
  "$ne",
  "$gte",
  "$gt",
  "$lte",
  "$lt",
  "$in",
  "$nin",
  "$exists",
  "$regex",
  "$set",
  "$unset",
  "$inc"
]);
function operators(shape) {
  const names = new Set();
  function walk(value) {
    if (!value || typeof value !== "object" || names.size >= 8) return;
    for (const [key, v] of Object.entries(value)) {
      if (OPERATORS.has(key)) names.add(key);
      if (names.size >= 8) break;
      walk(v);
    }
  }
  walk(shape);
  return [...names];
}
function queryShape(commandName, command = {}, database) {
  const payload =
    command.filter ||
    command.pipeline ||
    command.query ||
    command.updates?.map(item => ({ q: item.q, u: item.u })) ||
    command.deletes?.map(item => item.q) ||
    {};
  const sourceName = String(command[commandName] || command.collection || "");
  const collection = sourceName.replace(/[^A-Za-z0-9_.-]/g, "?").slice(0, 120);
  const value = {
    command: commandName,
    collection: SECRET.test(collection) ? "(redacted)" : collection,
    ...(database && !SECRET.test(sourceName) ? { namespace: namespaceId(database, sourceName) } : {}),
    shape: shape(payload)
  };
  return { ...value, id: crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex") };
}
function record(value, durationMs, failed, now = Date.now()) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  for (const [id, item] of shapes) if (item.lastAt < now - WINDOW_MS) shapes.delete(id);
  let entry = shapes.get(value.id);
  if (!entry) {
    if (shapes.size >= 200) {
      const oldest = [...shapes].sort((a, b) => a[1].lastAt - b[1].lastAt)[0];
      shapes.delete(oldest[0]);
    }
    entry = { ...value, buckets: new Map(), lastAt: now };
    shapes.set(value.id, entry);
  }
  const bucket = Math.floor(now / 10000) * 10000;
  for (const at of entry.buckets.keys()) if (at < now - WINDOW_MS) entry.buckets.delete(at);
  const point = entry.buckets.get(bucket) || {
    count: 0,
    errors: 0,
    totalMs: 0,
    maxMs: 0,
    histogram: cluster.BOUNDS.map(() => 0)
  };
  point.count++;
  point.errors += Number(failed);
  point.totalMs += durationMs;
  point.maxMs = Math.max(point.maxMs, durationMs);
  point.histogram[cluster.BOUNDS.findIndex(bound => durationMs <= bound)]++;
  entry.buckets.set(bucket, point);
  entry.lastAt = now;
}
function summary(now = Date.now()) {
  const rows = [];
  for (const entry of shapes.values()) {
    const values = [...entry.buckets].filter(([at]) => at >= now - WINDOW_MS).map(([, point]) => point);
    if (!values.length) continue;
    const histogram = cluster.BOUNDS.map((_, i) => values.reduce((sum, value) => sum + value.histogram[i], 0));
    const count = values.reduce((sum, value) => sum + value.count, 0);
    rows.push({
      id: entry.id,
      ...(entry.namespace ? { namespace: entry.namespace } : {}),
      command: entry.command,
      collection: entry.collection,
      shape: entry.shape,
      count,
      errors: values.reduce((sum, value) => sum + value.errors, 0),
      meanMs: values.reduce((sum, value) => sum + value.totalMs, 0) / count,
      p95Ms: cluster.percentile(histogram, 95),
      maxMs: Math.max(...values.map(value => value.maxMs)),
      lastAt: new Date(entry.lastAt).toISOString()
    });
  }
  return rows.sort((a, b) => b.maxMs - a.maxMs);
}
function attach(client = mongoose.connection.getClient?.()) {
  if (!client || attached === client) return;
  detach();
  attached = client;
  client.on("commandStarted", started);
  client.on("commandSucceeded", succeeded);
  client.on("commandFailed", failed);
  for (const [event, handler] of poolEvents) client.on(event, handler);
}
function started(event) {
  if (!COMMANDS.has(event.commandName)) return;
  const now = Date.now();
  for (const [id, value] of inflight) if (now - value.at > 60000) inflight.delete(id);
  if (inflight.size >= 2000) return;
  inflight.set(event.requestId, { shape: queryShape(event.commandName, event.command, event.databaseName), at: now });
}
function complete(event, error) {
  const value = inflight.get(event.requestId);
  if (!value) return;
  inflight.delete(event.requestId);
  record(value.shape, event.duration ?? Date.now() - value.at, error);
}
const succeeded = event => complete(event, false),
  failed = event => complete(event, true);
const poolEvents = [
  [
    "connectionCheckedOut",
    () => {
      pool.checkedOut++;
    }
  ],
  [
    "connectionCheckedIn",
    () => {
      pool.checkedOut = Math.max(0, pool.checkedOut - 1);
    }
  ],
  [
    "connectionCheckOutFailed",
    () => {
      pool.failed++;
    }
  ],
  [
    "connectionCreated",
    () => {
      pool.created++;
    }
  ],
  [
    "connectionClosed",
    () => {
      pool.closed++;
    }
  ]
];
function detach() {
  if (attached) {
    attached.off("commandStarted", started);
    attached.off("commandSucceeded", succeeded);
    attached.off("commandFailed", failed);
    for (const [event, handler] of poolEvents) attached.off(event, handler);
  }
  attached = null;
  inflight.clear();
}
const failure = error => ({ state: Number(error?.code) === 13 ? "permission_denied" : "unavailable" });
async function replication() {
  const admin = mongoose.connection.db.admin();
  let hello;
  try {
    hello = await admin.command({ hello: 1, maxTimeMS: 1500 });
  } catch (error) {
    return failure(error);
  }
  if (!hello.setName)
    return { state: "standalone", setName: null, members: [], lagSeconds: null, oplogWindowSeconds: null };
  try {
    const status = await admin.command({ replSetGetStatus: 1, maxTimeMS: 1500 });
    const members = status.members || [];
    const primary = members.find(item => item.state === 1),
      primaryAt = primary?.optimeDate ? new Date(primary.optimeDate).getTime() : null;
    const result = {
      state: "available",
      setName: status.set,
      members: members.slice(0, 16).map(item => ({
        id: item._id,
        name: String(item.name).slice(0, 180),
        state: item.stateStr,
        health: item.health,
        lagSeconds:
          primaryAt && item.optimeDate ? Math.max(0, (primaryAt - new Date(item.optimeDate).getTime()) / 1000) : null
      })),
      oplog: { state: "unavailable" }
    };
    try {
      const coll = mongoose.connection.getClient().db("local").collection("oplog.rs");
      const [first, last] = await Promise.all([
        coll
          .find({}, { projection: { ts: 1 }, maxTimeMS: 1000 })
          .sort({ $natural: 1 })
          .limit(1)
          .toArray(),
        coll
          .find({}, { projection: { ts: 1 }, maxTimeMS: 1000 })
          .sort({ $natural: -1 })
          .limit(1)
          .toArray()
      ]);
      result.oplog = {
        state: first[0]?.ts && last[0]?.ts ? "available" : "unavailable",
        windowSeconds:
          first[0]?.ts && last[0]?.ts ? last[0].ts.getHighBitsUnsigned() - first[0].ts.getHighBitsUnsigned() : null
      };
    } catch (error) {
      result.oplog = failure(error);
    }
    return result;
  } catch (error) {
    return failure(error);
  }
}
async function currentOperations() {
  try {
    const rows = await mongoose.connection
      .getClient()
      .db("admin")
      .aggregate(
        [
          { $currentOp: { allUsers: false, idleConnections: false, localOps: true } },
          { $match: { active: true, secs_running: { $gte: 1 } } },
          { $limit: 20 }
        ],
        { maxTimeMS: 1500 }
      )
      .toArray();
    return {
      state: "available",
      scope: "current_authenticated_mongo_user",
      items: rows.map(row => ({
        runningSeconds: row.secs_running,
        waitingForLock: Boolean(row.waitingForLock),
        op: String(row.op || "").slice(0, 40),
        query: queryShape(Object.keys(row.command || {}).find(key => COMMANDS.has(key)) || "unknown", row.command || {})
      }))
    };
  } catch (error) {
    return failure(error);
  }
}
async function persist(rows) {
  if (Date.now() - lastPersist < 300000 || mongoose.connection.readyState !== 1) return;
  lastPersist = Date.now();
  const collection = mongoose.connection.db.collection("admin_database_performance_history"),
    bucket = Math.floor(Date.now() / 300000);
  const selected = rows.slice(0, 10).map(({ shape: rawShape, ...row }) => ({ ...row, operators: operators(rawShape) }));
  // 288 fixed slots, ten rows without literals or field maps, <= 8KiB each.
  const data = { at: new Date(), bootId: BOOT_ID, rows: selected };
  if (Buffer.byteLength(JSON.stringify(data)) > 8192) {
    historyState = "budget_exceeded";
    return;
  }
  try {
    await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await collection.updateOne(
      { _id: bucket % 288 },
      { $set: { ...data, expiresAt: new Date(Date.now() + 86400000) } },
      { upsert: true, maxTimeMS: 1500 }
    );
    historyState = "available";
  } catch {
    historyState = "unavailable";
  }
}
async function sampleShapes() {
  if (attached?.options?.monitorCommands) await persist(summary());
}
async function snapshot({ force = false } = {}) {
  if (pending) return pending;
  if (!force && cache && Date.now() - Date.parse(cache.measuredAt) < 60000) return cache;
  pending = (async () => {
    const [topology, current] = await Promise.all([replication(), currentOperations()]);
    const rows = summary();
    await persist(rows);
    cache = {
      measuredAt: new Date().toISOString(),
      source: "Mongo command monitoring/currentOp/replica status",
      scope: "app_process_and_mongodb",
      bootId: BOOT_ID,
      windowMs: WINDOW_MS,
      commandMonitoring: attached && attached.options?.monitorCommands ? "available" : "not_configured",
      pool: { ...pool },
      shapes: rows.slice(0, 50),
      running: current,
      replication: topology,
      health: require("./databaseHealth").snapshot(),
      history: { state: historyState, maxRecords: 288, maxPayloadBytes: 8192, retentionHours: 24 },
      recovery: {
        state: "blocked",
        serviceRestore: require("./config").get("backup_last_service_restore", null),
        pitrPrerequisites: [
          "consistent_base_backup",
          "continuous_oplog_archive",
          "encrypted_offsite",
          "timestamp_restore_drill",
          "migration_rollback_evidence"
        ]
      }
    };
    return cache;
  })().finally(() => {
    pending = null;
  });
  return pending;
}
async function history(query = {}) {
  const limit = Math.min(50, Math.max(1, Number(query.limit) || 10)),
    filter = { expiresAt: { $gt: new Date() } };
  const tablePresentation = require("./tablePresentation");
  const range = tablePresentation.dateRange(query.q);
  if (range) filter.at = range;
  if (query.cursor) {
    const at = new Date(query.cursor);
    if (!Number.isFinite(at.getTime())) throw new (require("./appError"))(400, "errors.validation");
    filter.at = { ...filter.at, $lt: range && range.$lt < at ? range.$lt : at };
  }
  const start = tablePresentation.offset(query, limit);
  const collection = mongoose.connection.db.collection("admin_database_performance_history");
  const queryRows = collection
    .find(filter, { projection: { _id: 0, expiresAt: 0 }, maxTimeMS: 1500 })
    .sort({ at: -1, _id: -1 });
  if (start !== null) {
    const [items, total] = await Promise.all([
      queryRows.skip(start).limit(limit).toArray(),
      collection.countDocuments(filter, { maxTimeMS: 1500 })
    ]);
    return { items, total };
  }
  const rows = await queryRows.limit(limit + 1).toArray();
  return { items: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].at.toISOString() : null };
}
module.exports = {
  attach,
  detach,
  snapshot,
  history,
  shape,
  namespaceId,
  sampleShapes,
  operators,
  allowedOperators: values => (Array.isArray(values) ? values.slice(0, 8).filter(name => OPERATORS.has(name)) : []),
  queryShape,
  record,
  summary,
  replication,
  currentOperations
};
