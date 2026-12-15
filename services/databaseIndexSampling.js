"use strict";
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Sample = require("../models/DatabaseIndexSample");
const documents = require("./databaseDocuments");
const advisor = require("./databaseAdvisor");
const logger = require("./logger");
const HOUR = 3600000,
  WATCH = 30 * 24 * HOUR,
  RETAIN = WATCH + 24 * HOUR;
const bucket = date => new Date(Math.floor(+date / HOUR) * HOUR);
const nodeLabel = host => crypto.createHash("sha256").update(String(host)).digest("hex").slice(0, 12);
function summarize(counters) {
  const groups = new Map();
  for (const counter of counters.slice(0, 512)) {
    if (!counter.host || !counter.name || advisor.sensitive(counter.name)) continue;
    const node = nodeLabel(counter.host);
    if (!groups.has(node)) groups.set(node, []);
    const indexes = groups.get(node);
    if (indexes.length >= 64) continue;
    const count = Number(counter.accesses?.ops);
    const since = counter.accesses?.since;
    indexes.push({
      ...advisor.safeIndex({ ...(counter.spec || {}), name: counter.name, key: counter.key || counter.spec?.key }),
      count: Number.isSafeInteger(count) && count >= 0 ? count : null,
      since: since instanceof Date && Number.isFinite(+since) ? since : null
    });
  }
  return [...groups.entries()].map(([node, indexes]) => ({ node, indexes }));
}
async function save({ database, collection, col, counters = [], state, viewed = false, at = new Date() }) {
  const key = { database, collectionName: collection, bucket: bucket(at) };
  const nowViewed = viewed ? { $set: { lastViewedAt: at } } : {};
  const exists = await Sample.exists(key);
  if (exists) {
    if (viewed) await Sample.updateOne(key, nowViewed);
    return;
  }
  const nodes = summarize(counters);
  if (state === "available" && !nodes.length) state = "unavailable";
  if (counters.length > 512 || nodes.some(node => node.indexes.length === 64)) state = "limited";
  let storageBytes;
  if (col) {
    try {
      const stats = await col.aggregate([{ $collStats: { storageStats: { scale: 1 } } }], { maxTimeMS: 800 }).toArray();
      if (stats.length && stats.every(entry => Number.isFinite(entry.storageStats?.storageSize)))
        storageBytes = stats.reduce(
          (total, entry) => total + entry.storageStats.storageSize + (entry.storageStats.totalIndexSize || 0),
          0
        );
    } catch {
      /* Index observations remain valid even if storage statistics are not authorized. */
    }
  }
  try {
    await Sample.updateOne(
      key,
      {
        ...nowViewed,
        $setOnInsert: {
          ...key,
          measuredAt: at,
          state,
          nodes,
          storageBytes,
          expiresAt: new Date(+at + RETAIN)
        }
      },
      { upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
}
function capture(data) {
  return save({ ...data, viewed: true })
    .then(() => true)
    .catch(error => {
      logger.warn("database.index_sample_failed", { code: error?.code });
      return false;
    });
}
let pending;
async function tick(connection = mongoose.connection, at = new Date()) {
  if (pending) return pending;
  pending = collect(connection, at).finally(() => {
    pending = null;
  });
  return pending;
}
async function collect(connection, at) {
  const deadline = Date.now() + 5000;
  // Only watch namespaces explicitly visited in Advisor within the last 30 days.
  const scopes = await Sample.aggregate([
    { $match: { lastViewedAt: { $gte: new Date(+at - WATCH) } } },
    {
      $group: { _id: { database: "$database", collection: "$collectionName" }, lastViewedAt: { $max: "$lastViewedAt" } }
    },
    { $sort: { lastViewedAt: -1 } },
    { $limit: 64 }
  ]).option({ maxTimeMS: 1200 });
  for (const { _id: scope } of scopes) {
    if (Date.now() >= deadline) break;
    const { database, collection } = scope;
    if (await Sample.exists({ database, collectionName: collection, bucket: bucket(at) })) continue;
    let counters = [],
      state = "available",
      col;
    try {
      ({ col } = await documents.target(scope, connection));
      counters = await col
        .aggregate([{ $indexStats: {} }, { $limit: 513 }], { maxTimeMS: 1200, allowDiskUse: false })
        .toArray();
    } catch (error) {
      state =
        error.code === 13 || error.statusCode === 403
          ? "permission"
          : error.statusCode === 404
            ? "missing"
            : "unavailable";
    }
    await save({ database, collection, col, counters, state, at });
  }
}
module.exports = { summarize, capture, save, tick, HOUR, WATCH };
