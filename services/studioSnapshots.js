"use strict";
const crypto = require("node:crypto");
const { calculateObjectSize } = require("bson");
const Chunk = require("../models/StudioSnapshotChunk");
const AppError = require("./appError");

const sourceLimit = 16 * 1024 * 1024;
const chunkSize = 1024 * 1024;
const inlineLimit = 384 * 1024;
const snapshotLimit = 128 * 1024 * 1024;
const retiringDelay = 30 * 60 * 1000;
const isStored = value => value?.format === "studio-snapshot-v1" && /^[a-f0-9-]{36}$/.test(value.bundle || "");
const needsStorage = value => Boolean(value && !isStored(value) && calculateObjectSize({ value }) > inlineLimit);

const activeId = bundle => "active:" + bundle;
const stageId = bundle => "stage:" + bundle;

async function sweepExpired() {
  const now = new Date();
  const expired = await Chunk.collection
    .find({ cleanupAt: { $lte: now } })
    .limit(50)
    .toArray();
  for (const item of expired) {
    const bundle = item.bundle;
    if (item.state === "staged") {
      // A tombstone and activation compete for the same unique key. Only the winner
      // may keep or remove the payload, including after a retry or worker restart.
      const current = await Chunk.collection.findOneAndUpdate(
        { _id: activeId(bundle) },
        { $setOnInsert: { state: "discarding", cleanupAt: now, bundle } },
        { upsert: true, returnDocument: "after" }
      );
      if (current.state !== "discarding") {
        await Chunk.collection.deleteOne({ _id: item._id });
        continue;
      }
    }
    await Chunk.collection.deleteMany({ bundle, position: { $exists: true } });
    await Chunk.collection.deleteOne({ _id: stageId(bundle) });
    await Chunk.collection.updateOne(
      { _id: activeId(bundle) },
      { $set: { state: "discarding", retireAt: new Date(Date.now() + retiringDelay) }, $unset: { cleanupAt: 1 } }
    );
  }
  return expired.length;
}

async function prepare(value) {
  if (!needsStorage(value)) return value;
  const payload = Buffer.from(JSON.stringify(value), "utf8");
  if (payload.length > snapshotLimit) throw new AppError(413, "layout.project_too_large");
  const bundle = crypto.randomUUID();
  await Chunk.collection.insertOne(
    {
      _id: stageId(bundle),
      bundle,
      state: "staged",
      cleanupAt: new Date(Date.now() + retiringDelay)
    },
    { writeConcern: { w: "majority" } }
  );
  const rows = [];
  for (let from = 0; from < payload.length; from += chunkSize) {
    const position = rows.length;
    rows.push({ _id: bundle + ":" + position, bundle, position, payload: payload.subarray(from, from + chunkSize) });
  }
  // Large payloads already exist before their small activation record is committed.
  // Mongo's transaction cache only has to hold metadata and the parent update.
  for (let from = 0; from < rows.length; from += 4)
    await Chunk.collection.insertMany(rows.slice(from, from + 4), { writeConcern: { w: "majority" } });
  return { format: "studio-snapshot-v1", bundle, bytes: payload.length };
}

async function activate(value, session) {
  if (isStored(value))
    await Chunk.collection.insertOne(
      { _id: activeId(value.bundle), bundle: value.bundle, state: "active" },
      { session }
    );
  return value;
}

async function pack(value, session) {
  if (!needsStorage(value)) return value;
  return activate(await prepare(value), session);
}

async function open(value) {
  if (!isStored(value)) return value;
  if (!Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > snapshotLimit)
    throw new AppError(503, "layout.source_unavailable");
  const size = value.bytes;
  const payload = Buffer.allocUnsafe(size);
  let written = 0;
  const cursor = Chunk.collection.find(
    { bundle: value.bundle, position: { $exists: true } },
    { sort: { position: 1 }, promoteBuffers: true }
  );
  for await (const { position, payload: piece } of cursor) {
    if (
      position !== Math.floor(written / chunkSize) ||
      piece.length !== Math.min(chunkSize, size - written) ||
      !piece.length
    )
      throw new AppError(503, "layout.source_unavailable");
    piece.copy(payload, written);
    written += piece.length;
  }
  if (written !== size) throw new AppError(503, "layout.source_unavailable");
  return JSON.parse(payload.toString("utf8"));
}

async function retire(previous, kept, session) {
  const keptIds = new Set(kept.filter(isStored).map(value => value.bundle));
  const bundles = [...new Set(previous.filter(isStored).map(value => value.bundle))].filter(id => !keptIds.has(id));
  if (bundles.length)
    await Chunk.collection.updateMany(
      { _id: { $in: bundles.map(activeId) } },
      { $set: { state: "retired", cleanupAt: new Date(Date.now() + retiringDelay) } },
      { session }
    );
}

function transaction(previous, additions, callback, force = false) {
  if (!force && !previous.some(isStored) && !additions.some(needsStorage)) return callback(undefined);
  return Chunk.db.transaction(callback);
}

function checkSource(source, field) {
  if (typeof source !== "string") throw new AppError(400, "layout.invalid");
  if (Buffer.byteLength(source) > sourceLimit)
    throw new AppError(413, "layout.code_too_large", { field, limit: sourceLimit / 1024 ** 2 });
  return source;
}

async function sweep() {
  try {
    return await require("./operationLock").run("studio-source-cleanup", sweepExpired);
  } catch (error) {
    if (error.statusCode === 409) return 0;
    throw error;
  }
}

module.exports = { sourceLimit, prepare, activate, pack, open, retire, transaction, checkSource, isStored, sweep };
