"use strict";

const mongoose = require("mongoose");
const crypto = require("node:crypto");
const { ObjectId } = require("bson");
const AppError = require("./appError");
const documents = require("./databaseDocuments");
const explorer = require("./databaseExplorer");
const Audit = require("../models/AuditLog");

const QUERY_MS = 2000;
const editorPolicy = require("./adminEditorPolicy");
const MAX_MATCH = 4;
const MAX_PAGE = 20;
const MAX_BYTES = 8192;
const OPS = new Set(["eq", "ne", "gt", "gte", "lt", "lte", "in", "exists", "prefix"]);
const TYPES = new Set(["string", "number", "boolean", "objectId", "date"]);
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
  valid(typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value));
  const dt = new Date(value);
  valid(!Number.isNaN(dt.getTime()) && dt.toISOString().startsWith(value.slice(0, 19)));
  return dt;
}
function filter(input) {
  if (input === undefined) return {};
  valid(Array.isArray(input) && input.length <= editorPolicy.cap(MAX_MATCH));
  const clauses = input.map(row => {
    valid(
      row &&
        typeof row === "object" &&
        !Array.isArray(row) &&
        Object.keys(row).every(key => ["field", "op", "type", "value"].includes(key))
    );
    const key = field(row.field);
    valid(OPS.has(row.op) && TYPES.has(row.type));
    const op = row.op;
    if (op === "exists") {
      valid(row.type === "boolean" && typeof row.value === "boolean");
      return { [key]: { $exists: row.value } };
    }
    if (op === "prefix") {
      valid(row.type === "string" && typeof row.value === "string" && row.value.length > 0 && row.value.length <= 40);
      return { [key]: { $regex: "^" + row.value.replace(/[^a-zA-Z0-9_ -]/g, "\\$&") } };
    }
    if (op === "in") {
      valid(Array.isArray(row.value) && row.value.length >= 1 && row.value.length <= editorPolicy.cap(10));
      return { [key]: { $in: row.value.map(item => typed(row.type, item)) } };
    }
    const value = typed(row.type, row.value);
    return { [key]: op === "eq" ? value : { ["$" + op]: value } };
  });
  return clauses.length ? { $and: clauses } : {};
}
function settings(body) {
  bounded(body);
  const database = explorer.validateDatabase(body.database);
  const collection = documents.safeCollection(body.collection);
  return { database, collection, match: filter(body.conditions) };
}
async function query(body, connection = mongoose.connection) {
  const { database, collection, match } = settings(body);
  const { col } = await documents.target({ database, collection }, connection);
  const { limit, offset } = explorer.page({ cursor: body.cursor, limit: body.limit || 10 });
  valid(limit <= MAX_PAGE && offset <= 100000);
  const docs = await queryCursor(col, match, { direction: body.direction, limit, offset }).toArray();
  const items = docs.slice(0, limit).map(item => documents.row(item));
  return { items, nextCursor: docs.length > limit ? String(offset + limit) : null };
}
function queryCursor(col, match, { direction = 1, offset = 0, limit = 10, maxTimeMS = QUERY_MS } = {}) {
  valid(direction === 1 || direction === -1);
  return col.find(match, { maxTimeMS, sort: { _id: direction }, skip: offset, limit: limit + 1 });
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
function keys(value) {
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
    valid(key !== "_id" && (entry.direction === 1 || entry.direction === -1) && !seen.has(key));
    seen.add(key);
    return [key, entry.direction];
  });
  return Object.fromEntries(pairs);
}
function generatedName(key) {
  return "db3_" + crypto.createHash("sha256").update(JSON.stringify(key)).digest("hex").slice(0, 18);
}
async function indexes(query, connection = mongoose.connection) {
  const { col } = await documents.target(query, connection);
  const result = await col.listIndexes({ maxTimeMS: QUERY_MS }).toArray();
  return {
    items: result.slice(0, 100).map(index => ({
      name: index.name,
      fields: Object.entries(index.key || {}).map(([name, direction]) => ({ field: name, direction })),
      unique: !!index.unique,
      sparse: !!index.sparse,
      expires: index.expireAfterSeconds ?? null,
      managed: typeof index.name === "string" && index.name.startsWith("db3_")
    })),
    truncated: result.length > 100
  };
}
async function log(req, operation, name, collection, index, status) {
  return Audit.create({
    actor: req.user._id,
    requestId: String(req.id || "").slice(0, 160),
    action: "database.index_" + operation + "_requested",
    resource: "database",
    target: name + "." + collection,
    metadata: { index, status }
  });
}
async function modify(req, operation, connection = mongoose.connection) {
  const body = bounded(req.body || {});
  valid(req.user?._id, 403);
  valid(["create", "drop"].includes(operation));
  const { name, collection, col } = await documents.target(body, connection, true);
  const indexesBefore = await col.listIndexes({ maxTimeMS: QUERY_MS }).toArray();
  let index,
    specification = null;
  if (operation === "create") {
    specification = keys(body.keys);
    index = generatedName(specification);
    valid(!indexesBefore.some(entry => entry.name === index), 409);
    // Never create unique, sparse or TTL indexes from DB3: these can reject writes or erase data.
    const count = await col.estimatedDocumentCount({ maxTimeMS: QUERY_MS });
    valid(count <= 100000, 403);
  } else {
    index = body.name;
    valid(typeof index === "string" && /^db3_[a-f0-9]{18}$/.test(index));
    const existing = indexesBefore.find(item => item.name === index);
    valid(
      existing &&
        index !== "_id_" &&
        !existing.unique &&
        !existing.sparse &&
        !existing.partialFilterExpression &&
        existing.expireAfterSeconds === undefined &&
        generatedName(existing.key) === index,
      403
    );
  }
  valid(body.confirm === index);
  const record = await log(req, operation, name, collection, index, "requested");
  try {
    if (operation === "create")
      await col.createIndex(specification, { name: index, unique: false, maxTimeMS: QUERY_MS });
    else await col.dropIndex(index, { maxTimeMS: QUERY_MS });
  } catch (error) {
    await Audit.updateOne({ _id: record._id }, { $set: { "metadata.status": "failed" } }).catch(() => {});
    throw error;
  }
  // Audit "requested" is retained even if marking the completed state fails.
  const update = await Audit.updateOne({ _id: record._id }, { $set: { "metadata.status": "completed" } }).catch(
    () => null
  );
  return { name: index, auditRecorded: !!update, status: "completed" };
}
module.exports = { filter, field, typed, keys, generatedName, query, queryCursor, aggregate, indexes, modify };
