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
const PREVIEW_TTL = 10 * 60 * 1000;
function signature(req, scope, stamp) {
  if (!req.authSessionId || !req.user?._id || !process.env.JWT_SECRET) fail(403, "errors.forbidden");
  return crypto
    .createHmac("sha256", process.env.JWT_SECRET)
    .update(JSON.stringify(["collection-clear-v1", String(req.user._id), String(req.authSessionId), ...scope, stamp]))
    .digest("hex");
}
function verifyReceipt(req, scope) {
  const value = req.body.receipt;
  if (typeof value !== "string" || !/^[a-f0-9]{24}\.[0-9]{13}\.[a-f0-9]{64}\.[a-f0-9]{64}$/.test(value))
    fail(409, "errors.conflict");
  const [id, expires, digest, mac] = value.split(".");
  if (
    Number(expires) <= Date.now() ||
    !crypto.timingSafeEqual(
      Buffer.from(mac, "hex"),
      Buffer.from(signature(req, scope, [id, expires, digest].join(".")), "hex")
    )
  )
    fail(409, "errors.conflict");
  return { id, expires: Number(expires), digest };
}
async function* reviewedLines(col, filter) {
  const cursor = col.find(filter, { sort: { _id: 1 }, batchSize: 100, maxTimeMS: 30000, promoteValues: false });
  let bytes = 0,
    count = 0;
  try {
    for await (const doc of cursor) {
      const line = EJSON.stringify(doc, { relaxed: false }) + "\n";
      bytes += Buffer.byteLength(line);
      if (++count > MAX_DOCUMENTS || bytes > MAX_UNCOMPRESSED_BYTES) fail(413, "errors.validation");
      yield { doc, line };
    }
  } finally {
    await cursor.close();
  }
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
  let receipt = null;
  if (!reason && req.query.eligibilityOnly !== "1") {
    const hash = crypto.createHash("sha256");
    let seen = 0;
    for await (const { line } of reviewedLines(col, filter)) {
      hash.update(line);
      seen++;
    }
    if (seen !== count) fail(409, "errors.conflict");
    const stamp = [new mongoose.Types.ObjectId().toHexString(), Date.now() + PREVIEW_TTL, hash.digest("hex")].join(".");
    receipt = stamp + "." + signature(req, [name, collection, count, cutoff?.toISOString() || null], stamp);
  }
  return {
    receipt,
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
  const snapshots = [];
  let bytes = 0;
  const hash = crypto.createHash("sha256");
  const contentHash = crypto.createHash("sha256");
  async function* documentsToArchive() {
    for await (const { doc, line } of reviewedLines(col, filter)) {
      bytes += Buffer.byteLength(line);
      contentHash.update(line);
      snapshots.push({ id: doc._id, hash: crypto.createHash("sha256").update(line).digest("hex") });
      yield line;
    }
  }
  await pipeline(
    Readable.from(documentsToArchive()),
    zlib.createGzip({ level: 6 }),
    fs.createWriteStream(filename, { flags: "wx", mode: 0o600 })
  );
  await fsp.chmod(filename, 0o600);
  for (const name of [filename, path.dirname(filename)]) {
    const handle = await fsp.open(name, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
  return {
    snapshots,
    bytes,
    digest: contentHash.digest("hex"),
    sha256: hash.digest("hex"),
    size: (await fsp.stat(filename)).size
  };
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
  return {
    release: () => locks.deleteOne({ _id: id, token }),
    async renew(session) {
      const now = new Date();
      const result = await locks.updateOne(
        { _id: id, token, expiresAt: { $gt: now } },
        { $set: { expiresAt: new Date(now.getTime() + LOCK_LIFETIME_MS) } },
        { session }
      );
      if (result.matchedCount !== 1) fail(409, "errors.conflict");
    }
  };
}

async function deleteArchived(col, snapshots, session) {
  const match = { _id: { $in: snapshots.map(item => item.id) } };
  const key = id => EJSON.stringify(id, { relaxed: false });
  const expected = new Map(snapshots.map(item => [key(item.id), item.hash]));
  const cursor = col.find(match, { session, maxTimeMS: 20000, promoteValues: false });
  try {
    for await (const doc of cursor) {
      const id = key(doc._id);
      const line = EJSON.stringify(doc, { relaxed: false }) + "\n";
      if (crypto.createHash("sha256").update(line).digest("hex") !== expected.get(id)) fail(409, "errors.conflict");
      expected.delete(id);
    }
  } finally {
    await cursor.close();
  }
  if (expected.size) fail(409, "errors.conflict");
  const result = await col.deleteMany(match, { session, maxTimeMS: 20000 });
  if (result.deletedCount !== snapshots.length) fail(409, "errors.conflict");
  return result.deletedCount;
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
  const approval = verifyReceipt(req, [name, collection, body.expectedCount, filter.at?.$lte.toISOString() || null]);
  const beforeCount = await col.countDocuments(filter, { maxTimeMS: 20000, limit: MAX_DOCUMENTS + 1 });
  if (!beforeCount || beforeCount > MAX_DOCUMENTS || beforeCount !== body.expectedCount) fail(409, "errors.conflict");
  const token = crypto.randomUUID();
  const lock = await acquireLock(connection, name, collection, token);
  const filename = path.join(root(options), token + ".jsonl.gz");
  let record = null;
  let result = null;
  let deleted = 0;
  try {
    await backupDirectory(options);
    // Audit precondition: if the audit cannot be written, not a single document may be deleted.
    // The signed preview nonce is also the audit primary key. Mongo admits it once across processes.
    record = await Audit.create({
      _id: new mongoose.Types.ObjectId(approval.id),
      actor: req.user._id,
      requestId: String(req.id || "").slice(0, 160),
      action: "database.collection_clear",
      resource: "database",
      target: name + "." + collection,
      metadata: { status: "preparing", expectedCount: beforeCount, backupId: token }
    }).catch(error => {
      if (error.code === 11000) fail(409, "errors.conflict");
      throw error;
    });
    const saved = await archive(col, filename, filter);
    if (saved.digest !== approval.digest || approval.expires <= Date.now()) fail(409, "errors.conflict");
    result = saved;
    // Stop on collection drift. New records are never implicitly included in a prior confirmation.
    const latest = await col.countDocuments(filter, { maxTimeMS: 20000, limit: MAX_DOCUMENTS + 1 });
    if (result.snapshots.length !== beforeCount || latest !== beforeCount) fail(409, "errors.conflict");
    const ready = await Audit.updateOne(
      { _id: record._id },
      {
        $set: {
          metadata: {
            status: "backup_ready",
            expectedCount: beforeCount,
            deletedCount: 0,
            backupId: token,
            bytes: result.bytes,
            compressedBytes: result.size,
            sha256: result.sha256
          }
        }
      }
    );
    if (ready.matchedCount !== 1 || approval.expires <= Date.now()) fail(409, "errors.conflict");
    // Snapshot reads plus transaction write-conflict detection protect against updates during deletion.
    const session = await connection.startSession();
    try {
      for (let i = 0; i < result.snapshots.length; i += 200) {
        const batch = result.snapshots.slice(i, i + 200);
        deleted += await session.withTransaction(
          async () => {
            await lock.renew(session);
            const count = await deleteArchived(col, batch, session);
            const progress = deleted + count;
            const updated = await Audit.updateOne(
              { _id: record._id, "metadata.status": "backup_ready" },
              {
                $set: {
                  "metadata.deletedCount": progress,
                  "metadata.status": progress === beforeCount ? "completed" : "backup_ready"
                }
              },
              { session }
            );
            if (updated.matchedCount !== 1) fail(409, "errors.conflict");
            return count;
          },
          { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } }
        );
      }
    } finally {
      await session.endSession();
    }
    return { database: name, collection, deletedCount: deleted, backupId: token, backupSha256: result.sha256 };
  } catch (error) {
    if (record) {
      await Audit.updateOne(
        { _id: record._id, "metadata.status": { $ne: "completed" } },
        {
          $set: {
            "metadata.status": error.hasErrorLabel?.("UnknownTransactionCommitResult")
              ? "interrupted"
              : deleted
                ? "partial_failure"
                : "failed",
            "metadata.backupId": result ? token : null,
            ...(result && {
              "metadata.bytes": result.bytes,
              "metadata.compressedBytes": result.size,
              "metadata.sha256": result.sha256
            })
          }
        }
      ).catch(() => {});
    }
    if (!result) await fsp.rm(filename, { force: true }).catch(() => {});
    if (deleted > 0 && result && !error.hasErrorLabel?.("UnknownTransactionCommitResult")) {
      throw new AppError(409, "database_explorer.clear_partial", { count: deleted, backup: token });
    }
    throw error;
  } finally {
    // The archive remains durable even if a later deletion or audit step fails.
    await lock.release().catch(() => {});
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
