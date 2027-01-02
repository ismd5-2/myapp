/**
 * Nghiệp vụ thống kê truy cập: tổng hợp số liệu, theo dõi người đang online.
 */
const Visit = require("../models/Visit");
const Visitor = require("../models/Visitor");
const Session = require("../models/Session");
const tracking = require("./analyticsToggle");
const attribution = require("./analyticsAttribution");
const traffic = require("./trafficClassification");
const network = require("./analyticsNetwork");
const calendar = require("./analyticsCalendar");
const deviceInfo = require("./deviceInfo");

const ONLINE_TTL_MS = 45 * 1000;
const presence = new Map();

function cleanText(value, max = 500) {
  const text = String(value ?? "").trim();
  return text.slice(0, max);
}

function cleanNumber(value, min = 0, max = 1000000) {
  if (value == null) return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.min(Math.max(number, min), max);
}

function normalizeClient(input = {}) {
  const connection = input.connection && typeof input.connection === "object" ? input.connection : {};
  return {
    screenWidth: cleanNumber(input.screenWidth, 0, 20000),
    screenHeight: cleanNumber(input.screenHeight, 0, 20000),
    viewportWidth: cleanNumber(input.viewportWidth, 0, 20000),
    viewportHeight: cleanNumber(input.viewportHeight, 0, 20000),
    pixelRatio: cleanNumber(input.pixelRatio, 0, 20),
    colorDepth: cleanNumber(input.colorDepth, 0, 64),
    timezone: cleanText(input.timezone, 120),
    language: cleanText(input.language, 80),
    timezoneOffset: cleanNumber(input.timezoneOffset, -1440, 1440),
    platform: cleanText(input.platform, 160),
    ...deviceInfo.hints(input),
    vendor: cleanText(input.vendor, 160),
    cookieEnabled: input.cookieEnabled === true,
    online: input.online !== false,
    touchPoints: cleanNumber(input.touchPoints, 0, 100),
    hardwareConcurrency: cleanNumber(input.hardwareConcurrency, 0, 256),
    deviceMemory: cleanNumber(input.deviceMemory, 0, 1024),
    connection: {
      effectiveType: cleanText(connection.effectiveType, 32),
      downlink: cleanNumber(connection.downlink, 0, 100000),
      rtt: cleanNumber(connection.rtt, 0, 600000),
      saveData: connection.saveData === true
    }
  };
}

function durationSince(createdAt) {
  const created = new Date(createdAt).getTime();
  if (!Number.isFinite(created)) return 0;
  return Math.max(0, Math.min(Date.now() - created, 12 * 60 * 60 * 1000));
}

async function updateActivity(
  {
    visitorId,
    sessionId,
    visitId,
    userId = null,
    path = "",
    pageTitle = "",
    client = {},
    span = null,
    valid = () => true
  },
  leaving = false
) {
  if (!tracking.enabled() || !visitorId || !sessionId || !visitId) return;
  const now = new Date();
  const identity = { _id: visitId, visitorId, sessionId };
  // Socket hello can arrive before the response writer commits the page.
  let visit;
  for (const delay of [0, 60, 200, 600]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (!tracking.enabled() || !valid()) return;
    visit = await Visit.findOne(identity).select("createdAt path client.model client.platformVersion").lean();
    if (visit) break;
  }
  if (!visit || !tracking.enabled() || !valid()) return;
  const normalized = { ...deviceInfo.hints(visit.client), ...normalizeClient(client) };
  const update = {
    $max: { lastActivityAt: now, durationMs: durationSince(visit.createdAt) },
    $set: { pageTitle: cleanText(pageTitle, 300), client: normalized }
  };
  if (leaving) update.$max.endedAt = now;
  if (span) update.$push = { visibleSpans: { $each: [span], $slice: -3000 } };
  const guard = { $or: [{ lastVisitAt: { $lte: visit.createdAt } }, { lastVisitAt: null }] };
  const common = { client: normalized, userId };
  await Promise.all([
    Visit.updateOne(identity, update),
    Visitor.updateOne(
      { visitorId, ...guard },
      {
        $max: { lastSeen: now },
        $set: { ...common, lastPath: visit.path },
        ...(userId ? { $addToSet: { knownUserIds: userId } } : {})
      }
    ),
    Session.updateOne(
      { visitorId, sessionId, ...guard },
      { $max: { lastActivity: now }, $set: { ...common, currentPath: visit.path } }
    )
  ]);
  return visit.path;
}
function endVisit(data) {
  return updateActivity(data, true);
}

function identity(user) {
  if (!user?._id) return null;
  return {
    _id: String(user._id),
    name: cleanText(user.name, 200),
    username: cleanText(user.username, 100),
    email: cleanText(user.email, 200),
    role: cleanText(user.role, 40)
  };
}
function setSource(visitorId, sessionId, source, at = source?.observedAt) {
  const value = presence.get(visitorId),
    time = new Date(at || 0).getTime();
  if (value && value.sessionId === sessionId && time >= (value.sourceSeenAt || 0)) {
    value.source = source;
    value.sourceSeenAt = time;
  }
}
let nextSweep = 0;
function clearPresence() {
  presence.clear();
  nextSweep = 0;
}

function pruneVisitor(visitorId, item, cutoff) {
  for (const [socketId, at] of item.socketActivity) {
    if (at < cutoff) {
      item.sockets.delete(socketId);
      item.socketActivity.delete(socketId);
    }
  }
  if (!item.sockets.size) presence.delete(visitorId);
}

function prunePresence() {
  const now = Date.now();
  nextSweep = now + 1000;
  for (const [visitorId, item] of presence) pruneVisitor(visitorId, item, now - ONLINE_TTL_MS);
}

function connectPresence({ socketId, visitorId, sessionId = "", userId = null, user = null, ip = "", userAgent = "" }) {
  if (!tracking.enabled()) return;
  if (!visitorId || !socketId) return;
  const now = Date.now();
  // Touching one visitor must not walk the full cluster for every heartbeat.
  // Snapshot/export still prune synchronously at the exact TTL boundary.
  if (now >= nextSweep) prunePresence();
  else if (presence.has(visitorId)) pruneVisitor(visitorId, presence.get(visitorId), now - ONLINE_TTL_MS);
  const current = presence.get(visitorId) || {
    visitorId,
    sockets: new Set(),
    socketActivity: new Map(),
    firstConnectedAt: Date.now(),
    lastActivity: Date.now(),
    sessionId: "",
    userId: null,
    path: "",
    pageTitle: "",
    client: {},
    ip: "",
    userAgent: ""
  };
  current.sockets.add(socketId);
  current.socketActivity.set(socketId, now);
  current.lastActivity = now;
  current.sessionId = sessionId || current.sessionId;
  current.identityAt = now;
  current.userId = userId;
  current.user = identity(userId ? user : null);
  current.ip = cleanText(ip, 160) || current.ip;
  current.userAgent = cleanText(userAgent, 1000) || current.userAgent;
  presence.set(visitorId, current);
}

function touchPresence({
  socketId,
  visitorId,
  sessionId = "",
  userId = null,
  user = null,
  ip = "",
  userAgent = "",
  path = "",
  pageTitle = "",
  client = {}
}) {
  if (!tracking.enabled()) return;
  if (!visitorId || !socketId) return;
  connectPresence({ socketId, visitorId, sessionId, userId, user, ip, userAgent });
  const current = presence.get(visitorId);
  if (!current) return;
  current.path = cleanText(path, 500);
  current.pageTitle = cleanText(pageTitle, 300);
  current.client = normalizeClient(client);
}

function disconnectPresence({ socketId, visitorId }) {
  if (!visitorId || !socketId) return;
  const current = presence.get(visitorId);
  if (!current) return;
  current.sockets.delete(socketId);
  current.socketActivity?.delete(socketId);
  if (!current.sockets.size) presence.delete(visitorId);
}

function exportPresence() {
  prunePresence();
  const items = [];
  for (const item of presence.values()) {
    for (const socketId of item.sockets) {
      items.push({
        socketId,
        visitorId: item.visitorId,
        sessionId: item.sessionId,
        userId: item.userId ? String(item.userId) : null,
        user: item.user || null,
        source: item.source || null,
        path: item.path,
        pageTitle: item.pageTitle,
        client: item.client,
        ip: item.ip,
        userAgent: item.userAgent,
        firstConnectedAt: item.firstConnectedAt,
        lastActivity: item.socketActivity?.get(socketId) || item.lastActivity
      });
    }
  }
  return items;
}

function importPresence(items = []) {
  for (const value of Array.isArray(items) ? items : []) {
    if (!value?.visitorId || !value?.socketId) continue;
    const current = presence.get(value.visitorId) || {
      visitorId: value.visitorId,
      sockets: new Set(),
      socketActivity: new Map(),
      firstConnectedAt: Number(value.firstConnectedAt) || Date.now(),
      lastActivity: Number(value.lastActivity) || Date.now(),
      sessionId: "",
      userId: null,
      path: "",
      pageTitle: "",
      client: {},
      ip: "",
      userAgent: ""
    };
    const socketId = String(value.socketId);
    const activityAt = Number(value.lastActivity) || Date.now();
    current.sockets.add(socketId);
    if (!current.socketActivity) current.socketActivity = new Map();
    current.socketActivity.set(socketId, Math.max(current.socketActivity.get(socketId) || 0, activityAt));
    current.firstConnectedAt = Math.min(
      current.firstConnectedAt || Date.now(),
      Number(value.firstConnectedAt) || Date.now()
    );
    current.lastActivity = Math.max(current.lastActivity || 0, Number(value.lastActivity) || 0);
    if (activityAt >= (current.identityAt || 0)) {
      current.sessionId = cleanText(value.sessionId, 120) || current.sessionId;
      current.userId = value.userId || null;
      current.user = identity(value.userId ? value.user : null);
      current.identityAt = activityAt;
      if (value.source) current.source = value.source;
      current.path = cleanText(value.path, 500);
      current.pageTitle = cleanText(value.pageTitle, 300);
      current.client = normalizeClient(value.client || {});
      current.ip = cleanText(value.ip, 160) || current.ip;
      current.userAgent = cleanText(value.userAgent, 1000) || current.userAgent;
    }
    presence.set(value.visitorId, current);
  }
  prunePresence();
}

function onlineSnapshot() {
  if (!tracking.enabled()) return { visitors: 0, connections: 0, items: [] };
  prunePresence();
  const items = [...presence.values()]
    .sort((a, b) => b.lastActivity - a.lastActivity)
    .map(item => ({
      visitorId: item.visitorId,
      sessionId: item.sessionId,
      userId: item.userId ? String(item.userId) : null,
      user: item.user || null,
      source: item.source || null,
      path: item.path,
      pageTitle: item.pageTitle,
      connectedAt: new Date(item.firstConnectedAt),
      lastActivity: new Date(item.lastActivity),
      connections: item.sockets.size,
      ip: item.ip,
      network: network.describe(item.ip),
      deviceInfo: deviceInfo.describe(item.userAgent, item.client),
      userAgent: item.userAgent,
      client: item.client
    }));
  return {
    visitors: items.length,
    connections: items.reduce((sum, item) => sum + item.connections, 0),
    items
  };
}

function startDate(days) {
  const range = Number.isInteger(Number(days)) && +days >= 1 && +days <= 30 ? Number(days) : 7;
  const timezone = calendar.zone();
  const start = new Date(calendar.startOfDay(Date.now(), 1 - range, timezone));
  return { days: range, start, timezone };
}

async function dashboard(days = 7) {
  const range = startDate(days);
  // Historical bot/probe rows stay available for security forensics but never pollute human traffic analytics.
  const match = {
    createdAt: { $gte: range.start },
    isBot: { $ne: true },
    path: { $not: traffic.PROBE_PATH }
  };
  const [
    visitorIds,
    sessions,
    pageViews,
    duration,
    topPages,
    browsers,
    devices,
    operatingSystems,
    recentVisits,
    recentVisitors,
    daily
  ] = await Promise.all([
    Visit.distinct("visitorId", { ...match, visitorId: { $nin: [null, ""] } }),
    Visit.distinct("sessionId", { ...match, sessionId: { $nin: [null, ""] } }).then(items => items.length),
    Visit.countDocuments(match),
    Visit.aggregate([
      { $match: { ...match, durationMs: { $gt: 0 } } },
      { $group: { _id: null, average: { $avg: "$durationMs" }, total: { $sum: "$durationMs" } } }
    ]),
    Visit.aggregate([
      { $match: match },
      {
        $group: {
          _id: "$path",
          pageViews: { $sum: 1 },
          visitorIds: { $addToSet: "$visitorId" },
          averageDurationMs: { $avg: { $cond: [{ $gt: ["$durationMs", 0] }, "$durationMs", null] } },
          totalDurationMs: { $sum: "$durationMs" }
        }
      },
      {
        $project: {
          _id: 0,
          path: "$_id",
          pageViews: 1,
          uniqueVisitors: {
            $size: {
              $filter: {
                input: "$visitorIds",
                as: "id",
                cond: { $and: [{ $ne: ["$$id", null] }, { $ne: ["$$id", ""] }] }
              }
            }
          },
          averageDurationMs: { $round: [{ $ifNull: ["$averageDurationMs", 0] }, 0] },
          totalDurationMs: 1
        }
      },
      { $sort: { pageViews: -1 } },
      { $limit: 20 }
    ]),
    Visit.aggregate([
      { $match: match },
      { $group: { _id: "$browser", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 }
    ]),
    Visit.aggregate([{ $match: match }, { $group: { _id: "$device", count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
    Visit.aggregate([
      { $match: match },
      { $group: { _id: "$os", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 }
    ]),
    Visit.find(match).sort({ createdAt: -1 }).limit(50).populate("userId", "name username email role").lean(),
    Visitor.find({
      lastSeen: { $gte: range.start },
      isBot: { $ne: true },
      lastPath: { $not: traffic.PROBE_PATH }
    })
      .sort({ lastSeen: -1 })
      .limit(50)
      .populate("userId", "name username email role")
      .lean(),
    Visit.aggregate([
      { $match: match },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: range.timezone } },
          pageViews: { $sum: 1 },
          visitors: { $addToSet: "$visitorId" }
        }
      },
      {
        $project: {
          _id: 0,
          date: "$_id",
          pageViews: 1,
          visitors: {
            $size: {
              $filter: {
                input: "$visitors",
                as: "id",
                cond: { $and: [{ $ne: ["$$id", null] }, { $ne: ["$$id", ""] }] }
              }
            }
          }
        }
      },
      { $sort: { date: 1 } }
    ])
  ]);

  const dailyMap = new Map(daily.map(item => [item.date, item]));
  const localStart = Date.parse(calendar.date(range.start, range.timezone));
  const dailySeries = Array.from({ length: range.days }, (_, index) => {
    const key = new Date(localStart + index * calendar.day).toISOString().slice(0, 10);
    return dailyMap.get(key) || { date: key, pageViews: 0, visitors: 0 };
  });

  return {
    days: range.days,
    from: range.start,
    timezone: range.timezone,
    stats: {
      visitors: visitorIds.length,
      sessions,
      pageViews,
      averageDurationMs: Math.round(duration[0]?.average || 0),
      totalDurationMs: Math.round(duration[0]?.total || 0)
    },
    online: onlineSnapshot(),
    topPages,
    browsers,
    devices,
    operatingSystems,
    recentVisits: recentVisits.map(v => ({
      ...v,
      network: network.describe(v.ip),
      deviceInfo: deviceInfo.describe(v.userAgent, v.client),
      referer: attribution.sanitizeReferer(v.referer),
      source: attribution.historical(v)
    })),
    recentVisitors: recentVisitors.map(v => ({
      ...v,
      network: network.describe(v.ip),
      deviceInfo: deviceInfo.describe(v.userAgent, v.client)
    })),
    daily: dailySeries
  };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&");
}

async function visitors({ days = 30, page = 1, limit = 25, query = "" } = {}) {
  const range = startDate(days);
  const safeQuery = cleanText(query, 120);
  const filter = {
    lastSeen: { $gte: range.start },
    isBot: { $ne: true },
    lastPath: { $not: traffic.PROBE_PATH }
  };

  if (safeQuery) {
    const escaped = escapeRegex(safeQuery);
    const accountIds = (
      await require("../models/User")
        .find({ $or: ["name", "username", "email"].map(k => ({ [k]: new RegExp(escaped, "i") })) })
        .select("_id")
        .limit(100)
        .lean()
    ).map(u => u._id);
    filter.$or = [
      "visitorId",
      "ip",
      "browser",
      "os",
      "device",
      "client.model",
      "lastPath",
      "lastSource.kind",
      "lastSource.affiliateName"
    ].map(field => ({
      [field]: new RegExp(escaped, "i")
    }));
    filter.$or.push({ userId: { $in: accountIds } }, { knownUserIds: { $in: accountIds } });
  }

  const skip = (page - 1) * limit;
  const [result] = await Visitor.aggregate([
    { $match: filter },
    { $sort: { lastSeen: -1 } },
    {
      $group: {
        _id: {
          $cond: [{ $gt: [{ $strLenCP: { $ifNull: ["$ip", ""] } }, 0] }, "$ip", { $concat: ["visitor:", "$visitorId"] }]
        },
        ip: { $first: "$ip" },
        visitorId: { $first: "$visitorId" },
        visitorIds: { $addToSet: "$visitorId" },
        userIds: { $addToSet: "$userId" },
        currentUserId: { $first: "$userId" },
        knownUserSets: { $push: { $ifNull: ["$knownUserIds", []] } },
        sources: { $addToSet: "$lastSource" },
        lastSource: { $first: "$lastSource" },
        browser: { $first: "$browser" },
        browserVersion: { $first: "$browserVersion" },
        os: { $first: "$os" },
        osVersion: { $first: "$osVersion" },
        device: { $first: "$device" },
        isBot: { $max: "$isBot" },
        language: { $first: "$language" },
        lastPath: { $first: "$lastPath" },
        userAgent: { $first: "$userAgent" },
        client: { $first: "$client" },
        firstSeen: { $min: "$firstSeen" },
        lastSeen: { $max: "$lastSeen" }
      }
    },
    {
      $addFields: {
        visitorCount: { $size: "$visitorIds" },
        groupKey: "$_id"
      }
    },
    {
      $addFields: {
        userIds: {
          $setUnion: [
            "$userIds",
            { $reduce: { input: "$knownUserSets", initialValue: [], in: { $setUnion: ["$$value", "$$this"] } } }
          ]
        }
      }
    },
    { $sort: { lastSeen: -1 } },
    {
      $facet: {
        items: [
          { $skip: skip },
          { $limit: limit },
          {
            $lookup: {
              from: "visits",
              let: { ids: "$visitorIds" },
              pipeline: [
                { $match: { $expr: { $and: [{ $in: ["$visitorId", "$$ids"] }, { $ne: ["$userId", null] }] } } },
                { $group: { _id: "$userId" } },
                { $limit: 100 }
              ],
              as: "historicalUsers"
            }
          },
          { $addFields: { userIds: { $setUnion: ["$userIds", "$historicalUsers._id"] } } },
          {
            $lookup: {
              from: "users",
              let: { ids: "$userIds" },
              pipeline: [
                { $match: { $expr: { $in: ["$_id", "$$ids"] } } },
                { $project: { _id: 1, name: 1, username: 1, email: 1, role: 1 } }
              ],
              as: "users"
            }
          }
        ],
        meta: [{ $count: "total" }]
      }
    }
  ]);

  return {
    items: (result?.items || []).map(item => ({
      ...item,
      network: network.describe(item.ip),
      deviceInfo: deviceInfo.describe(item.userAgent, item.client),
      currentUser: item.users?.find(u => String(u._id) === String(item.currentUserId)) || null,
      sources: (item.sources || []).filter(Boolean),
      lastSource: item.lastSource || { kind: "unknown", evidence: "legacy" }
    })),
    page,
    limit,
    total: result?.meta?.[0]?.total || 0,
    days: range.days
  };
}

async function visitHistory(match, limit, page) {
  const query = Visit.find(match).sort({ createdAt: -1, _id: -1 });
  if (page !== null) query.skip((page - 1) * limit);
  const rows = await query.limit(limit).populate("userId", "name username email role").lean();
  const items = rows.map(v => ({
    ...v,
    network: network.describe(v.ip),
    deviceInfo: deviceInfo.describe(v.userAgent, v.client),
    referer: attribution.sanitizeReferer(v.referer),
    source: attribution.historical(v)
  }));
  if (page === null) return items;
  return { items, page, limit, total: await Visit.countDocuments(match) };
}
function visitSearch(pattern) {
  if (!pattern) return {};
  return {
    $or: ["path", "pageTitle", "browser", "os", "client.model", "visitorId"].map(field => ({ [field]: pattern }))
  };
}
async function visitorVisits(visitorId, limit = 100, page = null, pattern = null) {
  return visitHistory({ visitorId: cleanText(visitorId, 100), ...visitSearch(pattern) }, limit, page);
}
async function visitorVisitsByIp(ip, limit = 200, page = null, pattern = null) {
  return visitHistory({ ip: cleanText(ip, 160), ...visitSearch(pattern) }, limit, page);
}

async function sources(days = 30) {
  const range = startDate(days),
    rows = await Visit.aggregate([
      { $match: { createdAt: { $gte: range.start }, isBot: { $ne: true }, path: { $not: traffic.PROBE_PATH } } },
      {
        $group: {
          _id: {
            kind: "$source.kind",
            host: "$source.host",
            evidence: "$source.evidence",
            affiliateUserId: "$source.affiliateUserId",
            affiliateName: "$source.affiliateName",
            campaign: "$source.campaign",
            campaignSource: "$source.campaignSource",
            legacyHost: { $cond: [{ $ifNull: ["$source.kind", false] }, "", "$host"] },
            legacyProtocol: { $cond: [{ $ifNull: ["$source.kind", false] }, "", "$protocol"] },
            referer: { $cond: [{ $ifNull: ["$source.kind", false] }, "", "$referer"] }
          },
          count: { $sum: 1 }
        }
      }
    ]);
  const counts = { affiliate: 0, google: 0, facebook: 0, zalo: 0, direct: 0, other: 0, unknown: 0 },
    details = [];
  for (const row of rows) {
    const source = row._id.kind
      ? row._id
      : attribution.historical({
          referer: row._id.referer,
          host: row._id.legacyHost,
          protocol: row._id.legacyProtocol
        });
    const kind = Object.hasOwn(counts, source.kind) ? source.kind : "unknown";
    counts[kind] += row.count;
    details.push({ source: { ...source, kind, referer: undefined }, count: row.count });
  }
  return { sources: counts, details: details.sort((a, b) => b.count - a.count) };
}
module.exports = {
  identity,
  setSource,
  sources,
  ONLINE_TTL_MS,
  normalizeClient,
  updateActivity,
  endVisit,
  connectPresence,
  touchPresence,
  disconnectPresence,
  onlineSnapshot,
  exportPresence,
  importPresence,
  clearPresence,
  dashboard,
  visitors,
  visitorVisits,
  visitorVisitsByIp,
  startDate
};
