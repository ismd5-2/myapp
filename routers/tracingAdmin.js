const express = require("express");
const permissions = require("../services/permissionEngine");
const monitor = require("../services/traceObservability");
const AppError = require("../services/appError");
const rateLimit = require("../middleware/rateLimit");
const audit = require("../services/audit");

const router = express.Router();
router.use((req, res, next) => {
  if (!permissions.can(req.user, "system.read")) return next(new AppError(403, "errors.forbidden"));
  next();
});
router.use(rateLimit({ windowMs: 60000, max: 40, scope: "admin-trace-monitor" }));
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/overview", (req, res) => res.apiSuccess(monitor.overview()));
router.get("/alerts", async (req, res) =>
  res.apiSuccess(await monitor.alerts({ cursor: req.query.cursor, limit: req.query.limit }))
);
router.get("/trace/:traceId", async (req, res) => res.apiSuccess(await monitor.lookupTrace(req.params.traceId)));
router.put("/policy", async (req, res) => {
  if (!permissions.can(req.user, "system.write")) throw new AppError(403, "errors.forbidden");
  const before = monitor.overview().policy;
  const after = await monitor.updatePolicy(req.body);
  await audit.record(req, {
    action: "tracing.slow_api_policy",
    resource: "system",
    target: "trace-monitor",
    before,
    after
  });
  return res.apiSuccess(after);
});
module.exports = router;
