const Sample = require("../../models/RealtimeSample");
const App = require("../../models/RealtimeApp");
const logger = require("../logger");
const fields = [
  "events",
  "deliveries",
  "inBytes",
  "outBytes",
  "rejections",
  "signature",
  "quota",
  "invalid",
  "unavailable"
];
const previous = new Map();
let last = 0,
  bootId = "",
  current = new Map(),
  running = false,
  emit;
function init(sender) {
  emit = sender;
}
function status() {
  return { online: Date.now() - last < 4500, last: last || null };
}
function forApp(id) {
  const item = current.get(id);
  return status().online && item ? { ...item, at: last } : null;
}
function delta(row, prev) {
  return Object.fromEntries(fields.map(key => [key, Math.max(0, (row[key] ?? 0) - (prev?.[key] ?? 0))]));
}
let engineData = null;
function engineInfo() {
  return status().online ? engineData : null;
}
function ingest({ boot, usage, active, engine }, valid) {
  if (engine?.version === "1.6.1" && Number.isSafeInteger(engine.rss) && Number.isSafeInteger(engine.cpu))
    engineData = { version: engine.version, rss: engine.rss, cpu: engine.cpu };
  if (typeof boot !== "string" || !/^[a-f0-9-]{36}$/.test(boot) || !Array.isArray(usage) || usage.length > 1000)
    throw Error();
  const map = new Map();
  const pending = new Set(active.filter(space => !valid.includes(space)).map(space => space.split(".")[0]));
  for (const row of usage) {
    if (
      !/^\d{12,18}$/.test(row.id) ||
      !["connected", ...fields].every(key => Number.isSafeInteger(row[key]) && row[key] >= 0)
    )
      throw Error();
    map.set(row.id, { ...delta(row), connected: row.connected, revoking: pending.has(row.id) });
  }
  current = map;
  last = Date.now();
  if (bootId !== boot) {
    previous.clear();
    bootId = boot;
  }
  if (running || !current.size) return;
  running = true;
  persist(map, boot)
    .catch(() => {
      previous.clear();
      logger.warn("realtime_apps.samples_failed");
    })
    .finally(() => {
      running = false;
    });
}
async function persist(map, boot) {
  const at = new Date(Math.floor(last / 60000) * 60000);
  const changed = [...map.keys()].filter(id => {
    const old = previous.get(id),
      item = map.get(id);
    return (
      !old ||
      [...fields, "connected", "revoking"].some(k => item[k] !== old[k]) ||
      (item.connected > 0 && old.bucket !== +at)
    );
  });
  if (!changed.length) return;
  const apps = await App.find({ appId: { $in: changed } })
    .select("ownerId appId")
    .lean();
  if (!apps.length) return;
  // Reload durable counters after a partial write or core restart. Each engine boot has a separate series.
  const missing = apps.map(a => a.appId).filter(id => !previous.has(id));
  const saved = missing.length
    ? await Sample.aggregate([
        { $match: { appId: { $in: missing }, boot } },
        { $sort: { appId: 1, at: -1 } },
        { $group: { _id: "$appId", counter: { $first: "$counter" } } }
      ])
    : [];
  if (boot !== bootId) return;
  for (const row of saved) if (row.counter) previous.set(row._id, row.counter);
  const writes = apps.map(({ appId }) => ({
    updateOne: {
      filter: { appId, at, boot },
      upsert: true,
      update: {
        $set: { counter: delta(map.get(appId)) },
        $inc: delta(map.get(appId), previous.get(appId)),
        $max: { peak: map.get(appId).connected }
      }
    }
  }));
  await Sample.bulkWrite(writes);
  if (boot !== bootId) return;
  for (const { appId, ownerId } of apps) {
    const item = map.get(appId);
    previous.set(appId, { ...item, bucket: +at });
    emit?.(ownerId, { appId, metrics: item, at: Date.now() });
  }
}
async function history(appId, hours) {
  const since = new Date(Date.now() - hours * 3600000);
  const sums = Object.fromEntries(fields.map(k => [k, { $sum: "$" + k }]));
  return Sample.aggregate([
    { $match: { appId, at: { $gte: since } } },
    {
      $group: {
        _id: { $dateTrunc: { date: "$at", unit: hours <= 1 ? "minute" : "hour" } },
        peak: { $max: "$peak" },
        ...sums
      }
    },
    { $sort: { _id: 1 } }
  ]);
}
module.exports = { engineInfo, init, ingest, status, forApp, history, delta };
