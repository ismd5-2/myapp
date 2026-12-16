"use strict";
const { serialize, Long, Decimal128, Double, Int32 } = require("bson");
const documents = require("./databaseDocuments");
const policy = require("./adminEditorPolicy");
const parts = require("./databaseTransferParts");
const { check } = require("./databaseJobs");
const { hash } = require("./databaseStreamCodecs");
const RAW = { promoteValues: false, bsonRegExp: true, maxTimeMS: 5000 };
const digest = doc => hash(serialize(doc));

async function target(user, scope) {
  const { db, col, collection } = await policy.run(user, () => documents.target(scope, undefined, true));
  const [info] = await db.listCollections({ name: collection }, { maxTimeMS: 2500 }).toArray();
  check(info?.type === "collection" && !info.options?.capped && !info.options?.timeseries, 409);
  const indexes = (await col.listIndexes({ maxTimeMS: 2500 }).toArray())
    .filter(idx => idx.unique || idx.name === "_id_")
    .sort((a, b) => a.name.localeCompare(b.name));
  check(
    indexes.length > 0 &&
      indexes.length <= 16 &&
      indexes.every(
        index =>
          (!index.collation || index.collation.locale === "simple") &&
          Object.values(index.key).every(v => v === 1 || v === -1)
      ),
    409
  );
  const validator =
    info.options?.validationLevel === "off" || info.options?.validationAction === "warn"
      ? null
      : info.options?.validator;
  const signature = digest({ uuid: info.info.uuid, options: info.options, indexes });
  return { db, col, validator, indexes, signature };
}
async function matching(db, docs, match, session) {
  const values = new Set();
  if (!docs.length) return values;
  const cursor = db.aggregate([{ $documents: { $literal: docs } }, { $match: match }], { ...RAW, session });
  for await (const doc of cursor) values.add(digest(doc));
  return values;
}
function read(doc, path) {
  let value = doc;
  for (const part of path.split(".")) {
    if (Array.isArray(value)) throw Error("multikey");
    value = value && Object.hasOwn(value, part) ? value[part] : undefined;
  }
  if (Array.isArray(value)) throw Error("multikey");
  return value;
}
// Numeric BSON types compare by numeric value in a unique index.
function canonical(v) {
  if (
    typeof v === "number" ||
    v instanceof Long ||
    v instanceof Int32 ||
    v instanceof Double ||
    v instanceof Decimal128
  ) {
    const text = String(v).toLowerCase();
    const match = /^(-?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/.exec(text);
    if (!match) return text;
    const digits = (match[2] + (match[3] || "")).replace(/^0+/, "");
    if (!digits) return "0";
    const mantissa = digits.replace(/0+$/, "");
    const power = Number(match[4] || 0) - (match[3]?.length || 0) + digits.length - mantissa.length;
    return match[1] + mantissa + "e" + power;
  }
  return { bson: v ?? null };
}
function indexEntry(doc, index) {
  const fields = Object.keys(index.key);
  const values = fields.map(field => read(doc, field));
  if (index.sparse && values.every(value => value === undefined)) return null;
  const selector = Object.fromEntries(fields.map((field, i) => [field, { $eq: values[i] ?? null }]));
  const key = digest({ index: index.name, values: values.map(canonical) });
  return { key, selector };
}
async function verifyRows(job, rows, scope, session, scan) {
  const { db, col, validator, indexes } = scope;
  const candidates = rows.filter(row => !row.error);
  if (validator && Object.keys(validator).length) {
    const invalid = await matching(
      db,
      candidates.map(row => row.doc),
      { $nor: [validator] },
      session
    );
    for (const row of candidates) if (invalid.has(digest(row.doc))) row.error = "validator";
  }
  const entries = new Map(candidates.map(row => [row, []]));
  for (const index of indexes) {
    const active = candidates.filter(r => !r.error);
    if (!active.length) break;
    const eligible = index.partialFilterExpression
      ? await matching(
          db,
          active.map(row => row.doc),
          index.partialFilterExpression,
          session
        )
      : null;
    const selectors = [];
    const reason = index.name === "_id_" ? "duplicate_id" : "unique";
    for (const row of active) {
      if (eligible && !eligible.has(digest(row.doc))) continue;
      let entry;
      try {
        entry = indexEntry(row.doc, index);
      } catch {
        row.error = "multikey";
        continue;
      }
      if (!entry) continue;
      entries.get(row).push({ key: entry.key, reason });
      selectors.push(entry.selector);
    }
    if (!selectors.length) continue;
    const fields = Object.keys(index.key);
    const match =
      fields.length === 1
        ? { [fields[0]]: { $in: selectors.map(selector => selector[fields[0]].$eq) } }
        : { $or: selectors };
    const query = index.partialFilterExpression ? { $and: [match, index.partialFilterExpression] } : match;
    const existing = new Set();
    const projection = Object.fromEntries(fields.map(f => [f, 1]));
    for await (const doc of col.find(query, { ...RAW, session, projection })) {
      try {
        const entry = indexEntry(doc, index);
        if (entry) existing.add(entry.key);
      } catch {
        check(false, 409);
      }
    }
    for (const row of active) if (entries.get(row).some(entry => existing.has(entry.key))) row.error = reason;
  }
  const seen = scan
    ? await parts.priorKeys(
        job,
        [...entries.values()].flat().map(entry => entry.key),
        session
      )
    : new Set();
  const keys = [];
  for (const row of candidates) {
    if (row.error) continue;
    const list = entries.get(row);
    const duplicate = list.find(entry => seen.has(entry.key));
    if (duplicate) {
      row.error = duplicate.reason;
      continue;
    }
    for (const entry of list) {
      seen.add(entry.key);
      keys.push(entry.key);
    }
  }
  return keys;
}
async function insert(rows, scope, session) {
  const accepted = rows.filter(row => !row.error);
  if (!accepted.length) return;
  await scope.col.insertMany(
    accepted.map(row => row.doc),
    { ordered: true, session }
  );
  const ids = accepted.map(row => row.doc._id);
  const readback = new Set();
  for await (const doc of scope.col.find({ _id: { $in: ids } }, { ...RAW, session })) readback.add(digest(doc));
  check(readback.size === accepted.length && accepted.every(row => readback.has(digest(row.doc))), 409);
}
module.exports = { target, verifyRows, insert, digest, RAW };
