"use strict";
const { randomBytes, createCipheriv, createDecipheriv } = require("node:crypto");
const { Schema, model } = require("mongoose");
const keyring = require("../secretKeyring");
const logger = require("../logger");
const { maxBytes } = require("./attachmentLimits");

// One atomic document, including the encrypted payload. Binary BSON stays below
// 16 MiB even at the 10 MiB limit. No filesystem path or independent chunks.
const Cache = model(
  "McpDownloadCache",
  new Schema(
    {
      _id: String,
      expires: { type: Date, required: true, expires: 0 },
      bytes: Number,
      keyId: String,
      iv: Buffer,
      tag: Buffer,
      body: { type: Buffer, select: false }
    },
    { versionKey: false, collection: "mcpdownloadcache" }
  )
);
const minute = 60000;
const margin = 5 * minute;
const aad = (id, expires) => Buffer.from("mcp-download-v1:" + id + ":" + Number(expires));
async function read(id, expires) {
  if (!(expires > Date.now())) return null;
  const row = await Cache.findOne({ _id: id, expires }).select("+body");
  if (!row || row.expires <= Date.now()) return null;
  if (row.bytes !== row.body.length || row.bytes > maxBytes) throw Error("invalid_cache");
  const cipher = createDecipheriv("aes-256-gcm", keyring.key(row.keyId), row.iv);
  cipher.setAAD(aad(id, expires));
  cipher.setAuthTag(row.tag);
  return Buffer.concat([cipher.update(row.body), cipher.final()]);
}
async function put(id, expires, bytes) {
  if (!bytes.length || bytes.length > maxBytes || !(expires > Date.now() + margin)) return;
  const { key, id: keyId } = keyring.active();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(id, expires));
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  try {
    await Cache.create({ _id: id, expires, bytes: bytes.length, keyId, iv, body, tag: cipher.getAuthTag() });
  } catch (error) {
    if (error.code !== 11000) throw error; // A concurrent fetch won. Never extend its deadline.
  }
}

// Sweep ahead of TTL, always including overdue rows after a missed tick or restart.
// Atomic removal prevents double counts across web and worker replicas.
async function sweep(now = Date.now()) {
  const cutoff = new Date(now + margin);
  const stats = { files: 0, bytes: 0 };
  try {
    for (;;) {
      const row = await Cache.findOneAndDelete({ expires: { $lte: cutoff } })
        .sort({ expires: 1 })
        .select("bytes")
        .lean();
      if (!row) return stats;
      stats.files++;
      stats.bytes += row.bytes;
    }
  } finally {
    if (stats.files) logger.info("mcp.download_cache_cleaned", stats);
  }
}
let timer, running;
function tick() {
  if (!running)
    running = sweep()
      .catch(() => logger.warn("mcp.download_cleanup_failed"))
      .finally(() => {
        running = undefined;
      });
  return running;
}
async function start() {
  await Cache.createIndexes();
  if (timer) return;
  timer = setInterval(tick, minute);
  timer.unref();
  tick();
}
function stop() {
  clearInterval(timer);
  timer = undefined;
  return running;
}
module.exports = { read, put, sweep, start, stop };
