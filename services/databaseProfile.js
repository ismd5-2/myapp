"use strict";
const mongoose = require("mongoose");
const { calculateObjectSize } = require("bson");
const documents = require("./databaseDocuments");
const permissions = require("./permissionEngine");
const advisor = require("./databaseAdvisor");
const workbench = require("./databaseWorkbench");
const Profile = require("../models/DatabaseProfileSample");
const AppError = require("./appError");

const MAX_FIELDS = 300,
  MAX_ELEMENTS = 50,
  MAX_VISITS = 8000,
  MAX_BYTES = 8 * 1024 * 1024;
const MAX_MS = 2000,
  RETENTION_MS = 30 * 86400000;
function permitted(path) {
  try {
    return !!workbench.field(path.replaceAll("[]", ""));
  } catch {
    return false;
  }
}
function bsonType(value) {
  if (value === null) return "Null";
  if (Array.isArray(value)) return "Array";
  if (value instanceof Date) return "Date";
  if (value instanceof RegExp) return "BSONRegExp";
  if (
    value &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) !== Object.prototype &&
    typeof value._bsontype === "string" &&
    /^[A-Za-z0-9]{1,24}$/.test(value._bsontype)
  )
    return value._bsontype;
  return (
    { string: "String", number: "Double", bigint: "Long", boolean: "Boolean", object: "Object" }[typeof value] ||
    "Other"
  );
}

// A path and each observed type count once per document, even for repeated array elements.
function accumulator() {
  const metrics = new Map();
  let sampled = 0,
    truncated = false;
  function add(doc) {
    const seen = new Map();
    let visits = 0;
    function visit(value, path, depth) {
      if (visits > MAX_VISITS || depth > 6) {
        truncated = true;
        return;
      }
      if (!metrics.has(path)) {
        if (metrics.size >= MAX_FIELDS) {
          truncated = true;
          return;
        }
        metrics.set(path, { path, present: 0, types: {} });
      }
      const info = metrics.get(path);
      const type = bsonType(value);
      if (!seen.has(path)) {
        seen.set(path, new Set());
        info.present++;
      }
      if (!seen.get(path).has(type)) {
        seen.get(path).add(type);
        info.types[type] = (info.types[type] || 0) + 1;
      }
      if (type === "Array") {
        if (value.length > MAX_ELEMENTS) truncated = true;
        for (const entry of value.slice(0, MAX_ELEMENTS)) {
          if (++visits > MAX_VISITS) {
            truncated = true;
            break;
          }
          visit(entry, path + "[]", depth + 1);
        }
      } else if (type === "Object") walk(value, path, depth + 1);
    }
    function walk(value, prefix, depth) {
      for (const field of Object.keys(value)) {
        if (++visits > MAX_VISITS) {
          truncated = true;
          break;
        }
        const path = prefix ? prefix + "." + field : field;
        if (field.includes(".") || field.includes("[") || !permitted(path)) continue;
        if (field === "value" && typeof value.key === "string" && advisor.sensitive(value.key)) continue;
        visit(value[field], path, depth);
      }
    }
    walk(doc, "", 1);
    sampled++;
  }
  function read() {
    return {
      sampled,
      truncated,
      fields: [...metrics.values()].map(info => ({
        ...info,
        nulls: info.types.Null || 0,
        missing: truncated ? null : sampled - info.present,
        percent: sampled ? Math.round((10000 * info.present) / sampled) / 100 : null
      }))
    };
  }
  return { add, read };
}
function modelFor(connection, name, collection) {
  if (connection.db.databaseName !== name) return null;
  return Object.values(connection.models).find(model => model.collection.collectionName === collection) || null;
}
function declarations(model) {
  const map = new Map();
  if (!model) return map;
  function addSchema(schema, prefix = "", depth = 0) {
    if (depth > 5) return;
    schema.eachPath((key, field) => {
      const path = prefix + key;
      if (!permitted(path) || map.size >= MAX_FIELDS) return;
      const type = field.instance;
      const nested = field.$embeddedSchemaType || field.caster;
      const ref = field.options?.ref || nested?.options?.ref;
      const relation = typeof ref === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(ref) ? ref : undefined;
      map.set(path, { expected: type, ref: relation });
      if (field.schema) addSchema(field.schema, path + (type === "Array" ? "[]." : "."), depth + 1);
      else if (type === "Array" && nested?.instance) map.set(path + "[]", { expected: nested.instance, ref: relation });
    });
  }
  addSchema(model.schema);
  return map;
}
function mismatches(info, expected) {
  if (!expected || ["Mixed", "Map"].includes(expected)) return [];
  const allowed = {
    Number: ["Double", "Int32", "Long"],
    BigInt: ["Long"],
    ObjectID: ["ObjectId"],
    Embedded: ["Object"],
    Buffer: ["Binary"],
    UUID: ["Binary"]
  }[expected] || [expected];
  return Object.keys(info.types).filter(type => type !== "Null" && !allowed.includes(type));
}
function compare(current, previous, model, indexes) {
  const known = declarations(model);
  const byPath = new Map(current.fields.map(row => [row.path, row]));
  const prior = new Map((previous?.fields || []).map(row => [row.path, row]));
  const result = [];
  for (const path of new Set([...byPath.keys(), ...known.keys(), ...prior.keys()])) {
    const entry = byPath.get(path);
    const before = prior.get(path);
    const declaration = known.get(path) || {};
    const item = entry || {
      path,
      present: 0,
      percent: 0,
      types: {},
      nulls: 0,
      missing: current.truncated ? null : current.sampled
    };
    const indexedBy = indexes
      .filter(index => index.fields.some(k => k.field === path.replaceAll("[]", "")))
      .map(index => index.name);
    const types = row => Object.keys(row.types).sort().join(",");
    let difference;
    if (previous && entry && before) {
      if (types(item) !== types(before)) difference = "type_changed";
      else if (item.percent !== before.percent || item.nulls * previous.sampled !== before.nulls * current.sampled)
        difference = "frequency_changed";
    } else if (previous && entry && !previous.truncated) difference = "new_path";
    else if (before && !entry && !current.truncated) difference = "absent";
    result.push({
      ...item,
      ...declaration,
      indexedBy,
      mismatch: mismatches(item, declaration.expected),
      difference,
      previous: before ? { types: before.types, percent: before.percent, nulls: before.nulls } : undefined
    });
  }
  return result;
}
async function readSample(col, limit, signal) {
  const scan = accumulator();
  let bytes = 0,
    count = 0,
    reason = "complete";
  const start = Date.now();
  const cursor = col.find(
    {},
    {
      sort: { _id: 1 },
      limit: limit + 1,
      batchSize: 20,
      maxTimeMS: MAX_MS,
      promoteValues: false,
      bsonRegExp: true,
      signal
    }
  );
  try {
    for await (const doc of cursor) {
      signal?.throwIfAborted();
      if (count >= limit) {
        reason = "limit";
        break;
      }
      if (Date.now() - start >= MAX_MS) {
        reason = "timeout";
        break;
      }
      bytes += calculateObjectSize(doc);
      if (bytes > MAX_BYTES) {
        reason = "bytes";
        break;
      }
      scan.add(doc);
      count++;
    }
  } catch (error) {
    if (error.code === 50 && !signal?.aborted) reason = "timeout";
    else if (error.code === 13 && count) reason = "permission";
    else throw error;
  } finally {
    await cursor.close();
  }
  return { ...scan.read(), reason, limit, elapsedMs: Date.now() - start };
}
async function scope(user, input, connection) {
  if (!permissions.can(user, "database.documents.read")) throw new AppError(403, "errors.forbidden");
  return documents.target(input, connection);
}
async function history(user, input, connection = mongoose.connection) {
  const { name, collection } = await scope(user, input, connection);
  const items = await Profile.find({ database: name, collectionName: collection, expiresAt: { $gt: new Date() } })
    .sort({ measuredAt: -1 })
    .limit(20)
    .select("measuredAt summary.sampled summary.reason")
    .lean();
  return { items };
}
async function sample(user, input, connection = mongoose.connection, signal) {
  const { name, collection, col } = await scope(user, input, connection);
  const limit = input.limit ?? 100;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new AppError(400, "errors.validation");
  const lookup = { database: name, collectionName: collection };
  let previous = null;
  if (input.previousId !== undefined) {
    if (typeof input.previousId !== "string" || !/^[a-f0-9]{24}$/.test(input.previousId))
      throw new AppError(400, "errors.validation");
    previous = await Profile.findOne({ ...lookup, _id: input.previousId, expiresAt: { $gt: new Date() } }).lean();
    if (!previous) throw new AppError(404, "errors.not_found");
  }
  const measuredAt = new Date();
  const summary = await readSample(col, limit, signal);
  const model = modelFor(connection, name, collection);
  let indexes = [],
    indexStatus = "restricted";
  if (permissions.can(user, "database.index.read")) {
    try {
      const rows = await col.listIndexes({ maxTimeMS: MAX_MS, signal }).toArray();
      indexes = rows.slice(0, 64).map(index => ({
        ...advisor.safeIndex(index),
        fields: Object.entries(index.key || {})
          .filter(([key]) => permitted(key))
          .map(([field, direction]) => ({ field, direction }))
      }));
      indexStatus = rows.length > 64 ? "limit" : "available";
    } catch (error) {
      if (![13, 50, 115].includes(error.code) || signal?.aborted) throw error;
      indexStatus = "unavailable";
    }
  }
  signal?.throwIfAborted();
  const saved = await Profile.create({
    ...lookup,
    measuredAt,
    summary,
    expiresAt: new Date(+measuredAt + RETENTION_MS)
  });
  return {
    ...summary,
    id: String(saved._id),
    measuredAt,
    model: model?.modelName,
    indexStatus,
    indexes,
    previousAt: previous?.measuredAt,
    previousSampled: previous?.summary.sampled,
    fields: compare(summary, previous?.summary, model, indexes)
  };
}
module.exports = { sample, history, readSample, accumulator, compare, bsonType };
