const Visit = require("../models/Visit");
const Visitor = require("../models/Visitor");
const Session = require("../models/Session");

const {
  getVisitorId,
  getSessionId
} = require("./analyticsIds");

function getBrowser(userAgent) {
  if (/Edg\//i.test(userAgent)) {
    return "Edge";
  }

  if (/OPR\//i.test(userAgent)) {
    return "Opera";
  }

  if (/SamsungBrowser/i.test(userAgent)) {
    return "Samsung Internet";
  }

  if (/Chrome\//i.test(userAgent)) {
    return "Chrome";
  }

  if (/Firefox\//i.test(userAgent)) {
    return "Firefox";
  }

  if (/Safari\//i.test(userAgent)) {
    return "Safari";
  }

  if (/Dart\/|dart:io/i.test(userAgent)) {
    return "Dart";
  }

  if (/Googlebot/i.test(userAgent)) {
    return "Googlebot";
  }

  return "Other";
}

function getOS(userAgent) {
  if (/Android/i.test(userAgent)) {
    return "Android";
  }

  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return "iOS";
  }

  if (/Windows/i.test(userAgent)) {
    return "Windows";
  }

  if (/Mac OS|Macintosh/i.test(userAgent)) {
    return "macOS";
  }

  if (/Linux/i.test(userAgent)) {
    return "Linux";
  }

  return "Other";
}

function getDevice(userAgent) {
  if (/iPad|Tablet/i.test(userAgent)) {
    return "Tablet";
  }

  if (/Mobile|Android|iPhone/i.test(userAgent)) {
    return "Mobile";
  }

  if (/Windows|Macintosh|Linux/i.test(userAgent)) {
    return "Desktop";
  }

  if (/Dart\/|dart:io/i.test(userAgent)) {
    return "Other";
  }

  return "Other";
}

module.exports = async (req, res, next) => {
  if (req.method !== "GET" || req.path !== "/") {
    return next();
  }

  try {
    const userAgent = req.get("user-agent") || "";

    const visitorId = getVisitorId(req, res);
    const sessionId = getSessionId(req, res);

    const browser = getBrowser(userAgent);
    const os = getOS(userAgent);
    const device = getDevice(userAgent);

    // ================================
    // VISITOR
    // ================================

    await Visitor.findOneAndUpdate(
      { visitorId },
      {
        $set: {
          ip: req.ip,
          userAgent,
          browser,
          os,
          device,
          language: req.get("accept-language") || "",
          lastSeen: new Date()
        },
        $setOnInsert: {
          firstSeen: new Date()
        }
      },
      {
        upsert: true,
        new: true
      }
    );

    // ================================
    // SESSION
    // ================================

    await Session.findOneAndUpdate(
      { sessionId },
      {
        $set: {
          visitorId,
          lastActivity: new Date()
        },
        $setOnInsert: {
          startedAt: new Date()
        }
      },
      {
        upsert: true
      }
    );

    // ================================
    // PAGE VIEW
    // ================================

    await Visit.create({
      visitorId,
      sessionId,

      ip: req.ip,

      userAgent,

      browser,

      os,

      device,

      language: req.get("accept-language") || "",

      referer: req.get("referer") || "",

      path: req.path
    });

  } catch (error) {
    (req.log || console).error("analytics.failed", { error });
  }

  next();
};