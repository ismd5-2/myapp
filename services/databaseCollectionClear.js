"use strict";

/**
 * Controlled, backed-up, whole-collection cleanup. Never drops the collection or its indexes.
 * Deliberately excludes all application-owned models except append-only VPS events.
 */
const mongoose = require("mongoose");
const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const zlib = require("node:zlib");
const { EJSON } = require("bson");
const AppError = require("./appError");
const documents = require("./databaseDocuments");
const Audit = require("../models/AuditLog");

const MAX_DOCUMENTS = 100000;
const MAX_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
const LOCK_LIFETIME_MS = 60 * 60 * 1000;
const STORAGE_ROOT = path.resolve(process.env.DATABASE_CLEAR_BACKUP_DIR || "/app/backups/database-collection-clear");
const fail = (status = 400, key = "errors.validation") => {
  throw new AppError(status, key);
};
function eligible(collection) {
  // By default, never bulk-clear a registered Mongoose model (including financial,
  // credentials, business, backup, and audit collections). VPS events are append-only,
  // have an expiry TTL, and are explicitly approved for this administrative operation.
  const normalized = collection.toLowerCase();
  if (normalized === "vpsevents") return true;
  if (normalized === "database_collection_clear_locks" || normalized.startsWith("system.")) return false;
  return !documents.protectedCollection(collection);
}
function authorize(req) {
  if (req.user?.role !== "admin" || !req.user?._id) fail(403, "errors.forbidden");
}
function validateConfirmation(body) {
  if (!body || typeof body.database !== "string" || typeof body.collection !== "string") fail();
  if (body.confirmCollection !== body.collection || body.backup !== true) fail();
  if (!Number.isSafeInteger(body.expectedCount) || body.expectedCount < 0) fail();
}
async function scope(req, input, connection = mongoose.connection) {
  authorize(req);
  const result = await documents.target(input, connection);
  if (!eligible(result.collection)) fail(403, "errors.forbidden");
  if (result.name === "admin" || result.name === "config" || result.name === "local") fail(403, "errors.forbidden");
  return result;
}
async function preview(req, connection = mongoose.connection) {
  // Preview returns a reason instead of HTTP 403 for protected collections.
  // This is READ-ONLY metadata; execute still checks admin, recentAuth and eligibility.
  const { name, collection, col } = await documents.target(req.query, connection);
  const denied = req.user?.role !== "admin" ? "admin_only" : !eligible(collection) ? "protected" : null;
  if (denied)
    return {
      database: name,
      collection,
      allowed: false,
      reason: denied,
      count: null,
      estimatedDataBytes: null,
      backupRequired: true,
      preservesIndexes: true
    };
  const cutoff = collection.toLowerCase() === "vpsevents" ? new Date() : null;
  const filter = cutoff ? { at: { $lte: cutoff } } : {};
  const count = await col.countDocuments(filter, { maxTimeMS: 20000, limit: MAX_DOCUMENTS + 1 });
  // MongoDB Node driver 6+ no longer exposes Collection.stats().
  // Use the database command, and treat unavailable statistics as unknown:
  // the streaming backup still enforces the exact 256 MiB hard limit.
  let estimatedDataBytes = null;
  try {
    const stats = await connection
      .getClient()
      .db(name)
      .command({ collStats: collection, scale: 1 }, { maxTimeMS: 2500 });
    if (Number.isFinite(stats?.size) && stats.size >= 0) estimatedDataBytes = stats.size;
  } catch (_) {
    // Some managed MongoDB providers disallow collStats; no mutation depends on it.
  }
  const reason =
    count === 0
      ? "empty"
      : count > MAX_DOCUMENTS
        ? "too_many"
        : estimatedDataBytes !== null && estimatedDataBytes > MAX_UNCOMPRESSED_BYTES
          ? "too_large"
          : null;
  return {
    database: name,
    collection,
    count,
    cutoff: cutoff?.toISOString() || null,
    maxDocuments: MAX_DOCUMENTS,
    estimatedDataBytes,
    allowed: reason === null,
    reason,
    backupRequired: true,
    preservesIndexes: true
  };
}
function root(opts) {
  return path.resolve(opts?.backupRoot || STORAGE_ROOT);
}
async function backupDirectory(opts) {
  const directory = root(opts);
  await fsp.mkdir(directory, { recursive: true, mode: 0o700 });
  await fsp.chmod(directory, 0o700);
  return directory;
}
async function archive(col, filename, filter = {}) {
  const ids = [];
  let bytes = 0;
  const hash = crypto.createHash("sha256");
  async function* documentsToArchive() {
    // Two-pass exact-ID deletion ensures records inserted while backing up are not deleted.
    const cursor = col.find(filter, { sort: { _id: 1 }, batchSize: 100, maxTimeMS: 30000 });
    try {
      for await (const doc of cursor) {
        if (ids.length >= MAX_DOCUMENTS) fail(413, "errors.validation");
        const line = EJSON.stringify(doc, { relaxed: false }) + "\n";
        bytes += Buffer.byteLength(line);
        if (bytes > MAX_UNCOMPRESSED_BYTES) fail(413, "errors.validation");
        ids.push(doc._id);
        yield line;
      }
    } finally {
      await cursor.close();
    }
  }
  await pipeline(
    Readable.from(documentsToArchive()),
    zlib.createGzip({ level: 6 }),
    fs.createWriteStream(filename, { flags: "wx", mode: 0o600 })
  );
  await fsp.chmod(filename, 0o600);
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
  return { ids, bytes, sha256: hash.digest("hex"), size: (await fsp.stat(filename)).size };
}
async function acquireLock(connection, name, collection, token) {
  const locks = connection.getClient().db(name).collection("database_collection_clear_locks");
  const id = crypto
    .createHash("sha256")
    .update(name + "\0" + collection)
    .digest("hex");
  // Recover a lock only when its lease is expired; MongoDB enforces uniqueness across nodes.
  await locks.deleteOne({ _id: id, expiresAt: { $lte: new Date() } });
  try {
    await locks.insertOne({
      _id: id,
      token,
      expiresAt: new Date(Date.now() + LOCK_LIFETIME_MS),
      createdAt: new Date()
    });
  } catch (error) {
    if (error?.code === 11000) fail(409, "errors.conflict");
    throw error;
  }
  return async () => locks.deleteOne({ _id: id, token });
}
async function execute(req, connection = mongoose.connection, options = {}) {
  const body = req.body || {};
  validateConfirmation(body);
  const { name, collection, col } = await scope(req, body, connection);
  let filter = {};
  if (collection.toLowerCase() === "vpsevents") {
    const cutoff = new Date(body.cutoff);
    const age = Date.now() - cutoff.getTime();
    if (typeof body.cutoff !== "string" || !Number.isFinite(age) || age < -30000 || age > 10 * 60000)
      fail(409, "errors.conflict");
    filter = { at: { $lte: cutoff } };
  }
  const beforeCount = await col.countDocuments(filter, { maxTimeMS: 20000, limit: MAX_DOCUMENTS + 1 });
  if (!beforeCount || beforeCount > MAX_DOCUMENTS || beforeCount !== body.expectedCount) fail(409, "errors.conflict");
  const token = crypto.randomUUID();
  const release = await acquireLock(connection, name, collection, token);
  const directory = await backupDirectory(options);
  const filename = path.join(directory, token + ".jsonl.gz");
  let record = null;
  let backedUp = false;
  let deleted = 0;
  try {
    // Audit precondition: if the audit cannot be written, not a single document may be deleted.
    record = await Audit.create({
      actor: req.user._id,
      requestId: String(req.id || "").slice(0, 160),
      action: "database.collection_clear",
      resource: "database",
      target: name + "." + collection,
      metadata: { status: "preparing", expectedCount: beforeCount, backupId: token }
    });
    const result = await archive(col, filename, filter);
    backedUp = true;
    // Stop on collection drift. New records are never implicitly included in a prior confirmation.
    const latest = await col.countDocuments(filter, { maxTimeMS: 20000, limit: MAX_DOCUMENTS + 1 });
    if (result.ids.length !== beforeCount || latest !== beforeCount) fail(409, "errors.conflict");
    await Audit.updateOne(
      { _id: record._id },
      {
        $set: {
          metadata: {
            status: "backup_ready",
            expectedCount: beforeCount,
            backupId: token,
            bytes: result.bytes,
            compressedBytes: result.size,
            sha256: result.sha256
          }
        }
      }
    );
    // Each deletion matches ONLY the IDs in the completed backup; new events are preserved.
    for (let i = 0; i < result.ids.length; i += 200) {
      const batch = result.ids.slice(i, i + 200);
      const res = await col.deleteMany({ _id: { $in: batch } }, { maxTimeMS: 20000 });
      deleted += res.deletedCount;
    }
    await Audit.updateOne(
      { _id: record._id },
      {
        $set: {
          metadata: {
            status: "completed",
            expectedCount: beforeCount,
            deletedCount: deleted,
            backupId: token,
            bytes: result.bytes,
            compressedBytes: result.size,
            sha256: result.sha256
          }
        }
      }
    );
    return { database: name, collection, deletedCount: deleted, backupId: token, backupSha256: result.sha256 };
  } catch (error) {
    if (record) {
      await Audit.updateOne(
        { _id: record._id },
        {
          $set: {
            metadata: {
              status: deleted ? "partial_failure" : "failed",
              expectedCount: beforeCount,
              deletedCount: deleted,
              backupId: backedUp ? token : null
            }
          }
        }
      ).catch(() => {});
    }
    if (!backedUp) await fsp.rm(filename, { force: true }).catch(() => {});
    throw error;
  } finally {
    // The archive remains durable even if a later deletion or audit step fails.
    await release().catch(() => {});
  }
}
async function backupPath(req, id, options = {}) {
  authorize(req);
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) fail();
  const directory = root(options);
  const filename = path.join(directory, id + ".jsonl.gz");
  const file = await fsp.stat(filename).catch(() => null);
  if (!file?.isFile()) fail(404, "errors.not_found");
  // Downloads are additionally constrained by route-level database.delete grant and recentAuth.
  return filename;
}
module.exports = { preview, execute, backupPath, eligible, validateConfirmation };
