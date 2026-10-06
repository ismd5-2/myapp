const mongoose = require("mongoose");
const Visit = require("../models/Visit");
const writer = require("../services/analyticsWriter");
const tracking = require("../services/analyticsToggle");
const Visitor = require("../models/Visitor");
const Session = require("../models/Session");
const { getVisitorId, getSessionId } = require("./analyticsIds");
const traffic = require("../services/trafficClassification");

function browserInfo(userAgent) {
  const patterns = [
    ["Googlebot", /Googlebot\/([\d.]+)/i],
    ["Edge", /Edg\/([\d.]+)/i],
    ["Opera", /OPR\/([\d.]+)/i],
    ["Samsung Internet", /SamsungBrowser\/([\d.]+)/i],
    ["Chrome", /(?:Chrome|CriOS)\/([\d.]+)/i],
    ["Firefox", /(?:Firefox|FxiOS)\/([\d.]+)/i],
    ["Safari", /Version\/([\d.]+).*Safari/i],
    ["Dart", /Dart\/([\d.]+)/i]
  ];
  for (const [name, pattern] of patterns) {
    const match = pattern.exec(userAgent);
    if (match) return { name, version: match[1] || "" };
  }
  return { name: "Other", version: "" };
}

function osInfo(userAgent) {
  let match = /Android\s+([\d.]+)/i.exec(userAgent);
  if (match) return { name: "Android", version: match[1] || "" };
  match = /(?:iPhone|CPU) OS ([\d_]+)/i.exec(userAgent);
  if (match) return { name: "iOS", version: (match[1] || "").replaceAll("_", ".") };
  match = /Windows NT\s+([\d.]+)/i.exec(userAgent);
  if (match) return { name: "Windows", version: match[1] || "" };
  match = /Mac OS X\s+([\d_]+)/i.exec(userAgent);
  if (match) return { name: "macOS", version: (match[1] || "").replaceAll("_", ".") };
  if (/Linux/i.test(userAgent)) return { name: "Linux", version: "" };
  return { name: "Other", version: "" };
}

function getDevice(userAgent) {
  if (/iPad|Tablet/i.test(userAgent)) return "Tablet";
  if (/Mobile|Android|iPhone|iPod/i.test(userAgent)) return "Mobile";
  if (/Windows|Macintosh|Linux/i.test(userAgent)) return "Desktop";
  return "Other";
}

function isBot(userAgent) {
  return traffic.isBot(userAgent);
}

function shouldTrack(req) {
  if (!tracking.enabled()) return false;
  if (req.method !== "GET") return false;
  if (req.user?.role === "admin") return false;
  const path = String(req.path || "/");
  if (
    path.startsWith("/api/") ||
    path.startsWith("/admin") ||
    path.startsWith("/setup") ||
    path.startsWith("/socket.io") ||
    traffic.isProbePath(path) ||
    traffic.isBot(req.get?.("user-agent") || "")
  )
    return false;
  return true;
}

module.exports = (req, res, next) => {
  if (!shouldTrack(req)) return next();

  try {
    const now = new Date();
    const userAgent = req.get("user-agent") || "";
    const visitorId = getVisitorId(req, res);
    const sessionId = getSessionId(req, res);
    const browser = browserInfo(userAgent);
    const os = osInfo(userAgent);
    const device = getDevice(userAgent);
    const bot = isBot(userAgent);
    const userId = req.user?._id || null;
    const path = String(req.path || "/").slice(0, 500);
    const language = String(req.get("accept-language") || "").slice(0, 300);
    const ip = req.ip;
    const host = String(req.get("host") || "").slice(0, 300);
    const protocol = req.protocol;
    const referer = String(req.get("referer") || "").slice(0, 2000);
    const headers = {
      secChUa: String(req.get("sec-ch-ua") || "").slice(0, 500),
      secChUaMobile: String(req.get("sec-ch-ua-mobile") || "").slice(0, 50),
      secChUaPlatform: String(req.get("sec-ch-ua-platform") || "").slice(0, 100),
      dnt: String(req.get("dnt") || "").slice(0, 20),
      saveData: String(req.get("save-data") || "").slice(0, 20)
    };
    const visitId = new mongoose.Types.ObjectId();
    req.analytics = { visitorId, sessionId, visitId: String(visitId) };
    res.set("X-Analytics-Visit-Id", String(visitId));
    res.once("finish", () => {
      if (!tracking.enabled()) return;
      const statusCode = res.statusCode;
      writer.enqueue(async () => {
        if (!tracking.enabled()) return;
        await Promise.all([
          Visitor.findOneAndUpdate(
            { visitorId },
            {
              $set: {
                userId,
                ip,
                userAgent,
                browser: browser.name,
                browserVersion: browser.version,
                os: os.name,
                osVersion: os.version,
                device,
                isBot: bot,
                language,
                lastPath: path,
                lastSeen: now
              },
              $setOnInsert: { firstSeen: now }
            },
            { upsert: true }
          ),
          Session.findOneAndUpdate(
            { sessionId },
            {
              $set: {
                visitorId,
                userId,
                ip,
                userAgent,
                currentPath: path,
                lastActivity: now
              },
              $setOnInsert: { startedAt: now }
            },
            { upsert: true }
          ),
          Visit.create({
            _id: visitId,
            visitorId,
            sessionId,
            userId,
            ip,
            host,
            protocol,
            referer,
            path,
            method: req.method,
            userAgent,
            browser: browser.name,
            browserVersion: browser.version,
            os: os.name,
            osVersion: os.version,
            device,
            isBot: bot,
            language,
            headers,
            lastActivityAt: now,
            statusCode
          })
        ]);
      });
    });
  } catch (error) {
    (req.log || console).error("analytics.failed", { error });
  }

  next();
};

module.exports.browserInfo = browserInfo;
module.exports.osInfo = osInfo;
module.exports.getDevice = getDevice;
module.exports.isBot = isBot;
module.exports.shouldTrack = shouldTrack;
