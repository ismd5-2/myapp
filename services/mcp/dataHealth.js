"use strict";
const { z } = require("zod");
const { num, time, ref, flag, empty, number, iso, stale, trendSchema, trend } = require("./metrics");
const health = () => require("../databaseHealth").snapshot();
function freshness(s, now) {
  return { at: iso(s?.checkedAt), stale: stale(s?.checkedAt, now, 600000) };
}
const fresh = { at: time, stale: flag };
function indexes(s, now) {
  const v = s?.indexes,
    valid =
      v &&
      Array.isArray(v.models) &&
      !v.models.some(r => r.error) &&
      [v.candidateCount, v.ttlDriftCount, v.conflictCount, v.extraCount].every(
        n => Number.isSafeInteger(n) && n >= 0
      ) &&
      v.candidateCount >= v.ttlDriftCount;
  return {
    ...freshness(s, now),
    missing: valid ? v.candidateCount - v.ttlDriftCount : null,
    ttlDrift: valid ? v.ttlDriftCount : null,
    conflicts: valid ? v.conflictCount : null,
    extra: valid ? v.extraCount : null
  };
}
async function migrations() {
  const rows = await require("../../models/CoreMigration")
    .aggregate([{ $group: { _id: "$status", count: { $sum: 1 }, lastAt: { $max: "$updatedAt" } } }])
    .option({ maxTimeMS: 1200 });
  const state = { running: 0, failed: 0, interrupted: 0, applied: 0 };
  let lastAt = null;
  for (const r of rows)
    if (Object.hasOwn(state, r._id)) {
      state[r._id] = r.count;
      if (r.lastAt && (!lastAt || r.lastAt > lastAt)) lastAt = r.lastAt;
    }
  return { ...state, at: iso(lastAt) };
}
function install(add, { digest }) {
  const db = ["database.read"],
    index = [...db, "database.index.read"];
  add(
    "database_health",
    db,
    "MongoDB connection and ping from the cached Admin health sample.",
    empty,
    z.strictObject({
      ...fresh,
      status: z.enum(["healthy", "degraded", "unavailable"]),
      connected: flag.nullable(),
      pingMs: num
    }),
    async (u, a, now) => {
      const s = health();
      return {
        ...freshness(s, now),
        status: s?.status ?? "unavailable",
        connected: s?.connection?.connected ?? null,
        pingMs: number(s?.connection?.pingMs)
      };
    }
  );
  const keys = ["collections", "documents", "dataBytes", "storageBytes", "indexBytes", "indexes"];
  add(
    "database_statistics",
    db,
    "Cached MongoDB totals. Null metrics were not collected.",
    empty,
    z.strictObject({ ...fresh, ...Object.fromEntries(keys.map(k => [k, num])) }),
    async (u, a, now) => {
      const s = health();
      return { ...freshness(s, now), ...Object.fromEntries(keys.map(k => [k, number(s?.totals?.[k])])) };
    }
  );
  add(
    "database_growth_forecast",
    db,
    "Next-day storage bytes from hourly observations, without collection names.",
    empty,
    trendSchema,
    async (u, a, now) =>
      trend(
        (health()?.history || []).map(s => [s.measuredAt, s.totals?.storageBytes]),
        now,
        86400000,
        7200000
      )
  );
  const summary = { ...fresh, missing: num, ttlDrift: num, conflicts: num, extra: num };
  add(
    "database_index_health",
    index,
    "Index differences using Repair Center semantics. Partial scans yield null.",
    empty,
    z.strictObject(summary),
    async (u, a, now) => indexes(health(), now)
  );
  add(
    "repair_preview",
    [...index, "repair.read"],
    "Read the impact of missing_indexes without creating a repair plan. TTL changes can expire data.",
    empty,
    z.strictObject({
      ...summary,
      diagnosis: z.enum(["unavailable", "healthy", "attention", "manual"]),
      mayExpireData: flag.nullable()
    }),
    async (u, a, now) => {
      const s = health(),
        r = indexes(s, now);
      return {
        ...r,
        diagnosis:
          r.stale || r.missing === null
            ? "unavailable"
            : require("../repairCenter").outcome("missing_indexes", s.indexes),
        mayExpireData: r.ttlDrift === null ? null : r.ttlDrift > 0
      };
    }
  );
  add(
    "database_slow_queries",
    [...db, "database.performance.read"],
    "Up to ten measured command groups by maximum duration on this process. No query, key or collection text.",
    empty,
    z.strictObject({
      items: z
        .array(z.strictObject({ ref, count: num, errors: num, meanMs: num, p95Ms: num, maxMs: num, lastAt: time }))
        .max(10),
      limited: flag
    }),
    async (u, a, now) => {
      const rows = require("../databasePerformance").summary(now);
      return {
        items: rows
          .slice(0, 10)
          .map(r => ({
            ref: digest("shape", r.id),
            count: number(r.count),
            errors: number(r.errors),
            meanMs: number(r.meanMs),
            p95Ms: number(r.p95Ms),
            maxMs: number(r.maxMs),
            lastAt: iso(r.lastAt)
          })),
        limited: rows.length > 10
      };
    }
  );
  const cache = () => require("../cacheMonitoring").snapshot()?.latest;
  const from = (s, now) => ({ at: iso(s?.at), stale: stale(s?.at, now, 120000) });
  add(
    "redis_health",
    ["cache.read"],
    "Distributed cache connection. Unconfigured is distinct from disconnected.",
    empty,
    z.strictObject({ ...fresh, configured: flag.nullable(), connected: flag.nullable(), latencyMs: num }),
    async (u, a, now) => {
      const s = cache();
      return {
        ...from(s, now),
        configured: s?.redisConfigured ?? null,
        connected: s?.redisConfigured ? (s.redisConnected ?? null) : null,
        latencyMs: s?.redisConnected ? number(s.redisLatencyMs) : null
      };
    }
  );
  add(
    "cache_statistics",
    ["cache.read"],
    "Local entries, hit rate and lock contention, no keys or values.",
    empty,
    z.strictObject({
      ...fresh,
      entries: num,
      hitRate: num,
      lifetimeHitRate: num,
      pending: num,
      refreshing: num,
      contentionPct: num
    }),
    async (u, a, now) => {
      const s = cache();
      return {
        ...from(s, now),
        entries: number(s?.l1Entries),
        hitRate: number(s?.l1HitRate),
        lifetimeHitRate: number(s?.l1LifetimeHitRate),
        pending: number(s?.pending),
        refreshing: number(s?.refreshing),
        contentionPct: number(s?.lockContentionPercent)
      };
    }
  );
  add(
    "migration_status",
    ["migrations.read"],
    "Migration status counts and latest update, no process identifiers.",
    empty,
    z.strictObject({ running: num, applied: num, failed: num, interrupted: num, at: time }),
    migrations
  );
}
module.exports = { install, indexes, migrations };
