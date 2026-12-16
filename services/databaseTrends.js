"use strict";
const mongoose = require("mongoose");
const Sample = require("../models/DatabaseIndexSample");
const advisor = require("./databaseAdvisor");
const documents = require("./databaseDocuments");
const performance = require("./databasePerformance");
const { HOUR, WATCH } = require("./databaseIndexSampling");
const DAY = 24 * HOUR;
const MAX_MS = 2500;
const SLOW_MS = 100;
const time = value => (value instanceof Date && Number.isFinite(+value) ? +value : null);
const iso = value => (value == null ? null : new Date(value).toISOString());
const valid = n => Number.isSafeInteger(n) && n >= 0;
const windowEnd = now => Math.floor(+now / HOUR) * HOUR;
const view = entries => ({ first: iso(entries[0]?.at), last: iso(entries.at(-1)?.at), samples: entries.length });

function storageTrend(entries) {
  const points = entries.filter(({ bytes }) => valid(bytes));
  const first = points[0],
    last = points.at(-1);
  const result = {
    ...view(points),
    bytes: last?.bytes ?? null,
    change: null,
    perDay: null,
    forecast7d: null,
    unusual: null
  };
  if (points.length < 2 || last.at <= first.at) return result;
  result.change = last.bytes - first.bytes;
  // Observe several independent days before extrapolating. Do not bridge long outages.
  if (last.at - first.at < 3 * DAY || points.some((p, i) => i && p.at - points[i - 1].at > 3 * HOUR)) return result;
  const rate = (result.change * DAY) / (last.at - first.at);
  const estimate = Math.max(0, Math.round(last.bytes + 7 * rate));
  result.perDay = Math.round(rate);
  if (valid(estimate)) result.forecast7d = estimate;
  const daily = [];
  let end = last;
  for (let i = points.length - 2; i >= 0; i--) {
    const start = points[i];
    if (end.at - start.at < DAY - HOUR / 2) continue;
    daily.push(((end.bytes - start.bytes) * DAY) / (end.at - start.at));
    end = start;
  }
  if (daily.length >= 3) {
    const recent = daily.shift();
    const sorted = daily.sort((a, b) => a - b);
    const median = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
    result.unusual = recent >= 1024 * 1024 && recent > 3 * Math.max(0, median);
    result.recentDailyChange = Math.round(recent);
    result.baselineDailyChange = Math.round(median);
  }
  return result;
}

function currentIndexes(indexes) {
  const groups = new Map(),
    items = [];
  for (const raw of indexes.slice(0, 100)) {
    const index = advisor.safeIndex(raw);
    if (index.name === "(redacted)" || !raw.key || Object.keys(raw.key).some(advisor.sensitive)) continue;
    // Compare the complete ordered key, never the truncated display fields.
    const key = JSON.stringify(Object.entries(raw.key));
    if (!groups.has(key)) groups.set(key, []);
    const names = groups.get(key);
    names.push(index.name);
    items.push({
      name: index.name,
      names,
      reviewable:
        index.name !== "_id_" &&
        !index.unique &&
        !index.sparse &&
        !index.ttl &&
        !index.partial &&
        !index.hidden &&
        !raw.collation
    });
  }
  return items;
}

function summarize(rows, indexes, days, now = new Date()) {
  const end = windowEnd(now),
    start = end - days * DAY;
  const byHour = new Map();
  const nodes = new Set();
  for (const row of rows) {
    const key = time(row.bucket),
      at = time(row.measuredAt);
    if (key === null || key < start || key > end || at === null || at < key || at >= key + HOUR || at > +now) continue;
    const groups = new Map();
    for (const item of row.nodes || []) {
      if (!/^[a-f0-9]{12}$/.test(item.node)) continue;
      groups.set(item.node, new Map(item.indexes.map(index => [index.name, index])));
      nodes.add(item.node);
    }
    byHour.set(key, { at, state: row.state, bytes: row.storageBytes, groups });
  }
  const periods = [],
    samples = [],
    issues = [];
  const reasons = new Set(["permission", "permission_or_server_support", "limited", "missing", "unavailable"]);
  let good = 0;
  for (let hour = start; hour <= end; hour += HOUR) {
    const entry = byHour.get(hour);
    // The bucket still being collected is not a gap.
    if (!entry && hour === end) break;
    let issue = null;
    if (!entry) issue = "no_sample";
    else {
      samples.push(entry);
      if (entry.state !== "available") issue = reasons.has(entry.state) ? entry.state : "unavailable";
      else if (!entry.groups.size) issue = "unavailable";
      else if (entry.groups.size !== nodes.size) issue = "node_gap";
    }
    if (issue) {
      const last = issues.at(-1);
      if (last?.reason === issue && last.until === hour) last.until += HOUR;
      else issues.push({ reason: issue, from: hour, until: hour + HOUR });
    } else good++;
    periods.push(entry);
  }
  const items = currentIndexes(indexes).map(({ name, names, reviewable }) => {
    let accesses = 0,
      pairs = 0,
      overflow = false;
    const parts = [];
    for (const node of nodes) {
      let previous,
        changes = 0,
        compared = 0;
      const resets = [];
      for (const entry of periods) {
        const item = ["available", "limited"].includes(entry?.state) ? entry.groups.get(node)?.get(name) : undefined;
        const since = time(item?.since);
        if (!item || !valid(item.count) || since === null) {
          previous = null;
          continue;
        }
        if (previous) {
          if (previous.since !== since || item.count < previous.count) resets.push(iso(entry.at));
          else {
            const diff = item.count - previous.count;
            changes += diff;
            accesses += diff;
            compared++;
            pairs++;
            if (!valid(accesses)) overflow = true;
          }
        }
        previous = { count: item.count, since };
      }
      parts.push({
        node,
        accesses: compared && valid(changes) ? changes : null,
        intervals: compared,
        resetCount: resets.length,
        resets: resets.slice(-20)
      });
    }
    const complete = !overflow && !issues.length && nodes.size > 0 && pairs === nodes.size * (periods.length - 1);
    return {
      name,
      duplicates: names.filter(other => other !== name),
      accesses: !overflow && pairs ? accesses : null,
      complete,
      rare: complete && reviewable && accesses <= 1,
      parts
    };
  });
  return {
    days,
    from: iso(start),
    through: iso(now),
    ...view(samples),
    hours: periods.length,
    validHours: good,
    issues: issues.map(({ reason, from, until }) => ({ reason, from: iso(from), until: iso(Math.min(until, +now)) })),
    storage: storageTrend(samples),
    items
  };
}

async function slowShapes(db, database, collection, now) {
  const namespace = performance.namespaceId(database, collection),
    from = +now - DAY;
  const filter = { at: { $gte: new Date(from), $lte: now }, expiresAt: { $gt: now }, "rows.namespace": namespace };
  const entries = new Map();
  try {
    // The 15-minute samples overlap. Report maxima and the number of snapshots, never a sum of calls.
    const cursor = db
      .collection("admin_database_performance_history")
      .find(filter, { projection: { rows: 1, at: 1 }, maxTimeMS: MAX_MS })
      .sort({ at: -1 })
      .limit(288);
    for await (const snapshot of cursor) {
      for (const row of snapshot.rows || []) {
        const at = Date.parse(row.lastAt);
        if (
          row.namespace !== namespace ||
          !/^[a-f0-9]{64}$/.test(row.id) ||
          !/^(find|aggregate|count|distinct|insert|update|delete|findAndModify)$/.test(row.command) ||
          !Number.isFinite(at) ||
          at < from ||
          at > +now ||
          !Number.isFinite(row.maxMs) ||
          row.maxMs < SLOW_MS
        )
          continue;
        const current = entries.get(row.id) || {
          command: row.command,
          id: row.id.slice(0, 16),
          operators: performance.allowedOperators(row.operators),
          maxMs: 0,
          p95Ms: null,
          samples: 0,
          first: at,
          last: at
        };
        current.maxMs = Math.max(current.maxMs, row.maxMs);
        if (Number.isFinite(row.p95Ms)) current.p95Ms = Math.max(current.p95Ms || 0, row.p95Ms);
        current.first = Math.min(current.first, at);
        current.last = Math.max(current.last, at);
        current.samples++;
        entries.set(row.id, current);
      }
    }
  } catch {
    return { available: false, items: [], thresholdMs: SLOW_MS };
  }
  const items = [...entries.values()]
    .sort((a, b) => b.maxMs - a.maxMs)
    .slice(0, 10)
    .map(row => ({ ...row, first: iso(row.first), last: iso(row.last) }));
  return { available: true, items, thresholdMs: SLOW_MS };
}
async function report(input, connection = mongoose.connection, now = new Date()) {
  const { name: database, collection, col } = await documents.target(input, connection);
  const start = new Date(windowEnd(now) - WATCH);
  const [indexes, slow] = await Promise.all([
    col.listIndexes({ maxTimeMS: MAX_MS }).toArray(),
    slowShapes(connection.db, database, collection, now)
  ]);
  const rows = [];
  const filter = { database, collectionName: collection, bucket: { $gte: start, $lte: now }, expiresAt: { $gt: now } };
  const cursor = connection.db
    .collection(Sample.collection.name)
    .find(filter, {
      projection: {
        bucket: 1,
        measuredAt: 1,
        storageBytes: 1,
        state: 1,
        "nodes.node": 1,
        "nodes.indexes.name": 1,
        "nodes.indexes.count": 1,
        "nodes.indexes.since": 1
      },
      maxTimeMS: MAX_MS
    })
    .sort({ bucket: -1 })
    .limit(721);
  // Retain the most recent data first and flag any truncation rather than inferring zero use.
  const nodes = new Set();
  const names = new Set(currentIndexes(indexes).map(item => item.name));
  let remaining = 80000;
  for await (const row of cursor) {
    row.nodes = (row.nodes || []).filter(part => {
      if (!nodes.has(part.node) && nodes.size >= 16) {
        row.state = "limited";
        return false;
      }
      nodes.add(part.node);
      part.indexes = part.indexes.filter(index => {
        if (!names.has(index.name)) return false;
        if (!remaining) {
          row.state = "limited";
          return false;
        }
        remaining--;
        return true;
      });
      return true;
    });
    rows.push(row);
  }
  return {
    observedAt: iso(now),
    windows: [7, 30].map(days => summarize(rows, indexes, days, now)),
    slow,
    labConfigured: !!process.env.DATABASE_INDEX_LAB_URI
  };
}
module.exports = { report, summarize, slowShapes, storageTrend };
