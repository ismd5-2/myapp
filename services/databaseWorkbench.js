"use strict";

const tablePresentation = require("./tablePresentation");
const mongoose = require("mongoose");
const crypto = require("node:crypto");
const { Decimal128, Long, ObjectId } = require("bson");
const AppError = require("./appError");
const documents = require("./databaseDocuments");
const explorer = require("./databaseExplorer");
const queryPage = require("./databaseQueryCursor");
const Audit = require("../models/AuditLog");
const indexPlan = require("./databaseIndexPlan");

const QUERY_MS = 2000;
const MAX_RESULT_BYTES = 2 * 1024 * 1024;
const MAX_ACTIVE_PER_ACCOUNT = 2;
const activeQueries = new Map();
const editorPolicy = require("./adminEditorPolicy");
const MAX_MATCH = 4;
const MAX_GROUP_CONDITIONS = 12;
const MAX_GROUP_DEPTH = 2;
const MAX_INDEX_DOCUMENTS = 100000;
const MAX_PAGE = 20;
const MAX_BYTES = 8192;
const OPS = new Set(["eq", "ne", "gt", "gte", "lt", "lte", "in", "exists", "prefix", "is_null", "is_missing"]);
const TYPES = new Set(["string", "number", "boolean", "objectId", "date", "long", "decimal128"]);
const METRICS = new Set(["count", "sum", "avg", "min", "max"]);
const SECRET =
  /(pass(word)?|token|secret|(?:api|access)[_-]?key|authorization|cookie|session|otp|credential|private[_-]?key)/i;
function valid(ok, status = 400) {
  if (!ok) throw new AppError(status, status === 403 ? "errors.forbidden" : "errors.validation");
}
function bounded(value) {
  valid(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Buffer.byteLength(JSON.stringify(value)) <= editorPolicy.cap(MAX_BYTES)
  );
  return value;
}
function field(value) {
  valid(typeof value === "string" && value.length >= 1 && value.length <= editorPolicy.cap(100));
  const pieces = value.split(".");
  valid(
    pieces.length <= editorPolicy.cap(5) &&
      pieces.every(
        x =>
          /^[a-zA-Z_][a-zA-Z0-9_-]{0,49}$/.test(x) &&
          !["__proto__", "prototype", "constructor"].includes(x) &&
          !SECRET.test(x)
      )
  );
  return value;
}
function typed(type, value) {
  valid(TYPES.has(type));
  if (type === "string") {
    valid(typeof value === "string" && value.length <= editorPolicy.cap(100));
    return value;
  }
  if (type === "number") {
    valid(typeof value === "number" && Number.isFinite(value));
    return value;
  }
  if (type === "boolean") {
    valid(typeof value === "boolean");
    return value;
  }
  if (type === "objectId") {
    valid(typeof value === "string" && /^[a-fA-F0-9]{24}$/.test(value));
    return new ObjectId(value);
  }
  if (type === "long") {
    valid(typeof value === "string" && /^-?(0|[1-9]\d{0,18})$/.test(value));
    const integer = BigInt(value);
    valid(integer >= -(2n ** 63n) && integer <= 2n ** 63n - 1n);
    return Long.fromString(value);
  }
  if (type === "decimal128") {
    valid(
      typeof value === "string" && value.length <= 80 && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)
    );
    try {
      return Decimal128.fromString(value);
    } catch {
      valid(false);
    }
  }
  valid(typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value));
  const dt = new Date(value);
  valid(!Number.isNaN(dt.getTime()) && dt.toISOString().startsWith(value.slice(0, 19)));
  return dt;
}
const WINDOWS = new Set(["today", "last24h", "last7d", "last30d"]);
function timeRange(op, clock = {}) {
  valid(clock && typeof clock === "object" && !Array.isArray(clock));
  const { at = Date.now(), zone = "UTC" } = clock;
  valid(Number.isSafeInteger(at) && at > 0 && at < 8640000000000000 && typeof zone === "string" && zone.length <= 80);
  let start = at - ({ last24h: 1, last7d: 7, last30d: 30 }[op] || 1) * 86400000;
  if (op === "today") {
    // Find the first instant of the user's calendar day, including days spanning a DST transition.
    let calendar;
    try {
      calendar = new Intl.DateTimeFormat("en-CA", { timeZone: zone });
    } catch {
      valid(false);
    }
    const day = calendar.format(at);
    let end = at;
    start = at - 48 * 3600000;
    while (start < end) {
      const mid = start + Math.floor((end - start) / 2);
      if (calendar.format(mid) === day) end = mid;
      else start = mid + 1;
    }
  }
  return { $gte: new Date(start), $lte: new Date(at) };
}
function condition(row, clock) {
  valid(
    row &&
      typeof row === "object" &&
      !Array.isArray(row) &&
      Object.keys(row).every(key => ["field", "op", "type", "value"].includes(key))
  );
  const key = field(row.field);
  if (WINDOWS.has(row.op)) {
    valid(row.type === undefined && row.value === undefined);
    return { [key]: timeRange(row.op, clock) };
  }
  valid(OPS.has(row.op));
  const op = row.op;
  if (op === "is_null" || op === "is_missing") {
    valid(row.type === undefined && row.value === undefined);
    return { [key]: op === "is_null" ? { $type: "null", $not: { $type: "array" } } : { $exists: false } };
  }
  valid(TYPES.has(row.type));
  if (op === "exists") {
    valid(row.type === "boolean" && typeof row.value === "boolean");
    return { [key]: { $exists: row.value } };
  }
  if (op === "prefix") {
    valid(row.type === "string" && typeof row.value === "string" && row.value.length > 0 && row.value.length <= 40);
    return { [key]: { $regex: "^" + row.value.replace(/[.*+?^\$\{\}()|[\]\\]/g, "\\$&") } };
  }
  if (op === "in") {
    valid(Array.isArray(row.value) && row.value.length >= 1 && row.value.length <= editorPolicy.cap(10));
    return { [key]: { $in: row.value.map(item => typed(row.type, item)) } };
  }
  const value = typed(row.type, row.value);
  return { [key]: op === "eq" ? value : { ["$" + op]: value } };
}
function filter(input, { requireConditions = false, clock = { at: Date.now() } } = {}) {
  if (input === undefined || Array.isArray(input)) {
    const list = input || [];
    valid(
      requireConditions ? list.length >= 1 && list.length <= MAX_MATCH : list.length <= editorPolicy.cap(MAX_MATCH)
    );
    return list.length ? { $and: list.map(row => condition(row, clock)) } : {};
  }
  let remaining = MAX_GROUP_CONDITIONS;
  function group(node, depth) {
    valid(
      remaining > 0 &&
        depth <= MAX_GROUP_DEPTH &&
        node &&
        (node.join === "and" || node.join === "or") &&
        Array.isArray(node.conditions) &&
        node.conditions.length > 0 &&
        node.conditions.length <= MAX_GROUP_CONDITIONS &&
        Object.keys(node).every(key => key === "join" || key === "conditions")
    );
    return {
      ["$" + node.join]: node.conditions.map(child => {
        if (child && Object.hasOwn(child, "join")) return group(child, depth + 1);
        valid(remaining-- > 0);
        return condition(child, clock);
      })
    };
  }
  return group(input, 0);
}
function settings(body) {
  bounded(body);
  const database = explorer.validateDatabase(body.database);
  const collection = documents.safeCollection(body.collection);
  return { database, collection, match: filter(body.conditions, { clock: body.clock }) };
}
async function query(body, connection = mongoose.connection, { actor, signal } = {}) {
  if (!actor) return readQueryPage(body, connection, actor, signal);
  const account = String(actor);
  const active = activeQueries.get(account) ?? 0;
  if (active >= MAX_ACTIVE_PER_ACCOUNT) {
    throw new AppError(429, "database_workbench.query_busy");
  }
  activeQueries.set(account, active + 1);
  try {
    return await readQueryPage(body, connection, actor, signal);
  } finally {
    const remaining = activeQueries.get(account) - 1;
    if (remaining) activeQueries.set(account, remaining);
    else activeQueries.delete(account);
  }
}

async function readQueryPage(body, connection, actor, signal) {
  signal?.throwIfAborted();
  const { database, collection, match } = settings(body);
  valid(body.pagination === undefined || body.pagination === "keyset");
  const encoded = typeof body.cursor === "string" && body.cursor.startsWith(queryPage.PREFIX);
  const { limit, offset } = explorer.page({ cursor: encoded ? undefined : body.cursor, limit: body.limit || 10 });
  const start = tablePresentation.offset(body, limit);
  const skip = start ?? offset;
  valid(limit <= MAX_PAGE && skip <= 100000);
  const options = queryOptions(body);
  const key = start === null && body.pagination === "keyset" && actor ? queryPage.cursorKey() : null;
  valid(!encoded || !!key);
  const id = documents.idFilter(body.q);
  const filter = Object.keys(id).length ? { $and: [match, id] } : match;
  const { col } = await documents.target({ database, collection }, connection);
  signal?.throwIfAborted();
  const seek = !!key && offset === 0 && (encoded || (await queryPage.supportsSeek(col, filter, options.sort, signal)));
  const context = seek ? queryPage.scope(database, collection, filter, options, actor, limit) : null;
  const after = encoded ? queryPage.parse(body.cursor, context, key) : null;
  const pageMatch = after
    ? { $and: [filter, { $expr: queryPage.seekExpression(options.sort, after.anchor) }] }
    : filter;
  const masked = maskedProjection(options);
  const reader = seek ? queryPage.keyReader(masked.options) : null;
  const cursor = queryCursor(col, pageMatch, {
    ...masked.options,
    raw: true,
    projection: reader?.projection || masked.options.projection,
    limit,
    offset: skip,
    signal
  });
  const items = [];
  let bytes = 2;
  let anchor;
  let nextCursor = null;
  for await (const raw of cursor) {
    if (items.length === limit) {
      if (start === null) {
        const nextOffset = (after?.offset ?? offset) + limit;
        nextCursor = (seek && queryPage.issue(anchor, nextOffset, context, key)) || String(nextOffset);
      }
      break;
    }
    const doc = documents.promoted(raw);
    anchor = reader?.anchor(doc);
    masked.clean(doc);
    const row = documents.row(raw, undefined, doc);
    const result = options.projection ? { ...row, editable: false, revision: null, readOnlyReason: "projection" } : row;
    bytes += Buffer.byteLength(JSON.stringify(result)) + Number(items.length > 0);
    if (bytes > MAX_RESULT_BYTES) throw new AppError(413, "database_workbench.query_too_large");
    items.push(result);
  }
  if (start === null) return { items, nextCursor };
  const total = await col.countDocuments(filter, { maxTimeMS: QUERY_MS, limit: 100000, signal });
  return { items, total, capped: total >= 100000 };
}
function queryOptions({ direction, sort, fields }) {
  valid(direction === undefined || (sort === undefined && (direction === 1 || direction === -1)));
  const order = sort === undefined ? { _id: direction ?? 1 } : keys(sort, { allowId: true });
  if (!Object.hasOwn(order, "_id")) order._id = Object.values(order).at(-1);
  if (fields === undefined) return { sort: order };
  valid(Array.isArray(fields) && fields.length >= 1 && fields.length <= 12);
  const paths = fields.map(field);
  valid(paths.every(name => !name.startsWith("_id.")));
  valid(
    paths.every((name, i) => !paths.some((other, j) => i !== j && (name === other || name.startsWith(other + "."))))
  );
  return { sort: order, projection: Object.fromEntries([...new Set(["_id", ...paths])].map(name => [name, 1])) };
}
// A projection containing value alone must still respect key/value secret masking.
// Fetch companion keys only inside the server and remove them before producing any result.
function maskedProjection(options) {
  const fields = Object.keys(options.projection || {});
  const parents = new Set();
  for (const field of fields) {
    const parts = field.split(".");
    parts.forEach((part, i) => {
      if (part !== "value") return;
      const path = parts.slice(0, i).join(".");
      const key = path ? path + ".key" : "key";
      if (!fields.some(f => f === key || f.startsWith(key + "."))) parents.add(path);
    });
  }
  const projection = { ...options.projection };
  for (const path of parents) projection[path ? path + ".key" : "key"] = 1;
  function remove(value, parts) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const child of value) remove(child, parts);
      return;
    }
    if (parts.length) return remove(value[parts[0]], parts.slice(1));
    if (SECRET.test(String(value.key || "")) && Object.hasOwn(value, "value")) value.value = "[REDACTED]";
    delete value.key;
  }
  return {
    options: parents.size ? { ...options, projection } : options,
    clean(doc) {
      for (const path of parents) remove(doc, path ? path.split(".") : []);
    }
  };
}
function queryCursor(
  col,
  match,
  { sort = { _id: 1 }, projection, offset = 0, limit = 10, maxTimeMS = QUERY_MS, signal, raw = false } = {}
) {
  return col.find(match, {
    ...(raw ? { promoteValues: false, bsonRegExp: true } : {}),
    maxTimeMS,
    allowDiskUse: false,
    sort,
    projection,
    skip: offset,
    limit: limit + 1,
    ...(signal ? { signal } : {})
  });
}
async function aggregate(body, connection = mongoose.connection) {
  const { database, collection, match } = settings(body);
  const { col } = await documents.target({ database, collection }, connection);
  valid(METRICS.has(body.metric));
  const groupBy = body.groupBy === "" || body.groupBy === undefined ? null : field(body.groupBy);
  const metricField = body.metric === "count" ? null : field(body.metricField);
  valid(!metricField || metricField !== "_id");
  const limit = Number(body.limit || 20);
  valid(Number.isInteger(limit) && limit >= 1 && limit <= 50);
  const group = { _id: groupBy ? "$" + groupBy : null, count: { $sum: 1 } };
  if (body.metric !== "count") group.value = { ["$" + body.metric]: "$" + metricField };
  const pipeline = [{ $match: match }, { $group: group }, { $sort: { count: -1, _id: 1 } }, { $limit: limit }];
  const rows = await col.aggregate(pipeline, { allowDiskUse: false, maxTimeMS: QUERY_MS }).toArray();
  return {
    items: rows.map(row => ({
      group: documents.mask(row._id),
      count: row.count,
      value: documents.mask(row.value === undefined ? null : row.value)
    }))
  };
}
function keys(value, { allowId = false } = {}) {
  valid(Array.isArray(value) && value.length >= 1 && value.length <= 3);
  const seen = new Set();
  const pairs = value.map(entry => {
    valid(
      entry &&
        typeof entry === "object" &&
        !Array.isArray(entry) &&
        Object.keys(entry).every(key => ["field", "direction"].includes(key))
    );
    const key = field(entry.field);
    valid((allowId || key !== "_id") && (entry.direction === 1 || entry.direction === -1) && !seen.has(key));
    seen.add(key);
    return [key, entry.direction];
  });
  return Object.fromEntries(pairs);
}
function generatedName(key) {
  return "db3_" + crypto.createHash("sha256").update(JSON.stringify(key)).digest("hex").slice(0, 18);
}
function managed(index) {
  return (
    typeof index?.name === "string" &&
    /^db3_[a-f0-9]{18}$/.test(index.name) &&
    index.key &&
    Object.values(index.key).every(direction => direction === 1 || direction === -1) &&
    generatedName(index.key) === index.name &&
    !index.unique &&
    !index.sparse &&
    !index.hidden &&
    !index.partialFilterExpression &&
    index.expireAfterSeconds === undefined
  );
}
function leadingKeys(prefix, key) {
  return (
    prefix.length <= key.length &&
    prefix.every(([field, direction], i) => field === key[i][0] && direction === key[i][1])
  );
}
async function previewIndex(input, connection = mongoose.connection) {
  const body = bounded(input);
  const key = keys(body.keys);
  const name = generatedName(key);
  if (body.database === undefined && body.collection === undefined) return { name };
  const target = await documents.target(body, connection);
  const { col, collection, name: database } = target;
  const [{ indexes: existing, revision }, count] = await Promise.all([
    indexPlan.inspect(target),
    col.estimatedDocumentCount({ maxTimeMS: QUERY_MS })
  ]);
  const entries = Object.entries(key);
  const matches = [];
  for (const index of existing) {
    const indexed = Object.entries(index.key || {});
    if (!indexed.length || !indexed.every(([, direction]) => direction === 1 || direction === -1)) continue;
    const same = entries.length === indexed.length && leadingKeys(entries, indexed);
    const relation = same
      ? "same_keys"
      : leadingKeys(indexed, entries)
        ? "existing_prefix"
        : leadingKeys(entries, indexed)
          ? "candidate_prefix"
          : null;
    if (relation)
      matches.push({
        name: index.name,
        relation,
        unique: !!index.unique,
        sparse: !!index.sparse,
        hidden: !!index.hidden,
        partial: !!index.partialFilterExpression,
        collation: index.collation?.locale ?? null,
        ttl: index.expireAfterSeconds !== undefined
      });
  }
  return {
    name,
    namespace: { database, collection },
    revision,
    fields: body.keys,
    estimatedDocuments: Number.isSafeInteger(count) && count >= 0 ? count : null,
    maximumDocuments: MAX_INDEX_DOCUMENTS,
    status:
      !editorPolicy.unlimited() && documents.protectedCollection(collection)
        ? "protected"
        : existing.some(index => index.name === name)
          ? "already_exists"
          : !Number.isSafeInteger(count) || count < 0
            ? "unavailable"
            : count > MAX_INDEX_DOCUMENTS
              ? "size_limit"
              : "ready",
    matches: matches.slice(0, 20),
    truncated: matches.length > 20
  };
}
async function indexes(query, connection = mongoose.connection) {
  const target = await documents.target(query, connection);
  const { db, collection } = target;
  const [{ indexes: result, revision }, stats] = await Promise.all([
    indexPlan.inspect(target),
    db.command({ collStats: collection, scale: 1, maxTimeMS: QUERY_MS }).catch(() => null)
  ]);
  return {
    items: result.slice(0, 100).map(index => ({
      name: index.name,
      fields: Object.entries(index.key || {}).map(([name, direction]) => ({ field: name, direction })),
      unique: !!index.unique,
      sparse: !!index.sparse,
      expires: index.expireAfterSeconds ?? null,
      partial: !!index.partialFilterExpression,
      hidden: !!index.hidden,
      collation: index.collation?.locale ?? null,
      sizeBytes: Number.isSafeInteger(stats?.indexSizes?.[index.name]) ? stats.indexSizes[index.name] : null,
      revision,
      managed: managed(index)
    })),
    labConfigured: !!process.env.DATABASE_INDEX_LAB_URI,
    truncated: result.length > 100
  };
}
async function log(req, operation, name, collection, index, status, revision) {
  return Audit.create({
    actor: req.user._id,
    requestId: String(req.id || "").slice(0, 160),
    action: "database.index_" + operation + "_requested",
    resource: "database",
    target: name + "." + collection,
    metadata: { index, status, revision }
  });
}
async function modify(req, operation, connection = mongoose.connection) {
  const body = bounded(req.body || {});
  valid(req.user?._id, 403);
  valid(["create", "drop"].includes(operation));
  const target = await documents.target(body, connection, true);
  const { name, collection, col } = target;
  const before = await indexPlan.inspect(target);
  indexPlan.assertRevision(body.revision, before);
  const indexesBefore = before.indexes;
  let index,
    specification = null;
  if (operation === "create") {
    specification = keys(body.keys);
    index = generatedName(specification);
    valid(!indexesBefore.some(entry => entry.name === index), 409);
    // Never create unique, sparse or TTL indexes from DB3: these can reject writes or erase data.
    const count = await col.estimatedDocumentCount({ maxTimeMS: QUERY_MS });
    valid(Number.isSafeInteger(count) && count >= 0 && count <= MAX_INDEX_DOCUMENTS, 403);
  } else {
    index = body.name;
    valid(typeof index === "string" && /^db3_[a-f0-9]{18}$/.test(index));
    const existing = indexesBefore.find(item => item.name === index);
    valid(managed(existing), 403);
  }
  valid(body.confirm === index);
  const record = await log(req, operation, name, collection, index, "requested", before.revision);
  try {
    if (operation === "create")
      await col.createIndex(specification, { name: index, unique: false, maxTimeMS: QUERY_MS });
    else await col.dropIndex(index, { maxTimeMS: QUERY_MS });
  } catch (error) {
    await Audit.updateOne({ _id: record._id }, { $set: { "metadata.status": "failed" } }).catch(() => {});
    throw error;
  }
  // Acknowledgement alone is insufficient. Never undo a concurrent operator's changes.
  const after = await indexPlan.inspect(target).catch(() => null);
  const verified = !!after && indexPlan.matches(before, after, operation, index, specification);
  const status = verified ? "completed" : "review_required";
  const update = await Audit.updateOne(
    { _id: record._id },
    {
      $set: {
        "metadata.status": status,
        "metadata.verified": verified,
        "metadata.resultRevision": after?.revision || null
      }
    }
  ).catch(() => null);
  return { name: index, auditRecorded: update?.matchedCount === 1, status, verified };
}
module.exports = {
  filter,
  settings,
  field,
  typed,
  keys,
  generatedName,
  managed,
  query,
  queryOptions,
  maskedProjection,
  queryCursor,
  aggregate,
  indexes,
  previewIndex,
  modify
};
