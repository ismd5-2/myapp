"use strict";

const tablePresentation = require("./tablePresentation");
const mongoose = require("mongoose");
const crypto = require("node:crypto");
const { EJSON, ObjectId } = require("bson");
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
  return EJSON.stringify(id);
}
function decodeId(text) {
  if (typeof text !== "string" || text.length > editorPolicy.cap(300)) fail();
  let id;
  try {
    id = EJSON.parse(text);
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
function view(doc) {
  return sanitize(EJSON.parse(EJSON.stringify(doc)), 0, { unlimited: editorPolicy.unlimited() });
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
    parsed = EJSON.parse(serialized);
  } catch {
    fail();
  }
  const walk = (node, depth = 0) => {
    if (depth > editorPolicy.cap(15)) fail();
    if (!node || typeof node !== "object" || node instanceof Date || node._bsontype) return;
    for (const [key, child] of Object.entries(node)) {
      if (
        ["__proto__", "constructor", "prototype"].includes(key) ||
        key.startsWith("$") ||
        key.includes(".") ||
        (SENSITIVE.test(key) && !editorPolicy.unlimited())
      )
        fail();
      walk(child, depth + 1);
    }
  };
  walk(parsed);
  return parsed;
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
function row(doc, collection) {
  const publicDoc = view(doc);
  return {
    id: idString(doc._id),
    revision: version(doc),
    document: publicDoc,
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
  const doc = await col.findOne({ _id: decodeId(query.id) }, { maxTimeMS: TIMEOUT_MS });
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
      const before = await col.findOne({ _id: id }, { session, maxTimeMS: TIMEOUT_MS });
      if (action === "create" ? !!before : version(before) !== expected) {
        const error = new AppError(409, "errors.conflict");
        error.revisionConflict = true;
        throw error;
      }
      if (action !== "create" && action !== "restore" && !before) fail(404, "errors.not_found");
      if (before && Buffer.byteLength(EJSON.stringify(before)) > editorPolicy.cap(MAX_BYTES))
        fail(413, "errors.validation");
      if (action === "restore") {
        const original = await Revision.findById(body.backupId).session(session).lean();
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
      const backup = await Revision.create(
        [
          {
            database: name,
            collectionName: collection,
            documentId: idString(id),
            operation: action,
            before: before || null,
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
        if (Object.keys(change.set).length) update.$set = change.set;
        if (Object.keys(change.unset).length) update.$unset = change.unset;
        await col.updateOne({ _id: id }, update, { session });
      }
      const after = action === "delete" ? null : await col.findOne({ _id: id }, { session, maxTimeMS: TIMEOUT_MS });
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
              beforeRevision: version(before),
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
  const items = await Revision.find({ database: name, collectionName: collection, documentId: id })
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
  row,
  mask: view
};
