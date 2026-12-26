/**
 * Router thống kê truy cập: /api/admin/analytics/* (chỉ admin).
 */
const express = require("express");
const Visit = require("../models/Visit");
const Visitor = require("../models/Visitor");
const Session = require("../models/Session");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const rateLimit = require("../middleware/rateLimit");
const analytics = require("../services/analytics");
const ipInfo = require("../services/analyticsIpInfo");
const tracking = require("../services/analyticsToggle");
const audit = require("../services/audit");
const validation = require("../services/validation");
const tablePresentation = require("../services/tablePresentation");

const router = express.Router();
router.use(
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  },
  auth,
  admin
);

router.get("/tracking", (req, res) =>
  res.apiSuccess({
    enabled: tracking.enabled(),
    owner: String(req.user._id),
    reports: require("../services/config").get("analytics_reports_enabled", true) !== false
  })
);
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
  if (req.query.days === undefined) return fallback;
  const days = validation.integer(req.query.days, { min: 1, max: 30 });
  if (!days || typeof req.query.days !== "string")
    throw new (require("../services/appError"))(400, "errors.validation");
  return days;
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

// A lookup discloses the selected address to IPinfo. Require an explicit CSRF-protected request.
router.post(
  "/ip-info",
  rateLimit({ scope: "analytics-ip-info", max: 30, keyBy: req => req.user._id, exemptAdmin: false }),
  async (req, res) => res.apiSuccess(await ipInfo.lookup(req.body?.ip))
);

router.get("/ips/:ip/visits", async (req, res, next) => {
  try {
    const ip = validation.text(req.params.ip, { min: 1, max: 160 });
    const limit = validation.integer(req.query.limit, { min: 1, max: 500, fallback: 200 });
    if (!ip) return res.apiError(400, "errors.validation");
    return res.apiSuccess(
      await analytics.visitorVisitsByIp(
        ip,
        limit,
        req.query.page === undefined ? null : validation.integer(req.query.page, { min: 1, max: 100000, fallback: 1 }),
        tablePresentation.pattern(req.query.q)
      )
    );
  } catch (error) {
    next(error);
  }
});

router.get("/visitors/:visitorId/visits", async (req, res, next) => {
  try {
    const visitorId = validation.text(req.params.visitorId, { min: 1, max: 100 });
    const limit = validation.integer(req.query.limit, { min: 1, max: 200, fallback: 100 });
    if (!visitorId) return res.apiError(400, "errors.validation");
    return res.apiSuccess(
      await analytics.visitorVisits(
        visitorId,
        limit,
        req.query.page === undefined ? null : validation.integer(req.query.page, { min: 1, max: 100000, fallback: 1 }),
        tablePresentation.pattern(req.query.q)
      )
    );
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
    return res.apiSuccess(await require("../services/analyticsReport").daily(days(req)));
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
    return res.apiSuccess(await analytics.sources(days(req, 30)));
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

const reports = require("../services/analyticsReport");
const jobs = require("../services/analyticsJobs");
const permissions = require("../services/adminPermissions");
const AppError = require("../services/appError");
router.get("/report", async (req, res) => {
  const data = await reports.cached(req.query, req.user);
  return res.apiSuccess({ ...reports.present(data, req.query), quality: await jobs.health() });
});
router.get("/reports", async (req, res) => res.apiSuccess(await jobs.status(req.user)));
router.put("/reports", async (req, res) => {
  const settings = await jobs.save(req.user, req.body);
  await audit.record(req, {
    action: "analytics.settings",
    resource: "analytics",
    metadata: { frequency: settings.frequency, alerts: settings.alerts }
  });
  return res.apiSuccess(settings);
});
router.get("/digest", async (req, res) => {
  const frequency = req.query.frequency === "weekly" ? "weekly" : "daily";
  return res.apiSuccess(await jobs.bulletin(Date.now(), { frequency, lang: req.query.lang === "en" ? "en" : "vi" }));
});
for (const kind of ["export", "backfill"]) {
  router.post("/" + kind, async (req, res) => {
    const job = await jobs.generate(req.user, "analytics." + kind, req.body || {});
    await audit.record(req, { action: "analytics." + kind, resource: "analytics", metadata: job });
    return res.apiSuccess(job, 202);
  });
}
router.get("/files/:key", async (req, res) => {
  const content = await jobs.download(req.user, req.params.key);
  await audit.record(req, {
    action: "analytics.download",
    resource: "analytics",
    metadata: { taskId: req.params.key }
  });
  res
    .type("text/csv")
    .attachment("analytics-" + req.params.key + ".csv")
    .send(content);
});
router.get("/compare", async (req, res) => {
  const host = typeof req.query.host === "string" ? req.query.host.trim().toLowerCase() : "";
  if (!host || host.length > 253 || !/^[a-z0-9.-]+$/.test(host)) throw new AppError(400, "errors.validation");
  const now = Date.now();
  const period = "7d";
  const range = reports.windowFor({ period: "7", host }, now);
  const stats = await reports.read(range, true);
  const result = {
    host,
    asOf: now,
    period,
    sessions: stats.stats.sessions,
    from: range.start
  };
  if (permissions.can(req.user, "security.read")) {
    try {
      const { edgeSeries, dailyTimeZone } = await require("../services/urlBlocklist").stats({
        host,
        period,
        calendar: "site"
      });
      for (const key of ["cloudflare", "nginx"]) {
        const source = edgeSeries[key],
          values = (source.series || []).filter(d => Number.isFinite(d.count));
        result[key] = {
          state: source.state,
          estimated: source.estimated === true,
          asOf: source.asOf,
          from: source.series?.[0]?.day,
          timezone: dailyTimeZone,
          count: values.length ? values.reduce((a, b) => a + b.count, 0) : null
        };
      }
    } catch {
      result.edgeUnavailable = true;
    }
  }
  if (permissions.can(req.user, "seo.read")) {
    result.google = await require("../services/seoSearchConsole").hostnameAnalytics(host);
  }
  return res.apiSuccess(result);
});
module.exports = router;
