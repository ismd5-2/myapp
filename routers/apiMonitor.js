const express = require("express");
const monitor = require("../services/apiMonitor");
const permissions = require("../services/adminPermissions");
const AppError = require("../services/appError");
const audit = require("../services/audit");

const router = express.Router();
const grant = action => (req, _res, next) =>
  permissions.can(req.user, "api." + action) ? next() : next(new AppError(403, "errors.forbidden"));
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/overview", grant("read"), async (_req, res) =>
  res.apiSuccess({ settings: await monitor.settings(), stats: monitor.stats(), routes: monitor.routes() })
);
router.get("/history", grant("read"), async (req, res) => res.apiSuccess(await monitor.history(req.query)));
router.patch("/settings", grant("write"), async (req, res) => {
  const result = await monitor.updateSettings(req.body, req.user);
  await audit.record(req, {
    action: "api_monitor.recording",
    resource: "api_monitor",
    metadata: { recording: result.record }
  });
  res.apiSuccess(result);
});
router.patch("/routes", grant("write"), async (req, res) => {
  const result = await monitor.toggle(req.body?.id, req.body?.enabled, req.user);
  await audit.record(req, {
    action: "api_monitor.route_toggle",
    resource: "api_monitor",
    target: result.id,
    metadata: { enabled: result.enabled }
  });
  res.apiSuccess(result);
});
module.exports = router;
