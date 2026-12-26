"use strict";

const tablePresentation = require("./tablePresentation");
const mongoose = require("mongoose");
const crypto = require("node:crypto");
const { EJSON, ObjectId, Decimal128, Double, Int32, Long, serialize, deserialize } = require("bson");
const AppError = require("./appError");
const explorer = require("./databaseExplorer");
const { sanitize } = require("./auditSanitizer");
const Revision = require("../models/DatabaseDocumentRevision");
const Audit = require("../models/AuditLog");
const logger = require("./logger");

const editorPolicy = require("./adminEditorPolicy");
const MAX_BYTES = 65536;
const MAX_LIMIT = 20;
const TIMEOUT_MS = 2500;
const RAW = { promoteValues: false, bsonRegExp: true };
const SENSITIVE =
  /(pass(word)?|token|secret|(?:api|access)[_-]?key|authorization|cookie|session|otp|credential|private[_-]?key)/i;
// Delegated operators use business services for core-owned collections; full Admin may edit directly.
const PROTECTED = new Set([
  "users",
  "permissionroles",
  "configs",
  "authsessions",
  "admintrusteddevices",
  "authtokens",
  "passkeys",
  "passkeychallenges",
  "loginapprovals",
  "loginflows",
  "socialidentities",
  "apikeys",
  "wallets",
  "wallettransactions",
  "walletdeposits",
  "commerceproducts",
  "commerceorders",
  "commerceentitlements",
  "commerceaddonpolicies",
  "affiliateaccounts",
  "affiliatecommissions",
  "affiliatepolicies",
  "databasedocumentrevisions",
  "auditlogs",
  "databaserestoreapprovals",
  "operationlocks",
  "coremigrations",
  "corejobs",
  "addonlocks",
  "addonlimitpolicies",
  "managedfiles",
  "addon_file-manager_managedupload",
  "managedfileblobs.files",
  "managedfileblobs.chunks"
]);
function protectedCollection(value) {
  const name = value.toLowerCase();
  return (
    PROTECTED.has(name) ||
    mongoose.modelNames().some(key => mongoose.model(key).collection.collectionName.toLowerCase() === name)
  );
}
let indexesReady = null;
function ensureSnapshotIndexes() {
  if (!indexesReady) {
    indexesReady = Revision.createIndexes().catch(error => {
      indexesReady = null;
      throw error;
    });
  }
  return indexesReady;
}

function fail(status = 400, key = "errors.validation") {
  throw new AppError(status, key);
}
function idString(id) {
  return EJSON.stringify(id, { relaxed: !(id instanceof Long && id._bsontype === "Long") });
}
function decodeId(text) {
  if (typeof text !== "string" || text.length > editorPolicy.cap(300)) fail();
  let id;
  try {
    const raw = JSON.parse(text);
    if (raw && typeof raw === "object" && Object.hasOwn(raw, "$numberLong")) {
      if (Object.keys(raw).length !== 1) fail();
      return exactLong(raw.$numberLong);
    }
    id = EJSON.deserialize(raw);
  } catch {
    fail();
  }
  if (
    !(id instanceof ObjectId) &&
    !(typeof id === "string" && id.length <= editorPolicy.cap(200)) &&
    !(typeof id === "number" && Number.isFinite(id))
  )
    fail();
  return id;
}
function version(doc) {
  return doc
    ? crypto
        .createHash("sha256")
        .update(EJSON.stringify(doc, { relaxed: false }))
        .digest("hex")
    : null;
}
function exactLong(value) {
  if (typeof value !== "string" || !/^-?(0|[1-9]\d{0,18})$/.test(value)) fail();
  const parsed = Long.fromString(value);
  if (parsed.toString() !== value) fail();
  return parsed;
}
function view(doc) {
  // Never pass a 64-bit integer through the relaxed EJSON number conversion.
  const json = JSON.stringify(doc, function (key, value) {
    const raw = this[key];
    if ((raw instanceof Long && raw._bsontype === "Long") || raw instanceof Decimal128)
      return EJSON.serialize(raw, { relaxed: false });
    return value;
  });
  return sanitize(JSON.parse(json), 0, { unlimited: editorPolicy.unlimited() });
}
function safeCollection(value, writing = false) {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 120 ||
    /[\x00$]/.test(value) ||
    value.startsWith("system.") ||
    ["__proto__", "constructor", "prototype"].includes(value)
  )
    fail();
  if (explorer.privateCollection(value)) fail(403, "errors.forbidden");
  if (writing && protectedCollection(value) && !editorPolicy.unlimited()) fail(403, "errors.forbidden");
  return value;
}
async function target(input, connection = mongoose.connection, writing = false) {
  const name = explorer.validateDatabase(input.database);
  const collection = safeCollection(input.collection, writing);
  const authorized = await explorer.available(connection);
  if (!authorized.items.some(item => item.name === name)) fail(403, "errors.forbidden");
  const db = connection.getClient().db(name);
  const rows = await db.listCollections({ name: collection }, { nameOnly: true, maxTimeMS: TIMEOUT_MS }).toArray();
  if (!rows.some(row => row.name === collection && row.type !== "view")) fail(404, "errors.not_found");
  return { db, name, collection, col: db.collection(collection), connection };
}
function payload(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail();
  const serialized = JSON.stringify(value);
  if (serialized.length > editorPolicy.cap(MAX_BYTES)) fail(413, "errors.validation");
  let parsed;
  try {
    parsed = EJSON.parse(serialized, { relaxed: false });
  } catch {
    fail();
  }
  const walk = (node, original, depth = 0) => {
    if (depth > editorPolicy.cap(15)) fail();
    // Ordinary JSON numbers remain numeric inputs for the scalar editor. Only
    // explicitly typed EJSON numbers retain the requested BSON storage type.
    if (typeof original === "number") return original;
    if (original && typeof original === "object" && Object.hasOwn(original, "$numberLong")) {
      if (Object.keys(original).length !== 1) fail();
      return exactLong(original.$numberLong);
    }
    if (!node || typeof node !== "object" || node instanceof Date || node._bsontype) return node;
    for (const [key, child] of Object.entries(node)) {
      if (
        ["__proto__", "constructor", "prototype"].includes(key) ||
        key.startsWith("$") ||
        key.includes(".") ||
        (SENSITIVE.test(key) && !editorPolicy.unlimited())
      )
        fail();
      node[key] = walk(child, original?.[key], depth + 1);
    }
    return node;
  };
  return walk(parsed, value);
}
function paths(input, allowEmpty = false) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail();
  const result = Object.create(null);
  for (const [path, value] of Object.entries(input)) {
    if (
      !path ||
      path.length > editorPolicy.cap(150) ||
      path
        .split(".")
        .some(
          part =>
            !/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(part) ||
            ["__proto__", "constructor", "prototype", "_id"].includes(part) ||
            (SENSITIVE.test(part) && !editorPolicy.unlimited())
        )
    )
      fail();
    result[path] = value;
  }
  if (!allowEmpty && !Object.keys(result).length) fail();
  return result;
}
function patchBody(body) {
  if (JSON.stringify(body).length > editorPolicy.cap(MAX_BYTES)) fail(413, "errors.validation");
  const set = paths(body.set || {}, true);
  const unsetList = body.unset || [];
  if (
    !Array.isArray(unsetList) ||
    unsetList.length > editorPolicy.cap(50) ||
    unsetList.some(x => typeof x !== "string")
  )
    fail();
  const unset = paths(Object.fromEntries(unsetList.map(x => [x, ""])), true);
  const names = [...Object.keys(set), ...Object.keys(unset)];
  if (
    !names.length ||
    names.length !== new Set(names).size ||
    names.some((name, i) =>
      names.some((other, j) => i !== j && (name.startsWith(other + ".") || other.startsWith(name + ".")))
    )
  )
    fail();
  return { set: Object.fromEntries(Object.entries(set).map(([key, value]) => [key, payloadValue(value)])), unset };
}
function payloadValue(value) {
  return payload({ value }).value;
}
// Offer direct edits only for losslessly displayed scalar fields. Complex values still use the patch editor.
function cellTypes(doc, publicDoc) {
  const types = Object.create(null);
  for (const [key, value] of Object.entries(publicDoc)) {
    if (
      !/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(key) ||
      ["_id", "__proto__", "constructor", "prototype"].includes(key) ||
      SENSITIVE.test(key)
    )
      continue;
    const raw = doc[key];
    if (key === "key" && SENSITIVE.test(String(raw))) continue;
    if (typeof value === "string" && value === raw && !value.includes("[REDACTED]")) types[key] = "text";
    else if (typeof raw === "boolean" && value === raw) types[key] = "boolean";
    else if (
      typeof raw === "number" &&
      value === raw &&
      Number.isFinite(raw) &&
      (!Number.isInteger(raw) || Number.isSafeInteger(raw))
    )
      types[key] = "number";
    else if (raw instanceof Date && Number.isFinite(raw.getTime()) && value === raw.toISOString()) types[key] = "date";
    else if (raw instanceof ObjectId && value === raw.toHexString()) types[key] = "objectId";
    else if (raw instanceof Long && raw._bsontype === "Long" && value?.$numberLong) types[key] = "long";
    else if (raw instanceof Decimal128 && value?.$numberDecimal) types[key] = "decimal128";
  }
  return types;
}
function scalarUpdate(original, value) {
  if (original instanceof Int32 && Number.isInteger(value) && value >= -2147483648 && value <= 2147483647)
    return new Int32(value);
  if (original instanceof Double && Number.isFinite(value)) return new Double(value);
  if (original instanceof Long && original._bsontype === "Long") {
    if (Number.isSafeInteger(value)) return Long.fromNumber(value);
    if (value instanceof Long && value._bsontype === "Long") return value;
  }
  if (typeof original === "string" && typeof value === "string") return value;
  if (typeof original === "boolean" && typeof value === "boolean") return value;
  if (original instanceof Date && value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (original instanceof ObjectId && value instanceof ObjectId) return value;
  if (original instanceof Decimal128 && value instanceof Decimal128) return value;
  fail();
}
function promoted(doc) {
  return doc ? deserialize(serialize(doc)) : null;
}
function row(raw, collection, doc = promoted(raw)) {
  const publicDoc = view(doc);
  return {
    id: idString(doc._id),
    revision: version(raw),
    document: publicDoc,
    ...(collection ? { cellTypes: cellTypes(doc, publicDoc) } : {}),
    bytes: Buffer.byteLength(EJSON.stringify(doc)),
    editable:
      (editorPolicy.unlimited() || !collection || !protectedCollection(collection)) &&
      Buffer.byteLength(EJSON.stringify(doc)) <= editorPolicy.cap(MAX_BYTES),
    readOnlyReason:
      !editorPolicy.unlimited() && collection && protectedCollection(collection)
        ? "protected"
        : Buffer.byteLength(EJSON.stringify(doc)) > editorPolicy.cap(MAX_BYTES)
          ? "size"
          : null
  };
}
function idFilter(text = "") {
  if (typeof text !== "string" || text.length > 100) fail();
  const value = text.trim();
  if (!value) return {};
  const ids = [value];
  if (/^[a-f0-9]{24}$/i.test(value)) ids.push(new ObjectId(value));
  else {
    try {
      const id = decodeId(value);
      if (id !== value) ids.push(id);
    } catch {
      // Bare strings are valid document IDs, even without EJSON quotation.
    }
  }
  return { _id: { $in: ids } };
}
async function list(query, connection) {
  const { col, collection } = await target(query, connection);
  const { limit, offset } = explorer.page({ limit: query.limit || "10", cursor: query.cursor });
  if (limit > MAX_LIMIT) fail();
  const start = tablePresentation.offset(query, limit);
  const filter = idFilter(query.q);
  const read = col.find(filter, {
    ...RAW,
    maxTimeMS: TIMEOUT_MS,
    sort: { _id: 1 },
    skip: start ?? offset,
    limit: start === null ? limit + 1 : limit
  });
  if (start !== null) {
    const [docs, total] = await Promise.all([read.toArray(), col.countDocuments(filter, { maxTimeMS: TIMEOUT_MS })]);
    return { items: docs.map(doc => row(doc, collection)), total };
  }
  const docs = await read.toArray();
  return {
    items: docs.slice(0, limit).map(doc => row(doc, collection)),
    nextCursor: docs.length > limit ? String(offset + limit) : null
  };
}
async function one(query, connection) {
  const { col, collection } = await target(query, connection);
  const doc = await col.findOne({ _id: decodeId(query.id) }, { ...RAW, maxTimeMS: TIMEOUT_MS });
  if (!doc) fail(404, "errors.not_found");
  return row(doc, collection);
}
function expectation(revision) {
  if (revision !== null && (typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision))) fail();
  return revision;
}
async function mutateInternal(req, action, connection, completeTransaction) {
  const body = req.body || {};
  const { name, collection, col } = await target(body, connection, true);
  if (!req.user?._id) fail(403, "errors.forbidden");
  const requestedId = action === "create" ? null : decodeId(body.id);
  const expected = action === "create" ? null : expectation(body.revision);
  const change = action === "update" ? patchBody(body) : null;
  const createDoc = action === "create" ? payload(body.document) : null;
  const cell = body.cell;
  if (
    cell !== undefined &&
    (!change ||
      typeof cell !== "string" ||
      cell.includes(".") ||
      Object.keys(change.set).length !== 1 ||
      !Object.hasOwn(change.set, cell) ||
      Object.keys(change.unset).length)
  )
    fail();
  if (createDoc && !("_id" in createDoc)) createDoc._id = new ObjectId();
  const id = createDoc ? createDoc._id : requestedId;
  if (createDoc) {
    decodeId(idString(id));
    paths(
      Object.fromEntries(
        Object.keys(createDoc)
          .filter(k => k !== "_id")
          .map(k => [k, true])
      ),
      true
    );
    if (Object.keys(createDoc).some(key => SENSITIVE.test(key) && !editorPolicy.unlimited())) fail();
  }
  let restoreData = null;
  if (action === "restore") {
    if (typeof body.backupId !== "string" || !/^[a-f0-9]{24}$/.test(body.backupId)) fail();
  }
  await ensureSnapshotIndexes();
  const session = await (connection || mongoose.connection).startSession();
  let outcome;
  try {
    await session.withTransaction(async () => {
      // Hash the original BSON types. Promote values only for the display and cell editor.
      const snapshot = await col.findOne(
        { _id: id },
        { session, maxTimeMS: TIMEOUT_MS, promoteValues: false, bsonRegExp: true }
      );
      const before = promoted(snapshot);
      if (action === "create" ? !!before : version(snapshot) !== expected) {
        const error = new AppError(409, "errors.conflict");
        error.revisionConflict = true;
        throw error;
      }
      if (action !== "create" && action !== "restore" && !before) fail(404, "errors.not_found");
      if (before && Buffer.byteLength(EJSON.stringify(before)) > editorPolicy.cap(MAX_BYTES))
        fail(413, "errors.validation");
      if (action === "restore") {
        const original = await Revision.collection.findOne(
          { _id: new ObjectId(body.backupId), expiresAt: { $gt: new Date() } },
          { session, promoteValues: false, bsonRegExp: true }
        );
        if (
          !original ||
          original.database !== name ||
          original.collectionName !== collection ||
          original.documentId !== idString(id) ||
          !original.before
        )
          fail(404, "errors.not_found");
        restoreData = original.before;
      }
      // The driver's default read promotes small Long and integral Double values to JS numbers.
      // Keep the original numeric storage type when only the displayed value is edited.
      let fields = change?.set;
      if (cell !== undefined) {
        if (!Object.hasOwn(cellTypes(before, view(before)), cell)) fail();
        fields = { [cell]: scalarUpdate(snapshot[cell], change.set[cell]) };
      }
      const backup = await Revision.create(
        [
          {
            database: name,
            collectionName: collection,
            documentId: idString(id),
            operation: action,
            before: snapshot || null,
            actor: req.user._id,
            expiresAt: new Date(Date.now() + 30 * 86400000)
          }
        ],
        { session }
      );
      if (action === "create") {
        await col.insertOne(createDoc, { session });
      } else if (action === "delete") {
        await col.deleteOne({ _id: id }, { session });
      } else if (action === "restore") {
        if (before) await col.replaceOne({ _id: id }, restoreData, { session });
        else await col.insertOne(restoreData, { session });
      } else {
        const update = {};
        if (Object.keys(fields).length) update.$set = fields;
        if (Object.keys(change.unset).length) update.$unset = change.unset;
        await col.updateOne({ _id: id }, update, { session });
      }
      const after =
        action === "delete" ? null : await col.findOne({ _id: id }, { ...RAW, session, maxTimeMS: TIMEOUT_MS });
      await Audit.create(
        [
          {
            actor: req.user._id,
            requestId: String(req.id || "").slice(0, 160),
            action: "database.document_" + action,
            resource: "database",
            target: name + "." + collection,
            metadata: {
              documentId: idString(id),
              backupId: String(backup[0]._id),
              beforeRevision: version(snapshot),
              afterRevision: version(after)
            }
          }
        ],
        { session }
      );
      outcome = { id: idString(id), revision: version(after), backupId: String(backup[0]._id), deleted: !after };
      if (completeTransaction) await completeTransaction(session, outcome);
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error?.hasErrorLabel?.("TransientTransactionError") || error?.code === 112 || error?.code === 11000) {
      fail(409, "errors.conflict");
    }
    throw error;
  } finally {
    await session.endSession();
  }
  if (editorPolicy.unlimited()) {
    try {
      if (collection.toLowerCase() === "users") {
        require("./user").remove(String(id));
        require("./realtime").invalidateUserSessions(String(id));
      }
      if (collection.toLowerCase() === "configs") await require("./config").load();
      if (collection.toLowerCase() === "addonlimitpolicies") {
        await require("./addons/limits").refresh();
        require("./realtime").emitLocalRoles(["admin", "moderator", "user"], "addons:limits-changed", {
          id: String(id)
        });
      }
    } catch (error) {
      // The transaction has committed. Report refresh failures without suggesting a retry of the write.
      logger.warn("database.document_refresh_failed", { collection, error });
      outcome.refreshPending = true;
    }
  }
  return outcome;
}
function mutate(req, action, connection = mongoose.connection, completeTransaction) {
  return editorPolicy.run(req.user, () => mutateInternal(req, action, connection, completeTransaction));
}
async function history(query, connection = mongoose.connection) {
  const { name, collection } = await target(query, connection);
  const id = idString(decodeId(query.id));
  const items = await Revision.find({
    database: name,
    collectionName: collection,
    documentId: id,
    expiresAt: { $gt: new Date() }
  })
    .sort({ createdAt: -1 })
    .limit(20)
    .select("_id operation createdAt actor")
    .lean();
  return { items };
}
async function recoverable(query, connection = mongoose.connection) {
  const { name, collection } = await target(query, connection);
  const { limit, offset } = explorer.page({ limit: query.limit || "10", cursor: query.cursor });
  if (limit > MAX_LIMIT) fail();
  const items = await Revision.find({
    database: name,
    collectionName: collection,
    operation: "delete",
    expiresAt: { $gt: new Date() },
    before: { $ne: null }
  })
    .sort({ createdAt: -1, _id: -1 })
    .skip(offset)
    .limit(limit + 1)
    .select("_id documentId createdAt")
    .lean();
  return { items: items.slice(0, limit), nextCursor: items.length > limit ? String(offset + limit) : null };
}
module.exports = {
  list,
  one,
  mutate,
  history,
  recoverable,
  safeCollection,
  protectedCollection,
  decodeId,
  idFilter,
  patchBody,
  version,
  target,
  promoted,
  row,
  mask: view
};
