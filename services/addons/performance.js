"use strict";
const { performance } = require("node:perf_hooks");
const config = require("../config");
const { mode } = require("./replicas");

const MAX_ADDONS = 256;
const MAX_SAMPLES = 2048;
const MINUTES = 15;
const minute = () => Math.floor(Date.now() / 60000);
const round = n => Math.round(n * 100) / 100;

// One series per installed id, reset on replacement. Totals remain exact after
// the latency ring wraps. No request, route, account or error data is retained.
class Series {
  constructor(digest) {
    this.digest = digest;
    this.buckets = new Map();
    this.samples = [];
    this.next = 0;
  }

  prune(now) {
    for (const key of this.buckets.keys()) if (key <= now - MINUTES || key > now) this.buckets.delete(key);
  }

  add(now, elapsed, failed, usage, rejected) {
    let bin = this.buckets.get(now);
    if (!bin) {
      this.prune(now);
      bin = { calls: 0, errors: 0, capacityRejected: 0, measured: 0, cpu: 0, rss: 0 };
      this.buckets.set(now, bin);
    }
    if (rejected) {
      bin.capacityRejected++;
      return;
    }
    bin.calls++;
    if (failed) bin.errors++;
    if (usage) {
      bin.measured++;
      bin.cpu += usage.cpuMicros;
      bin.rss = Math.max(bin.rss, usage.maxRSS);
    }
    this.samples[this.next] = { at: now, elapsed };
    this.next = (this.next + 1) % MAX_SAMPLES;
  }

  summary(now) {
    this.prune(now);
    let calls = 0,
      errors = 0,
      capacityRejected = 0,
      measured = 0,
      cpu = 0,
      rss = 0;
    for (const bin of this.buckets.values()) {
      calls += bin.calls;
      errors += bin.errors;
      capacityRejected += bin.capacityRejected;
      measured += bin.measured;
      cpu += bin.cpu;
      rss = Math.max(rss, bin.rss);
    }
    const durations = this.samples
      .filter(x => this.buckets.has(x.at))
      .map(x => x.elapsed)
      .sort((a, b) => a - b);
    return {
      calls,
      errors,
      capacityRejected,
      errorPercent: calls ? round((100 * errors) / calls) : null,
      samples: durations.length,
      p95Ms: durations.length ? round(durations[Math.ceil(durations.length * 0.95) - 1]) : null,
      measured,
      meanCpuMs: measured ? round(cpu / measured / 1000) : null,
      peakRssBytes: measured ? rss * 1024 : null
    };
  }
}

let scope,
  series = new Map(),
  evictedAt = -Infinity;
function currentScope() {
  const value = config.get("addon_performance_scope", "admin");
  const next = value === "all" || value === "admin" ? value : "off";
  if (next !== scope) {
    scope = next;
    series = new Map();
    evictedAt = -Infinity;
  }
  return scope;
}

function start(doc, user) {
  const policy = currentScope();
  if (policy === "off" || (policy === "admin" && user?.role !== "admin")) return null;
  const id = doc._id,
    digest = doc.digest;
  const isolated = mode(doc.manifest) === "process";
  const active = series;
  let group = active.get(id);
  if (!group || group.digest !== digest) {
    if (!group && active.size >= MAX_ADDONS) {
      active.delete(active.keys().next().value);
      evictedAt = minute();
    }
    group = new Series(digest);
    active.set(id, group);
  }
  const since = performance.now();
  let closed = false,
    rejected = false,
    usage = null;
  return {
    resource(value) {
      if (!isolated || closed || !value) return;
      const { cpuMicros, maxRSS } = value;
      if (
        Number.isSafeInteger(cpuMicros) &&
        cpuMicros >= 0 &&
        Number.isSafeInteger(maxRSS) &&
        maxRSS > 0 &&
        Number.isSafeInteger(maxRSS * 1024)
      )
        usage = { cpuMicros, maxRSS };
    },
    rejectCapacity() {
      rejected = true;
    },
    finish(failed) {
      if (closed) return;
      closed = true;
      if (currentScope() === policy && series === active && series.get(id) === group)
        group.add(minute(), performance.now() - since, failed, usage, rejected);
    }
  };
}

// A failed source is unknown, never zero. Return only byte counts from Mongo.
async function totals(model, field, ids, bytes) {
  try {
    const rows = await model
      .aggregate([{ $match: { [field]: { $in: ids } } }, { $group: { _id: "$" + field, bytes: { $sum: bytes } } }])
      .option({ maxTimeMS: 1500, allowDiskUse: false });
    return new Map(rows.map(row => [row._id, row.bytes]));
  } catch {
    return null;
  }
}
let sizes;
function storage(docs) {
  const ids = docs.map(doc => doc._id);
  const digests = docs.map(doc => doc.digest);
  const key = JSON.stringify([ids, digests]);
  if (!sizes || sizes.key !== key || sizes.until <= Date.now()) {
    sizes = {
      key,
      until: Date.now() + 30000,
      reading: Promise.all([
        totals(require("../../models/AddonPackage"), "_id", digests, { $binarySize: "$archive" }),
        totals(require("../../models/AddonData"), "addon", ids, { $bsonSize: "$$ROOT" }),
        totals(require("../../models/AddonPublicShare"), "addon", ids, { $bsonSize: "$$ROOT" })
      ])
    };
  }
  return sizes.reading;
}

async function snapshot() {
  if (currentScope() === "off") return { scope, items: [] };
  const docs = await require("../../models/Addon")
    .find()
    .select("_id digest manifest.version manifest.native.entry manifest.native.execution")
    .sort({ _id: 1 })
    .limit(MAX_ADDONS + 1)
    .lean();
  const limited = docs.length > MAX_ADDONS;
  if (limited) docs.pop();
  const [packages, data, shares] = docs.length ? await storage(docs) : [];
  if (currentScope() === "off") return { scope, items: [] };
  const now = minute();
  const items = docs.map(doc => {
    const id = doc._id;
    const entry = series.get(id);
    const stats = entry?.digest === doc.digest ? entry : new Series(doc.digest);
    return {
      id,
      version: doc.manifest.version,
      mode: mode(doc.manifest),
      ...stats.summary(now),
      packageBytes: packages?.get(doc.digest) ?? null,
      dataBytes: data && shares ? (data.get(id) || 0) + (shares.get(id) || 0) : null
    };
  });
  items.sort((a, b) => (b.p95Ms ?? -1) - (a.p95Ms ?? -1) || a.id.localeCompare(b.id));
  return {
    scope,
    minutes: MINUTES,
    limited: limited || evictedAt > now - MINUTES,
    at: new Date().toISOString(),
    items
  };
}

module.exports = { start, snapshot };
