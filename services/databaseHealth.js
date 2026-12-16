const mongoose = require("mongoose");
const Sample = require("../models/DatabaseHealthSample");
const indexSampling = require("./databaseIndexSampling");
const repair = require("./repairTools");
const cache = require("./cache");

const INTERVAL_MS = 5 * 60 * 1000;
const RETENTION_MS = 30 * 86400000;
const MAX_COLLECTIONS = 500;
const COMMAND_MS = 2500;
cache.configure("databaseHealth", { ttlMs: 60000, maxEntries: 1, jitterPct: 0.1 });
let pending = null;
let lastSnapshot = null;
let timer = null;
let previousOperations = null;

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}
function unavailable(error) {
  return { available: false, reason: Number(error?.code) === 13 ? "permission_denied" : "unavailable" };
}
function operationMetrics(status, previous, now) {
  if (!status) return { available: false, reason: "unavailable" };
  const counters = Object.fromEntries(Object.entries(status.opcounters || {}).map(([k, v]) => [k, number(v)]));
  const uptime = number(status.uptime);
  const elapsed = previous ? (now - previous.at) / 1000 : 0;
  const reset =
    !previous || uptime < previous.uptime || Object.entries(counters).some(([k, v]) => v < (previous.counters[k] || 0));
  const rates =
    !reset && elapsed > 0
      ? Object.fromEntries(Object.entries(counters).map(([k, v]) => [k, (v - (previous.counters[k] || 0)) / elapsed]))
      : null;
  return {
    available: true,
    scope: "mongodb_instance",
    counters,
    perSecond: rates,
    intervalSeconds: rates ? elapsed : null,
    connections: Object.fromEntries(
      ["current", "available", "totalCreated", "active"]
        .filter(k => status.connections?.[k] !== undefined)
        .map(k => [k, number(status.connections[k])])
    ),
    uptimeSeconds: uptime,
    next: { at: now, uptime, counters }
  };
}
function growth(current, baseline) {
  if (!baseline) return null;
  return {
    baselineAt: baseline.measuredAt,
    documents: current.documents - number(baseline.totals?.documents),
    dataBytes: current.dataBytes - number(baseline.totals?.dataBytes),
    storageBytes: current.storageBytes - number(baseline.totals?.storageBytes),
    indexBytes: current.indexBytes - number(baseline.totals?.indexBytes)
  };
}

async function collect() {
  const connection = mongoose.connection;
  const checkedAt = new Date();
  const state = {
    checkedAt: checkedAt.toISOString(),
    status: "unavailable",
    connection: { connected: connection.readyState === 1, pingMs: null },
    totals: null,
    collections: [],
    indexes: null,
    operations: { available: false, reason: "unavailable" },
    warnings: [],
    history: [],
    growth: null
  };
  if (connection.readyState !== 1 || !connection.db) return state;
  const db = connection.db;
  const command = value => db.command({ ...value, maxTimeMS: COMMAND_MS });
  const started = Date.now();
  try {
    await command({ ping: 1 });
    state.connection.pingMs = Date.now() - started;
  } catch (error) {
    state.connection.connected = false;
    state.warnings.push({ metric: "ping", ...unavailable(error) });
    return state;
  }
  const budgetEnd = Date.now() + 20000;
  await Promise.all([
    (async () => {
      try {
        const result = await command({ dbStats: 1, scale: 1 });
        state.totals = {
          collections: number(result.collections),
          documents: number(result.objects),
          dataBytes: number(result.dataSize),
          storageBytes: number(result.storageSize),
          indexBytes: number(result.indexSize),
          indexes: number(result.indexes)
        };
      } catch (error) {
        state.warnings.push({ metric: "database_stats", ...unavailable(error) });
      }
    })(),
    (async () => {
      try {
        const result = await command({ serverStatus: 1 });
        const metrics = operationMetrics(result, previousOperations, Date.now());
        previousOperations = metrics.next;
        delete metrics.next;
        state.operations = metrics;
      } catch (error) {
        state.operations = unavailable(error);
      }
    })(),
    (async () => {
      try {
        state.indexes = await repair.inspectIndexes({ deadline: budgetEnd, loadModels: false });
      } catch (error) {
        state.warnings.push({ metric: "index_plan", ...unavailable(error) });
      }
    })(),
    (async () => {
      try {
        const cursor = db.listCollections({}, { nameOnly: true, maxTimeMS: COMMAND_MS });
        let names;
        try {
          names = [];
          for await (const item of cursor) {
            names.push(item);
            if (names.length > MAX_COLLECTIONS) break;
          }
        } finally {
          await cursor.close();
        }
        names = names.filter(item => item.type !== "view" && !item.name.startsWith("system."));
        if (names.length > MAX_COLLECTIONS) state.warnings.push({ metric: "collections", reason: "collection_limit" });
        names = names.slice(0, MAX_COLLECTIONS);
        for (let offset = 0; offset < names.length; offset += 4) {
          if (Date.now() >= budgetEnd) {
            state.warnings.push({ metric: "collections", reason: "time_budget" });
            break;
          }
          await Promise.all(
            names.slice(offset, offset + 4).map(async item => {
              try {
                const rows = await db
                  .collection(item.name)
                  .aggregate([{ $collStats: { storageStats: { scale: 1 }, count: {} } }], { maxTimeMS: COMMAND_MS })
                  .toArray();
                const stats = rows[0]?.storageStats || {};
                state.collections.push({
                  name: item.name,
                  documents: number(rows[0]?.count ?? stats.count),
                  dataBytes: number(stats.size),
                  storageBytes: number(stats.storageSize),
                  indexBytes: number(stats.totalIndexSize),
                  indexes: Object.entries(stats.indexSizes || {}).map(([name, bytes]) => ({
                    name,
                    bytes: number(bytes)
                  }))
                });
              } catch (error) {
                state.collections.push({ name: item.name, ...unavailable(error) });
              }
            })
          );
        }
        state.collections.sort(
          (a, b) => (b.storageBytes || 0) + (b.indexBytes || 0) - (a.storageBytes || 0) - (a.indexBytes || 0)
        );
      } catch (error) {
        state.warnings.push({ metric: "collections", ...unavailable(error) });
      }
    })()
  ]);
  state.status =
    !state.totals ||
    state.warnings.length ||
    state.collections.some(c => c.available === false) ||
    state.indexes?.candidateCount ||
    state.indexes?.conflictCount ||
    state.indexes?.models?.some(m => m.error)
      ? "degraded"
      : "healthy";
  try {
    if (state.totals) {
      const bucket = new Date(Math.floor(checkedAt.getTime() / 3600000) * 3600000);
      await Sample.updateOne(
        { bucket },
        {
          $setOnInsert: {
            bucket,
            measuredAt: checkedAt,
            expiresAt: new Date(checkedAt.getTime() + RETENTION_MS),
            totals: state.totals,
            collections: state.collections.filter(c => c.available !== false).map(({ indexes, ...c }) => c)
          }
        },
        { upsert: true }
      );
    }
    const history = await Sample.find({ bucket: { $gte: new Date(checkedAt.getTime() - RETENTION_MS) } })
      .sort({ bucket: -1 })
      .limit(720)
      .select("measuredAt totals -_id")
      .lean();
    state.history = history.reverse();
    const baseline = history.filter(s => new Date(s.measuredAt).getTime() <= checkedAt.getTime() - 86400000).at(-1);
    state.growth = state.totals ? growth(state.totals, baseline) : null;
  } catch (error) {
    state.warnings.push({ metric: "history", ...unavailable(error) });
    state.status = "degraded";
  }
  return state;
}

async function inspect({ force = false } = {}) {
  if (pending) return pending;
  const existing = cache.get("databaseHealth", "snapshot");
  if (existing && (!force || Date.now() - new Date(existing.checkedAt).getTime() < 10000)) return existing;
  pending = collect().then(state => {
    lastSnapshot = state;
    cache.set("databaseHealth", "snapshot", state);
    require("./realtime").emitLocalPermission("database.read", "core:database-health", state);
    return state;
  });
  try {
    return await pending;
  } finally {
    pending = null;
  }
}
async function init() {
  await Sample.init();
  start();
}
function start() {
  if (timer) return;
  const sample = () =>
    inspect({ force: true })
      .then(() => Promise.all([indexSampling.tick(), require("./databasePerformance").sampleShapes()]))
      .catch(error => require("./logger").warn("database_health.sample_failed", { code: error?.code }));
  sample();
  timer = setInterval(sample, INTERVAL_MS);
  timer.unref();
}
function stop() {
  clearInterval(timer);
  timer = null;
}
module.exports = {
  init,
  inspect,
  start,
  stop,
  snapshot: () => lastSnapshot,
  operationMetrics,
  growth,
  RETENTION_MS,
  INTERVAL_MS
};
