"use strict";
const mongoose = require("mongoose");
const crypto = require("node:crypto");
const { EJSON, BSONValue } = require("bson");
const AppError = require("./appError");
const documents = require("./databaseDocuments");
const explorer = require("./databaseExplorer");
const permissions = require("./permissionEngine");
const audit = require("./audit");
const Audit = require("../models/AuditLog");
const Preview = require("../models/DatabaseTransferPreview");
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_DOCUMENTS = 20000;
const MAX_COLLECTIONS = 500;
const FORMAT = "database-transfer.v1";
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
function fail(status = 400, key = "errors.validation") {
  throw new AppError(status, key);
}
function authorize(req, action) {
  if (!permissions.can(req.user, "database." + action)) fail(403, "errors.forbidden");
}
function field(name) {
  if (
    typeof name !== "string" ||
    !name ||
    name.length > 120 ||
    /[.$\x00]/.test(name) ||
    ["__proto__", "constructor", "prototype"].includes(name)
  )
    fail();
  return name;
}
function project(doc, fields) {
  if (fields === null) return doc;
  if (!Array.isArray(fields) || !fields.length || fields.length > 500 || new Set(fields).size !== fields.length) fail();
  const out = Object.create(null);
  for (const name of fields) {
    field(name);
    if (own(doc, name)) out[name] = doc[name];
  }
  return out;
}
function validateValue(value, depth = 0) {
  if (depth > 30) fail();
  if (!value || typeof value !== "object" || value instanceof Date || value instanceof BSONValue) return;
  if (Array.isArray(value)) {
    for (const item of value) validateValue(item, depth + 1);
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    field(key);
    validateValue(child, depth + 1);
  }
}
function plan(body) {
  if (!body || typeof body !== "object") fail();
  if (Buffer.byteLength(JSON.stringify(body)) > MAX_BYTES) fail(413, "database_transfer.too_large");
  const database = explorer.validateDatabase(body.database);
  const bundle = body.bundle;
  if (
    !bundle ||
    bundle.format !== FORMAT ||
    !Array.isArray(bundle.collections) ||
    !bundle.collections.length ||
    bundle.collections.length > MAX_COLLECTIONS
  )
    fail();
  if (!body.selection || typeof body.selection !== "object" || Array.isArray(body.selection)) fail();
  const names = new Set();
  let count = 0;
  const collections = [];
  for (const item of bundle.collections) {
    if (!item || typeof item !== "object" || Array.isArray(item)) fail();
    const name = documents.safeCollection(item.name);
    if (names.has(name) || name === "databasetransferpreviews") fail();
    names.add(name);
    if (!Array.isArray(item.documents)) fail();
    count += item.documents.length;
    if (count > MAX_DOCUMENTS) fail(413, "database_transfer.too_large");
    if (!own(body.selection, name)) continue;
    documents.safeCollection(name, true);
    const fields = body.selection[name];
    const rows = item.documents.map(raw => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail();
      let doc;
      try {
        doc = EJSON.deserialize(project(raw, fields), { relaxed: false });
      } catch {
        fail();
      }
      if (!doc || typeof doc !== "object" || Array.isArray(doc) || doc instanceof BSONValue || doc instanceof Date)
        fail();
      validateValue(doc);
      if (!Object.keys(doc).length) fail();
      return doc;
    });
    collections.push({ name, documents: rows });
  }
  if (!collections.length || Object.keys(body.selection).some(name => !names.has(name))) fail();
  const digest = crypto
    .createHash("sha256")
    .update(JSON.stringify({ database, collections: EJSON.serialize(collections, { relaxed: false }) }))
    .digest("hex");
  return { database, collections, digest, count: collections.reduce((sum, item) => sum + item.documents.length, 0) };
}
async function databaseTarget(database, connection) {
  explorer.validateDatabase(database);
  if (!(await explorer.available(connection)).items.some(item => item.name === database)) fail(403, "errors.forbidden");
  return connection.getClient().db(database);
}
async function catalog(req, connection = mongoose.connection) {
  authorize(req, "export");
  const db = await databaseTarget(req.query.database, connection);
  const names = (await db.listCollections({}, { nameOnly: true, maxTimeMS: 2500 }).toArray()).filter(
    item =>
      !explorer.privateCollection(item.name) &&
      item.type !== "view" &&
      !item.name.startsWith("system.") &&
      item.name !== "databasetransferpreviews"
  );
  if (names.length > MAX_COLLECTIONS) fail(413, "database_transfer.too_large");
  const collections = [];
  for (const { name } of names) {
    documents.safeCollection(name);
    const cursor = db.collection(name).find({}, { maxTimeMS: 2500 }).limit(100);
    const fields = new Set();
    try {
      for await (const doc of cursor)
        for (const key of Object.keys(doc)) {
          try {
            fields.add(field(key));
          } catch {
            /* All-fields export retains uncommon names. */
          }
        }
    } finally {
      await cursor.close();
    }
    collections.push({ name, fields: [...fields].sort(), sampled: true });
  }
  return { collections, maxBytes: MAX_BYTES, maxDocuments: MAX_DOCUMENTS };
}
async function exportBundle(req, connection = mongoose.connection, report = async () => {}) {
  authorize(req, "export");
  const { database, selection } = req.body || {};
  if (
    !selection ||
    typeof selection !== "object" ||
    Array.isArray(selection) ||
    !Object.keys(selection).length ||
    Object.keys(selection).length > MAX_COLLECTIONS
  )
    fail();
  if (Buffer.byteLength(JSON.stringify(req.body)) > 65536) fail(413);
  await databaseTarget(database, connection);
  const targets = [];
  for (const [name, fields] of Object.entries(selection)) {
    if (name === "databasetransferpreviews") fail();
    project({}, fields);
    targets.push(await documents.target({ database, collection: name }, connection));
  }
  const session = await connection.startSession();
  let bundle;
  try {
    await session.withTransaction(
      async () => {
        bundle = { format: FORMAT, database, exportedAt: new Date().toISOString(), collections: [] };
        let count = 0,
          bytes = 0;
        const progress = { total: targets.length, unit: "items", stage: "database_exporting" };
        await report({ ...progress, completed: 0 });
        for (const target of targets) {
          const rows = [];
          const cursor = target.col
            .find({}, { session, maxTimeMS: 10000, promoteValues: false })
            .limit(MAX_DOCUMENTS + 1);
          try {
            for await (const doc of cursor) {
              const row = EJSON.serialize(project(doc, selection[target.collection]), { relaxed: false });
              bytes += Buffer.byteLength(JSON.stringify(row));
              if (++count > MAX_DOCUMENTS || bytes > MAX_BYTES - 65536) fail(413, "database_transfer.too_large");
              rows.push(row);
            }
          } finally {
            await cursor.close();
          }
          bundle.collections.push({ name: target.collection, documents: rows });
          await report({ ...progress, completed: bundle.collections.length });
        }
        if (Buffer.byteLength(JSON.stringify(bundle)) > MAX_BYTES - 16384) fail(413, "database_transfer.too_large");
        await Audit.create(
          [
            {
              actor: req.user._id,
              action: "database.export",
              resource: "database",
              target: database,
              metadata: { collections: targets.length, documents: count }
            }
          ],
          { session }
        );
      },
      { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, maxCommitTimeMS: 10000 }
    );
    await report({ stage: "finalizing" });
    return bundle;
  } finally {
    await session.endSession();
  }
}
async function importTarget(database, name, connection) {
  documents.safeCollection(name, true);
  const db = await databaseTarget(database, connection);
  const rows = await db.listCollections({ name }, { nameOnly: true, maxTimeMS: 2500 }).toArray();
  if (rows.some(row => row.type === "view")) fail(403, "errors.forbidden");
  return { db, name, col: db.collection(name), exists: rows.length > 0 };
}
async function preview(req, connection = mongoose.connection) {
  authorize(req, "import");
  const selected = plan(req.body);
  await databaseTarget(selected.database, connection);
  const collections = [];
  let conflicts = 0;
  for (const item of selected.collections) {
    const target = await importTarget(selected.database, item.name, connection);
    const ids = item.documents.filter(doc => own(doc, "_id")).map(doc => doc._id);
    const duplicateIds = ids.length - new Set(ids.map(value => EJSON.stringify(value, { relaxed: false }))).size;
    const existing = ids.length ? await target.col.countDocuments({ _id: { $in: ids } }, { maxTimeMS: 2500 }) : 0;
    conflicts += duplicateIds + existing;
    collections.push({ name: item.name, documents: item.documents.length, conflicts: duplicateIds + existing });
  }
  if ((await Preview.countDocuments({ actor: req.user._id, expiresAt: { $gt: new Date() }, result: null })) >= 10)
    fail(429);
  await Preview.init();
  // Do not persist a usable preview unless its audit event has been written.
  // A failed audit must never leave an unaudited import receipt behind.
  if (
    !(await audit.record(req, {
      action: "database.import_preview",
      resource: "database",
      target: selected.database,
      metadata: { documents: selected.count, conflicts }
    }))
  )
    fail(503, "errors.service_unavailable");
  const record = await Preview.create({
    actor: req.user._id,
    digest: selected.digest,
    database: selected.database,
    expiresAt: new Date(Date.now() + 10 * 60000)
  });
  return { id: String(record._id), expiresAt: record.expiresAt, documents: selected.count, conflicts, collections };
}
async function apply(req, connection = mongoose.connection, report = async () => {}) {
  authorize(req, "import");
  const selected = plan(req.body);
  if (req.body.confirmDatabase !== selected.database || !/^[a-f0-9]{24}$/.test(req.body.previewId || "")) fail();
  await databaseTarget(selected.database, connection);
  const targets = [];
  for (const item of selected.collections) targets.push(await importTarget(selected.database, item.name, connection));
  const session = await connection.startSession();
  let result;
  try {
    await session.withTransaction(
      async () => {
        const record = await Preview.findOne({
          _id: req.body.previewId,
          actor: req.user._id,
          digest: selected.digest,
          database: selected.database,
          expiresAt: { $gt: new Date() }
        })
          .session(session)
          .lean();
        if (!record) fail(409, "database_transfer.preview_expired");
        if (record.result) {
          result = record.result;
          return;
        }
        result = { documents: selected.count, collections: selected.collections.length };
        await report({ stage: "database_importing" });
        await Preview.updateOne({ _id: record._id, result: null }, { $set: { result } }, { session });
        for (let i = 0; i < targets.length; i++) {
          const rows = selected.collections[i].documents;
          const target = targets[i];
          if (rows.length) await target.col.insertMany(rows, { session, ordered: true });
          else if (!target.exists) await target.db.createCollection(target.name, { session });
        }
        await Audit.create(
          [
            {
              actor: req.user._id,
              action: "database.import",
              resource: "database",
              target: selected.database,
              metadata: { ...result, previewId: String(record._id) }
            }
          ],
          { session }
        );
      },
      { readConcern: { level: "local" }, writeConcern: { w: "majority" }, maxCommitTimeMS: 10000 }
    );
    await report({ stage: "finalizing" });
    return result;
  } catch (error) {
    if (error.code === 11000 || error.code === 48) fail(409, "database_transfer.conflict");
    throw error;
  } finally {
    await session.endSession();
  }
}
module.exports = { catalog, exportBundle, preview, apply, plan, project, field, MAX_BYTES, MAX_DOCUMENTS, FORMAT };
