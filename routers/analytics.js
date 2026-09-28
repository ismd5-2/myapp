/**
 * Router thống kê truy cập: /api/admin/analytics/* (chỉ admin).
 */
const express = require("express");
const Visit = require("../models/Visit");
const Visitor = require("../models/Visitor");
const Session = require("../models/Session");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const analytics = require("../services/analytics");
const tracking = require("../services/analyticsToggle");
const audit = require("../services/audit");
const validation = require("../services/validation");

const router = express.Router();
router.use(auth, admin);

router.get("/tracking", (req, res) => res.apiSuccess({ enabled: tracking.enabled() }));
router.put("/tracking", async (req, res, next) => {
  try {
    if (typeof req.body?.enabled !== "boolean") return res.apiError(400, "errors.validation");
    const enabled = await tracking.setEnabled(req.body.enabled);
    await audit.record(req, { action: "analytics.tracking", resource: "analytics", metadata: { enabled } });
    return res.apiSuccess({ enabled });
  } catch (error) {
    next(error);
  }
});

function days(req, fallback = 7) {
  return validation.integer(req.query.days, { min: 1, max: 30, fallback });
}

router.get("/dashboard", async (req, res, next) => {
  try {
    return res.apiSuccess(await analytics.dashboard(days(req)));
  } catch (error) {
    next(error);
  }
});

router.get("/online", (req, res) => {
  return res.apiSuccess(analytics.onlineSnapshot());
});

router.get("/visitors", async (req, res, next) => {
  try {
    const page = validation.integer(req.query.page, { min: 1, fallback: 1 });
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 25 });
    const query = validation.text(req.query.q, { max: 120 }) || "";
    return res.apiSuccess(await analytics.visitors({ days: days(req, 30), page, limit, query }));
  } catch (error) {
    next(error);
  }
});

router.get("/ips/:ip/visits", async (req, res, next) => {
  try {
    const ip = validation.text(req.params.ip, { min: 1, max: 160 });
    const limit = validation.integer(req.query.limit, { min: 1, max: 500, fallback: 200 });
    if (!ip) return res.apiError(400, "errors.validation");
    return res.apiSuccess(await analytics.visitorVisitsByIp(ip, limit));
  } catch (error) {
    next(error);
  }
});

router.get("/visitors/:visitorId/visits", async (req, res, next) => {
  try {
    const visitorId = validation.text(req.params.visitorId, { min: 1, max: 100 });
    const limit = validation.integer(req.query.limit, { min: 1, max: 200, fallback: 100 });
    if (!visitorId) return res.apiError(400, "errors.validation");
    return res.apiSuccess(await analytics.visitorVisits(visitorId, limit));
  } catch (error) {
    next(error);
  }
});

// Compatibility overview used by older admin clients.
router.get("/", async (req, res, next) => {
  try {
    const data = await analytics.dashboard(1);
    const [uniqueVisitors, sessions, pageViews] = await Promise.all([
      Visitor.countDocuments(),
      Session.countDocuments(),
      Visit.countDocuments()
    ]);
    return res.apiSuccess({
      stats: {
        uniqueVisitors,
        sessions,
        pageViews,
        today: {
          visitors: data.stats.visitors,
          sessions: data.stats.sessions,
          pageViews: data.stats.pageViews
        }
      },
      online: data.online,
      recentVisitors: data.recentVisitors.slice(0, 20),
      recentPageViews: data.recentVisits.slice(0, 20)
    });
  } catch (error) {
    next(error);
  }
});

router.get("/daily", async (req, res, next) => {
  try {
    const data = await analytics.dashboard(days(req));
    return res.apiSuccess({
      days: data.days,
      timezone: data.timezone,
      data: data.daily.map(item => ({
        date: item.date,
        activeVisitors: item.visitors,
        newVisitors: 0,
        sessions: 0,
        pageViews: item.pageViews
      }))
    });
  } catch (error) {
    next(error);
  }
});

router.get("/devices", async (req, res, next) => {
  try {
    const data = await analytics.dashboard(days(req, 30));
    return res.apiSuccess({
      devices: data.devices,
      browsers: data.browsers,
      operatingSystems: data.operatingSystems
    });
  } catch (error) {
    next(error);
  }
});

router.get("/sources", async (req, res, next) => {
  try {
    const range = analytics.startDate(days(req, 30));
    const sources = await Visit.aggregate([
      { $match: { createdAt: { $gte: range.start } } },
      { $group: { _id: "$referer", count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ]);
    const result = { direct: 0, google: 0, facebook: 0, zalo: 0, other: 0 };
    for (const item of sources) {
      const referer = String(item._id || "").toLowerCase();
      if (!referer) result.direct += item.count;
      else if (referer.includes("google.")) result.google += item.count;
      else if (referer.includes("facebook.com") || referer.includes("fb.com")) result.facebook += item.count;
      else if (referer.includes("zalo.me") || referer.includes("zaloapp.com")) result.zalo += item.count;
      else result.other += item.count;
    }
    return res.apiSuccess({ sources: result, raw: sources });
  } catch (error) {
    next(error);
  }
});

router.get("/pages", async (req, res, next) => {
  try {
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
    const data = await analytics.dashboard(days(req, 30));
    return res.apiSuccess({ limit, pages: data.topPages.slice(0, limit) });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
