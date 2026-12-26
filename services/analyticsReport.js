"use strict";
const Visit = require("../models/Visit");
const Visitor = require("../models/Visitor");
const Session = require("../models/Session");
const Record = require("../models/AnalyticsRecord");
const traffic = require("./trafficClassification");
const attribution = require("./analyticsAttribution");
const AppError = require("./appError");
const { createHash } = require("node:crypto");
const siteTime = require("./siteTime");
const {
  minute,
  hour,
  day,
  zone,
  date,
  wallTime,
  shiftDays,
  startOfDay,
  floor,
  groups
} = require("./analyticsCalendar");
const cache = new Map();
let inflight = 0;
const invalid = () => {
  throw new AppError(400, "errors.validation");
};
const kinds = ["google", "facebook", "zalo", "affiliate", "direct", "other", "unknown"];
const text = (v, max) => (v === undefined ? "" : typeof v === "string" && v.length <= max ? v.trim() : invalid());
function choice(v, allowed, fallback) {
  if (v === undefined || v === "") return fallback;
  return allowed.includes(v) ? v : invalid();
}
function windowFor(q = {}, now = Date.now()) {
  const period = choice(q.period, ["1", "7", "15", "30", "90", "yesterday", "custom"], "7");
  const timezone = zone();
  const days = period === "yesterday" ? 1 : Number(period);
  let start, end;
  if (period === "custom") {
    const parse = (value, occurrence) => {
      if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) invalid();
      // Chart drill-down identifies which occurrence of a repeated local hour was clicked.
      if (occurrence !== undefined && (typeof occurrence !== "string" || !/^\d{1,13}$/.test(occurrence))) invalid();
      const t = occurrence === undefined ? siteTime.parseInput(value, timezone) : Number(occurrence);
      if (!Number.isFinite(t) || t % minute || siteTime.localInput(t, timezone) !== value) invalid();
      return t;
    };
    start = parse(q.from, q.fromAt);
    end = parse(q.to, q.toAt);
    if (end <= start || end > now + minute || end > shiftDays(start, 90, timezone)) invalid();
    end = Math.min(end, now);
  } else {
    start = startOfDay(now, period === "yesterday" ? -1 : 1 - days, timezone);
    end = period === "yesterday" ? startOfDay(now, 0, timezone) : now;
  }
  if (start >= end) invalid();
  const compare = choice(q.compare, ["previous", "week"], "previous");
  const back = compare === "week" ? 7 : days;
  const fixed = period === "custom" && compare === "previous";
  const priorStart = fixed
    ? start - (end - start)
    : period === "custom"
      ? shiftDays(start, -back, timezone)
      : startOfDay(start, -back, timezone);
  const priorEnd = fixed
    ? start
    : period === "yesterday"
      ? startOfDay(end, -back, timezone)
      : shiftDays(end, -back, timezone);
  const shift = start - priorStart;
  const hourly = days === 1 || end - start <= day;
  const unit = choice(q.unit, ["hour", "day", "week"], hourly ? "hour" : "day");
  const filters = {
    host: text(q.host, 300).toLowerCase(),
    campaign: text(q.campaign, 160),
    source: choice(q.source, kinds, ""),
    landing: text(q.landing, 500),
    device: choice(q.device, ["Mobile", "Desktop", "Tablet", "Other"], ""),
    identity: choice(q.identity, ["guest", "member"], ""),
    path: text(q.path, 500)
  };
  return {
    start,
    end,
    shift,
    priorEnd: priorEnd > priorStart ? priorEnd : end - shift,
    unit,
    filters,
    compare,
    timezone,
    asOf: now
  };
}
function match(start, end) {
  return {
    createdAt: { $gte: new Date(start), $lt: new Date(end) },
    isBot: { $ne: true },
    path: { $not: traffic.PROBE_PATH }
  };
}
function unionMs(spans, start, end) {
  let last = start,
    total = 0;
  for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) {
    const right = Math.min(end, b);
    total += Math.max(0, right - Math.max(last, a));
    last = Math.max(last, right);
  }
  return total;
}
function status(row) {
  if (row.statusCode >= 500) return "errors5";
  if (row.statusCode >= 400) return "errors4";
  if (row.statusCode >= 300) return "redirects";
  if (row.contentPage === true) return "views";
  return row.contentPage == null ? "legacy" : "other";
}
function bucket() {
  return {
    views: 0,
    redirects: 0,
    errors4: 0,
    errors5: 0,
    legacy: 0,
    other: 0,
    requests: 0,
    measured: 0,
    duration: 0,
    people: new Set(),
    visits: new Set()
  };
}
function add(b, v, type) {
  b.requests++;
  b[type]++;
  if (v.visitorId) b.people.add(v.visitorId);
  if (v.sessionId) b.visits.add(v.sessionId);
  if (type === "views" && v.durationMs > 0) {
    b.measured++;
    b.duration += v.durationMs;
  }
}
function metrics({ people, visits, duration, ...rest }, first, start, end) {
  let fresh = 0,
    returning = 0;
  for (const id of people) {
    const at = first.get(id);
    if (at < start) returning++;
    else if (at >= start && at < end) fresh++;
  }
  return {
    ...rest,
    visitors: people.size,
    sessions: visits.size,
    newVisitors: fresh,
    returning,
    unknownVisitors: people.size - fresh - returning,
    averageMs: rest.measured ? Math.round(duration / rest.measured) : null
  };
}
function funnel(sessions) {
  let entered = 0,
    opened = 0,
    completed = 0;
  for (const s of sessions) {
    if (!s.entered) continue;
    entered++;
    if (!s.opened) continue;
    opened++;
    if (s.completed) completed++;
  }
  return { entered, opened, completed, rate: entered ? (completed * 100) / entered : null };
}
function segment(map, key) {
  if (!map.has(key)) map.set(key, { ...bucket(), flows: new Set() });
  return map.get(key);
}
function aggregate(range, first, entries, rows, summaryOnly = false) {
  const { start, end, unit, filters: f, timezone = zone() } = range;
  const total = bucket(),
    bins = groups(start, end, unit, timezone).map(t => ({ ...t, ...bucket() }));
  const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
  const pages = new Map(),
    channels = new Map(),
    flows = new Map(),
    byHit = new Map();
  let index = 0,
    heatUntil = -Infinity,
    heatDay,
    heatHour;
  for (const v of rows) {
    const t = +v.createdAt;
    const entry = entries.get(v.sessionId);
    const observed = v.source?.kind ? v.source : attribution.historical(v);
    const source = entry?.source || { kind: "unknown" };
    const kind = kinds.includes(source.kind) ? source.kind : "unknown";
    const landing = entry?.path || "";
    if (
      (f.source && f.source !== kind) ||
      (f.campaign && f.campaign !== source.campaign) ||
      (f.landing && f.landing !== landing)
    )
      continue;
    if (
      (f.host && f.host !== String(v.host || "").toLowerCase()) ||
      (f.path && f.path !== v.path) ||
      (f.device && v.device !== f.device) ||
      (f.identity && Boolean(v.userId) !== (f.identity === "member"))
    )
      continue;
    const type = status(v);
    add(total, v, type);
    while (index < bins.length - 1 && t >= bins[index].end) index++;
    add(bins[index], v, type);
    if (!summaryOnly) {
      const page = segment(pages, v.path);
      add(page, v, type);
      if (type === "views") {
        // Rows are time-ordered. Resolve the zone once per occupied hour, not per view.
        if (t >= heatUntil) {
          const wall = wallTime(t, timezone);
          const dt = new Date(wall);
          heatDay = (dt.getUTCDay() + 6) % 7;
          heatHour = dt.getUTCHours();
          heatUntil = t + hour - (wall % hour);
        }
        heat[heatDay][heatHour]++;
      }
      byHit.set(observed.kind, (byHit.get(observed.kind) || 0) + 1);
    }
    if (!v.sessionId) continue;
    if (!flows.has(v.sessionId)) {
      const flow = {
        kind,
        campaign: source.campaign || "",
        landing,
        evidence: source.evidence || "legacy",
        device: v.device,
        host: v.host,
        at: t,
        steps: [],
        spans: [],
        last: v.path
      };
      flows.set(v.sessionId, flow);
      if (!summaryOnly) {
        const channel = segment(channels, JSON.stringify([kind, flow.campaign, flow.evidence]));
        channel.flows.add(flow);
        if (entry?.at >= start && entry.at < end && landing === v.path)
          pages.get(v.path).entries = (pages.get(v.path).entries || 0) + 1;
      }
    }
    const s = flows.get(v.sessionId);
    if (!summaryOnly) {
      const channel = channels.get(JSON.stringify([kind, s.campaign, s.evidence]));
      add(channel, v, type);
      s.last = v.path;
      if (s.steps.length < 100)
        s.steps.push({ path: v.path, at: t, type, source: observed.kind, device: v.device, ms: v.durationMs || null });
      else s.truncated = true;
      if (v.visibleSpans) s.spans.push(...v.visibleSpans);
    }
    if (type === "views") {
      if (!s.entered && t === entry?.firstPageAt) s.entered = t;
      if (s.entered && v.path === "/auth/register" && t >= s.entered) s.opened = t;
      if (s.opened && entry.registeredAt >= s.opened && entry.registeredAt < end) s.completed = entry.registeredAt;
    }
  }
  const stats = { ...metrics(total, first, start, end), ...funnel(flows.values()) };
  const series = bins.map(b => metrics(b, first, b.start, b.end));
  if (summaryOnly) return { stats, series };
  let visibleMs = 0;
  const journeys = Array.from(flows.values(), ({ spans, ...s }) => {
    const p = pages.get(s.last);
    p.exits = (p.exits || 0) + 1;
    const ms = unionMs(spans, start, end);
    visibleMs += ms;
    return { ...s, visibleMs: ms };
  }).reverse();
  const table = (map, tag) =>
    Array.from(map, ([key, { flows, ...b }]) => ({ ...metrics(b, first, start, end), ...tag(key, flows) })).sort(
      (a, b) => b.requests - a.requests || String(a.path || a.source).localeCompare(String(b.path || b.source))
    );
  return {
    stats: { ...stats, visibleMs },
    series,
    heat,
    journeys,
    byHit: Object.fromEntries(byHit),
    pages: table(pages, path => ({ path })),
    channels: table(channels, (key, set) => {
      const [source, campaign, evidence] = JSON.parse(key);
      return { source, campaign, evidence, ...funnel(set) };
    })
  };
}
function uid(v) {
  return String(v || "");
}
async function batches(ids, read) {
  const all = Array.from(ids);
  for (let i = 0; i < all.length; i += 1500) await read(all.slice(i, i + 1500));
}
async function read(range, summaryOnly = false) {
  const { start, end, filters: f } = range;
  const filter = match(start, end);
  if (f.path) filter.path = { $eq: f.path, $not: traffic.PROBE_PATH };
  if (f.device) filter.device = f.device;
  if (f.identity) filter.userId = f.identity === "member" ? { $ne: null } : null;
  const first = new Map(),
    entries = new Map(),
    ids = new Set(),
    visitors = new Set(),
    rows = [];
  const projection =
    "visitorId sessionId createdAt statusCode contentPage path userId device host durationMs source.kind source.campaign source.evidence referer protocol" +
    (summaryOnly ? "" : " visibleSpans");
  if (f.host) filter.host = f.host;
  const query = Visit.find(filter)
    .sort({ createdAt: 1, _id: 1 })
    .select(projection)
    .maxTimeMS(18000)
    .allowDiskUse(true);
  if (f.host) query.collation({ locale: "en", strength: 2 });
  const cursor = query.lean().cursor();
  let spans = 0;
  for await (const v of cursor) {
    spans += v.visibleSpans?.length || 0;
    if (rows.length >= 100000 || spans > 300000) throw new AppError(422, "analytics_v3.narrow");
    if (v.visitorId) visitors.add(v.visitorId);
    if (v.sessionId) ids.add(v.sessionId);
    rows.push(v);
  }
  await batches(visitors, async chunk => {
    for (const v of await Visitor.find({ visitorId: { $in: chunk } })
      .select("visitorId firstSeen")
      .lean()) {
      if (v.firstSeen) first.set(v.visitorId, +v.firstSeen);
    }
  });
  await batches(ids, async chunk => {
    for (const s of await Session.find({ sessionId: { $in: chunk } })
      .select("sessionId entry registeredAt firstPageAt")
      .lean()) {
      entries.set(s.sessionId, {
        ...s.entry,
        at: +s.entry?.at,
        firstPageAt: +s.firstPageAt,
        registeredAt: +s.registeredAt
      });
    }
  });
  for (const v of rows) {
    let s = entries.get(v.sessionId);
    if (!s) {
      s = {};
      entries.set(v.sessionId, s);
    }
    if (!s.source) {
      s.source = attribution.historical(v);
      s.path = v.path;
      s.at = +v.createdAt;
    }
  }
  return aggregate(range, first, entries, rows, summaryOnly);
}
async function daily(days) {
  const timezone = zone();
  const end = Date.now(),
    start = startOfDay(end, 1 - days, timezone);
  const rows = await Visit.aggregate([
    { $match: match(start, end) },
    {
      $group: {
        _id: {
          date: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone } },
          visitor: "$visitorId"
        },
        views: { $sum: 1 },
        sessions: { $addToSet: "$sessionId" }
      }
    },
    {
      $lookup: {
        from: Visitor.collection.name,
        localField: "_id.visitor",
        foreignField: "visitorId",
        pipeline: [{ $project: { firstSeen: 1 } }],
        as: "visitor"
      }
    },
    { $project: { views: 1, sessions: 1, firstSeen: { $first: "$visitor.firstSeen" } } }
  ]).allowDiskUse(true);
  const map = new Map(
    groups(start, end, "day", timezone).map(b => {
      const key = date(b.start, timezone);
      return [key, { date: key, activeVisitors: 0, newVisitors: 0, sessions: new Set(), pageViews: 0 }];
    })
  );
  for (const row of rows) {
    const b = map.get(row._id.date);
    b.pageViews += row.views;
    if (row._id.visitor) {
      b.activeVisitors++;
      if (row.firstSeen && date(+row.firstSeen, timezone) === b.date) b.newVisitors++;
    }
    for (const id of row.sessions) if (id) b.sessions.add(id);
  }
  return {
    days,
    from: new Date(start),
    to: new Date(end),
    asOf: new Date(end),
    timezone,
    data: Array.from(map.values(), v => ({ ...v, sessions: v.sessions.size }))
  };
}
function invalidate() {
  cache.clear();
}
function delta(value, before, valid) {
  if (!valid || value == null || before == null) return null;
  return { absolute: value - before, percent: before ? ((value - before) * 100) / before : null };
}
async function coverage(range) {
  const cutoff = +require("./retention").cutoff("analytics");
  const [old, first, losses] = await Promise.all([
    Visit.findOne().sort({ createdAt: 1 }).select("createdAt").lean(),
    Record.findById("measurement").lean(),
    Record.find({
      kind: "gap",
      at: { $gte: new Date(range.start - range.shift - 60000), $lt: new Date(range.end + 60000) }
    })
      .select("at")
      .lean()
  ]);
  const since = Math.max(cutoff, +old?.createdAt || +first?.at || Date.now());
  const classified = !first
    ? await Visit.findOne({ contentPage: { $exists: true } })
        .sort({ createdAt: 1 })
        .select("createdAt")
        .lean()
    : null;
  const measured = +first?.at || +classified?.createdAt || Date.now();
  const intervals = losses.map(i => +i.at);
  const health = require("./analyticsWriter").health();
  if (health.lastLoss) intervals.push(health.lastLoss);
  if (!require("./analyticsToggle").enabled()) intervals.push(Date.now() - 1);
  return { since, measured, intervals };
}
function mark(result, window, info) {
  const { since, measured, intervals } = info;
  const complete = (a, b) => a >= Math.max(since, measured) && !intervals.some(t => t >= a && t < b);
  const ready = complete(window.start, window.end);
  for (const b of result.series) {
    b.complete = complete(b.start, b.end);
    b.missing = b.end <= since || (!b.requests && !b.complete);
  }
  return { ...result, complete: ready, measured: window.end > measured };
}
async function report(window) {
  const info = await coverage(window);
  const before = { ...window, start: window.start - window.shift, end: window.priorEnd ?? window.end - window.shift };
  const current = mark(await read(window), window, info);
  const prior = mark(await read(before, true), before, info);
  const change = {};
  for (const k of Object.keys(current.stats))
    change[k] = delta(current.stats[k], prior.stats[k], current.complete && prior.complete);
  return {
    ...current,
    window,
    prior: { start: before.start, end: before.end, complete: prior.complete, stats: prior.stats },
    change,
    since: info.since,
    measuredAt: info.measured
  };
}
async function cached(q, user) {
  const window = windowFor(q);
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        uid(user._id),
        window.filters,
        window.start,
        window.timezone,
        q.toAt,
        window.unit,
        q.period,
        q.compare,
        q.to,
        require("./retention").days("analytics")
      ])
    )
    .digest("hex");
  const hit = cache.get(key);
  if (hit && hit.expiry > Date.now()) return hit.value;
  if (inflight >= 3) throw new AppError(503, "analytics_v3.busy");
  inflight++;
  const value = report(window).finally(() => {
    inflight--;
  });
  if (cache.size >= 4) cache.delete(cache.keys().next().value);
  cache.set(key, { expiry: Date.now() + 5000, value });
  try {
    const data = await value;
    if (data.journeys.length > 3000 || data.pages.length > 3000) cache.delete(key);
    return data;
  } catch (error) {
    cache.delete(key);
    throw error;
  }
}
function present(data, q) {
  const { pages, channels, journeys, ...result } = data;
  const view = choice(q.view, ["pages", "channels", "journeys", "heat", "overview"], "overview");
  const page = Number(q.page || 1),
    limit = Number(q.limit || 50);
  if (!Number.isInteger(page) || page < 1 || page > 100000 || !Number.isInteger(limit) || limit < 1 || limit > 100)
    invalid();
  const term = text(q.search, 120).toLowerCase();
  const items = { channels, pages, journeys }[view] || pages;
  const rows = term
    ? items.filter(item =>
        [item.path, item.landing, item.source, item.kind, item.campaign, item.last].some(v =>
          v?.toLowerCase().includes(term)
        )
      )
    : items;
  return { ...result, view, items: rows.slice((page - 1) * limit, page * limit), page, limit, total: rows.length };
}
module.exports = {
  mark,
  daily,
  windowFor,
  aggregate,
  delta,
  unionMs,
  funnel,
  status,
  match,
  read,
  coverage,
  report,
  cached,
  present,
  invalidate,
  groups,
  hour,
  day,
  get zone() {
    return zone();
  },
  floor,
  date
};
