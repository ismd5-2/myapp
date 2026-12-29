"use strict";
const mongoose = require("mongoose");
const LIMITS = Object.freeze({
  streams: 9,
  recentSlots: 288,
  hourlySlots: 720,
  maxPayloadBytes: 4096,
  retentionDays: 30
});
const collection = () => mongoose.connection.db.collection("admin_operation_history");
let initialized = false;
let state = "not_configured";
async function init() {
  if (mongoose.connection.readyState !== 1) return;
  await collection().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  initialized = true;
}
function point(input) {
  const result = {};
  for (const [key, value] of Object.entries(input || {})) {
    if (
      /^[a-zA-Z][a-zA-Z0-9]{0,40}$/.test(key) &&
      (value === null || (typeof value === "number" && Number.isFinite(value)))
    )
      result[key] = value;
  }
  if (Buffer.byteLength(JSON.stringify(result)) > LIMITS.maxPayloadBytes) throw new Error("history_budget");
  return result;
}
async function write(stream, input, { at = Date.now(), identity = "" } = {}) {
  if (!Number.isInteger(stream) || stream < 0 || stream >= LIMITS.streams) throw new Error("history_stream");
  if (!Number.isFinite(at)) throw new Error("history_timestamp");
  const values = point(input);
  if (!initialized) await init();
  if (!initialized) return;
  // Fixed IDs, fixed payload size and fixed stream count enforce a raw payload
  // ceiling independently of TTL deletion lag (indexes/BSON overhead are extra).
  const recent = Math.floor(at / 300000),
    hourly = Math.floor(at / 3600000);
  const operations = [
    [recent, LIMITS.recentSlots, "5m", 86400000],
    [hourly, LIMITS.hourlySlots, "1h", 30 * 86400000]
  ].map(([bucket, slots, resolution, age]) => ({
    updateOne: {
      filter: {
        _id: stream + ":" + resolution + ":" + (bucket % slots),
        $or: [{ at: { $lte: new Date(at) } }, { at: { $exists: false } }]
      },
      update: {
        $set: {
          stream,
          resolution,
          identity: String(identity).slice(0, 160),
          at: new Date(at),
          expiresAt: new Date(at + age),
          values
        }
      },
      upsert: true
    }
  }));
  try {
    await collection().bulkWrite(operations, { ordered: false, maxTimeMS: 2000 });
    state = "available";
  } catch (error) {
    // An older collector loses to a newer write in the same ring slot.
    if (error.code !== 11000) {
      state = "unavailable";
      throw error;
    }
  }
}
async function page(input = {}) {
  const { stream = 8, resolution = "5m", cursor, limit = 10 } = input;
  if (!Number.isInteger(Number(stream)) || stream < 0 || stream >= LIMITS.streams || !["5m", "1h"].includes(resolution))
    throw new (require("./appError"))(400, "errors.validation");
  const query = { stream: Number(stream), resolution, expiresAt: { $gt: new Date() } };
  const tablePresentation = require("./tablePresentation");
  const range = tablePresentation.dateRange(input.q);
  if (range) query.at = range;
  if (cursor) {
    const at = new Date(cursor);
    if (!Number.isFinite(at.getTime())) throw new (require("./appError"))(400, "errors.validation");
    query.at = { ...query.at, $lt: range && range.$lt < at ? range.$lt : at };
  }
  const size = Math.max(1, Math.min(50, Number(limit) || 10));
  const start = tablePresentation.offset(input, size);
  const records = collection();
  const queryRows = records
    .find(query, { projection: { _id: 0, expiresAt: 0 }, maxTimeMS: 2000 })
    .sort({ at: -1, _id: -1 });
  if (start !== null) {
    const [items, total] = await Promise.all([
      queryRows.skip(start).limit(size).toArray(),
      records.countDocuments(query, { maxTimeMS: 2000 })
    ]);
    return { items, total, state, budget: budget() };
  }
  const rows = await queryRows.limit(size + 1).toArray();
  return {
    items: rows.slice(0, size),
    nextCursor: rows.length > size ? rows[size - 1].at.toISOString() : null,
    state,
    budget: budget()
  };
}
async function series(stream, resolution = "5m") {
  const rows = await collection()
    .find(
      { stream, resolution, expiresAt: { $gt: new Date() } },
      {
        projection: { _id: 0, at: 1, values: 1, identity: 1 },
        maxTimeMS: 2000
      }
    )
    .sort({ at: 1 })
    .limit(resolution === "1h" ? LIMITS.hourlySlots : LIMITS.recentSlots)
    .toArray();
  return rows;
}
function budget() {
  const maxRecords = LIMITS.streams * (LIMITS.recentSlots + LIMITS.hourlySlots);
  return { ...LIMITS, maxRecords, maxRawPayloadBytes: maxRecords * LIMITS.maxPayloadBytes, state };
}
module.exports = { init, write, page, series, budget, point, LIMITS };
