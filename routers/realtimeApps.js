const express = require("express");
const { auth, admin } = require("../middleware");
const recent = require("../middleware/recentAuth");
const rateLimit = require("../middleware/rateLimit");
const tables = require("../services/tablePresentation");
const tasks = require("../services/systemTasks");
const audit = require("../services/audit");
const App = require("../models/RealtimeApp");
const AppError = require("../services/appError");
const service = require("../services/realtimeApps/manage");
const probe = require("../services/realtimeApps/probe");
const metrics = require("../services/realtimeApps/metrics");
const access = require("../services/realtimeApps/policy");
function routes(staff) {
  const router = express.Router();
  router.use(auth);
  if (staff) router.use(admin);
  router.use((req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    res.locals.realtimePrivate = true;
    if (!access.configured || (!staff && !access.permitted(req.user)))
      return next(new AppError(403, "errors.forbidden"));
    next();
  });
  router.get("/apps", async (req, res) => res.apiSuccess(await service.list(req.user, req.query, staff)));
  router.get("/apps/:id/history", async (req, res) => {
    const row = await App.exists(service.find(req.user, req.params.id, staff));
    if (!row) throw new AppError(404, "rt.conflict");
    const hours = Number(req.query.hours || 24);
    if (![1, 24, 168].includes(hours)) throw new AppError(400, "errors.validation");
    res.apiSuccess(await metrics.history(req.params.id, hours));
  });
  router.get("/table-presentation", async (req, res) => {
    const { value } = await tables.get();
    res.apiSuccess(tables.resolve(value, staff ? "admin.realtime-apps" : "account.realtime-apps"));
  });
  router.use(rateLimit({ windowMs: 60000, max: 30, scope: staff ? "rt-admin" : "rt-owner" }));
  if (!staff) router.post("/apps/:id/probe", async (req, res) => res.apiSuccess(await probe(req)));
  router.use(recent);
  router.post("/apps/:id", async (req, res) => res.apiSuccess(await service.change(req, staff)));
  if (staff) {
    router.post("/service", async (req, res) => {
      const { action } = req.body;
      if (!["status", "start", "stop", "upgrade", "rollback"].includes(action))
        throw new AppError(400, "errors.validation");
      const result = await audit.operation(req, { action: "realtime.service." + action, resource: "realtime" }, () =>
        tasks.run(
          { kind: "realtime.service", actor: req.user._id, title: "Soketi · " + req.t("rt." + action) },
          async task => {
            await task.update(10, req.t("rt.check"));
            const info = await require("../services/realtimeApps/operations").execute(action);
            await task.update(95, req.t("rt." + action));
            return info;
          }
        )
      );
      res.apiSuccess(result || {});
    });
    router.post("/policy", async (req, res) => {
      const value = await audit.operation(
        req,
        {
          action: "realtime.policy",
          resource: "realtime",
          metadata: { enabled: req.body.enabled, apps: req.body.apps }
        },
        () =>
          tasks.run({ kind: "realtime.policy", title: req.t("rt.policy"), actor: req.user._id }, async task => {
            await task.update(30, req.t("rt.check"));
            const result = await service.configure(req);
            await task.update(90, req.t("rt.saved"));
            return result;
          })
      );
      return res.apiSuccess(value);
    });
  } else router.post("/apps", async (req, res) => res.apiSuccess(await service.create(req), 201));
  return router;
}
module.exports = { account: routes(false), staff: routes(true) };
