/**
 * Nghiệp vụ thống kê truy cập: tổng hợp số liệu, theo dõi người đang online.
 */
const Visit = require("../models/Visit");
const Visitor = require("../models/Visitor");
const Session = require("../models/Session");
const tracking = require("./analyticsToggle");
const traffic = require("./trafficClassification");

const ONLINE_TTL_MS = 45 * 1000;
const presence = new Map();

function cleanText(value, max = 500) {
  const text = String(value ?? "").trim();
  return text.slice(0, max);
}

function cleanNumber(value, min = 0, max = 1000000) {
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

async function updateActivity({
  visitorId,
  sessionId,
  visitId,
  userId = null,
  path = "",
  pageTitle = "",
  client = {}
}) {
  if (!tracking.enabled()) return;
  const now = new Date();
  const normalizedClient = normalizeClient(client);
  const visitorUpdate = {
    lastSeen: now,
    lastPath: cleanText(path, 500),
    client: normalizedClient
  };
  if (userId) visitorUpdate.userId = userId;

  const tasks = [];
  if (visitorId) tasks.push(Visitor.updateOne({ visitorId }, { $set: visitorUpdate }));
  if (sessionId) {
    const sessionUpdate = {
      lastActivity: now,
      currentPath: cleanText(path, 500),
      client: normalizedClient
    };
    if (userId) sessionUpdate.userId = userId;
    tasks.push(Session.updateOne({ sessionId }, { $set: sessionUpdate }));
  }
  if (visitId) {
    const visit = await Visit.findById(visitId).select("_id createdAt visitorId");
    if (visit && (!visitorId || visit.visitorId === visitorId)) {
      tasks.push(
        Visit.updateOne(
          { _id: visit._id },
          {
            $set: {
              lastActivityAt: now,
              durationMs: durationSince(visit.createdAt),
              pageTitle: cleanText(pageTitle, 300),
              client: normalizedClient
            }
          }
        )
      );
    }
  }
  await Promise.all(tasks);
}

async function endVisit({ visitorId, sessionId, visitId, userId = null, path = "", pageTitle = "", client = {} }) {
  if (!tracking.enabled()) return;
  await updateActivity({ visitorId, sessionId, visitId, userId, path, pageTitle, client });
  if (!visitId) return;
  const visit = await Visit.findById(visitId).select("_id createdAt visitorId");
  if (!visit || (visitorId && visit.visitorId !== visitorId)) return;
  await Visit.updateOne(
    { _id: visit._id },
    { $set: { endedAt: new Date(), durationMs: durationSince(visit.createdAt) } }
  );
}

function clearPresence() {
  presence.clear();
}

function prunePresence() {
  const cutoff = Date.now() - ONLINE_TTL_MS;
  for (const [visitorId, item] of presence) {
    if (!item.socketActivity)
      item.socketActivity = new Map([...item.sockets].map(socketId => [socketId, item.lastActivity]));
    for (const socketId of [...item.sockets]) {
      if ((item.socketActivity.get(socketId) || 0) < cutoff) {
        item.sockets.delete(socketId);
        item.socketActivity.delete(socketId);
      }
    }
    if (!item.sockets.size) presence.delete(visitorId);
  }
}

function connectPresence({ socketId, visitorId, sessionId = "", userId = null, ip = "", userAgent = "" }) {
  if (!tracking.enabled()) return;
  if (!visitorId || !socketId) return;
  prunePresence();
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
  if (!current.socketActivity) current.socketActivity = new Map();
  current.socketActivity.set(socketId, Date.now());
  current.lastActivity = Date.now();
  current.sessionId = sessionId || current.sessionId;
  current.userId = userId || current.userId;
  current.ip = cleanText(ip, 160) || current.ip;
  current.userAgent = cleanText(userAgent, 1000) || current.userAgent;
  presence.set(visitorId, current);
}

function touchPresence({
  socketId,
  visitorId,
  sessionId = "",
  userId = null,
  ip = "",
  userAgent = "",
  path = "",
  pageTitle = "",
  client = {}
}) {
  if (!tracking.enabled()) return;
  if (!visitorId || !socketId) return;
  connectPresence({ socketId, visitorId, sessionId, userId, ip, userAgent });
  const current = presence.get(visitorId);
  if (!current) return;
  current.lastActivity = Date.now();
  current.socketActivity?.set(socketId, current.lastActivity);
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
    current.sessionId = cleanText(value.sessionId, 120) || current.sessionId;
    current.userId = value.userId || current.userId;
    current.path = cleanText(value.path, 500);
    current.pageTitle = cleanText(value.pageTitle, 300);
    current.client = normalizeClient(value.client || {});
    current.ip = cleanText(value.ip, 160) || current.ip;
    current.userAgent = cleanText(value.userAgent, 1000) || current.userAgent;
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
      path: item.path,
      pageTitle: item.pageTitle,
      connectedAt: new Date(item.firstConnectedAt),
      lastActivity: new Date(item.lastActivity),
      connections: item.sockets.size,
      ip: item.ip,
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
  const allowed = [1, 7, 15, 30];
  const range = allowed.includes(Number(days)) ? Number(days) : 7;
  const now = new Date();
  const local = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  local.setUTCHours(0, 0, 0, 0);
  local.setUTCDate(local.getUTCDate() - (range - 1));
  return { days: range, start: new Date(local.getTime() - 7 * 60 * 60 * 1000) };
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
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "Asia/Ho_Chi_Minh" } },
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
  const localStart = new Date(range.start.getTime() + 7 * 60 * 60 * 1000);
  const dailySeries = Array.from({ length: range.days }, (_, index) => {
    const date = new Date(localStart);
    date.setUTCDate(localStart.getUTCDate() + index);
    const key = date.toISOString().slice(0, 10);
    return dailyMap.get(key) || { date: key, pageViews: 0, visitors: 0 };
  });

  return {
    days: range.days,
    from: range.start,
    timezone: "Asia/Ho_Chi_Minh",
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
    recentVisits,
    recentVisitors,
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
    filter.$or = ["visitorId", "ip", "browser", "os", "device", "lastPath"].map(field => ({
      [field]: new RegExp(escaped, "i")
    }));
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
    { $sort: { lastSeen: -1 } },
    {
      $facet: {
        items: [{ $skip: skip }, { $limit: limit }],
        meta: [{ $count: "total" }]
      }
    }
  ]);

  return {
    items: result?.items || [],
    page,
    limit,
    total: result?.meta?.[0]?.total || 0,
    days: range.days
  };
}

async function visitorVisits(visitorId, limit = 100) {
  return Visit.find({ visitorId: cleanText(visitorId, 100) })
    .sort({ createdAt: -1 })
    .limit(limit)
    .populate("userId", "name username email role")
    .lean();
}

async function visitorVisitsByIp(ip, limit = 200) {
  return Visit.find({ ip: cleanText(ip, 160) })
    .sort({ createdAt: -1 })
    .limit(limit)
    .populate("userId", "name username email role")
    .lean();
}

module.exports = {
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
