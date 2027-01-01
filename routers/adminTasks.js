"use strict";

const services = require("../services");
const validation = require("../services/validation");
const AppError = require("../services/appError");
const recentAuth = require("../middleware/recentAuth");

module.exports = function registerTasksRoutes(router) {
  // Legacy endpoints remain available with their original response shape. They are
  // intentionally restricted to system.read; the v2 read model applies domain scope.
  router.get("/system/tasks", async (req, res) => {
    if (!services.permissionEngine.can(req.user, "system.read")) throw new AppError(403, "errors.forbidden");
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 50 });
    return res.apiSuccess(await services.systemTasks.snapshot(limit));
  });

  router.get("/system/tasks/summary", async (req, res) =>
    res.apiSuccess(await services.tasks.readModel.summary({ user: req.user }))
  );
  router.post("/system/tasks/restore-review", recentAuth, async (req, res) =>
    res.apiSuccess(await require("../services/tasks/restoreReview").acknowledge(req))
  );
  router.post("/system/tasks/restore-resume", recentAuth, async (req, res) =>
    res.apiSuccess(await require("../services/recoveryDispatch").resume(req))
  );
  router.get("/system/tasks/list", async (req, res) =>
    res.apiSuccess(await services.tasks.readModel.list({ user: req.user, query: req.query }))
  );
  router.get("/system/tasks/coverage", async (req, res) =>
    res.apiSuccess(await services.tasks.readModel.coverageSummary({ user: req.user }))
  );
  router.get("/system/tasks/coverage/:id", async (req, res) => {
    if (!services.tasks.access.canCoverage(req.user)) throw new AppError(403, "errors.forbidden");
    const item = services.tasks.coverage.detail(req.params.id);
    if (!item) throw new AppError(404, "errors.not_found");
    return res.apiSuccess(item);
  });
  router.get("/system/tasks/locks", async (req, res) =>
    res.apiSuccess(await services.tasks.readModel.locksSummary({ user: req.user, query: req.query }))
  );
  router.get("/system/tasks/analytics", async (req, res) =>
    res.apiSuccess(await services.tasks.readModel.analyticsSummary({ user: req.user, query: req.query }))
  );
  router.get("/system/tasks/stuck", async (req, res) =>
    res.apiSuccess(await services.tasks.readModel.stuck({ user: req.user, query: req.query }))
  );
  router.get("/system/tasks/notifications/preview", (req, res) => {
    if (!services.tasks.access.canSettings(req.user)) throw new AppError(403, "errors.forbidden");
    return res.apiSuccess(services.tasks.notifications.preview());
  });
  router.get("/system/tasks/settings", async (req, res) => {
    if (!services.tasks.access.canSettings(req.user)) throw new AppError(403, "errors.forbidden");
    return res.apiSuccess(await services.tasks.settings.get());
  });
  router.put("/system/tasks/settings", async (req, res) => {
    if (!services.tasks.access.canSettings(req.user)) throw new AppError(403, "errors.forbidden");
    const result = await services.tasks.settings.update(req.body || {});
    await services.audit.record(req, {
      action: "task_center.settings.update",
      resource: "task-center",
      metadata: result
    });
    return res.apiSuccess(result);
  });
  router.post("/system/tasks/bulk-actions", async (req, res) => {
    const action = String(req.body?.action || "");
    if (action !== "archive") throw new AppError(409, "errors.validation");
    const result = await services.tasks.actions.archiveMany({ req, ids: req.body?.ids });
    await services.audit.record(req, {
      action: "task_center.bulk_archive",
      resource: "task-center",
      metadata: { count: result.results.length, succeeded: result.succeeded, failed: result.failed }
    });
    return res.apiSuccess(result);
  });
  router.post(
    "/system/tasks/delete-records",
    recentAuth,
    require("../middleware/rateLimit")({ windowMs: 60000, max: 10, scope: "task-center-delete" }),
    async (req, res) => {
      const { ids, filters, cursor, confirmation } = req.body || {};
      res.set("Cache-Control", "no-store");
      return res.apiSuccess(await services.tasks.actions.deleteMany({ req, ids, filters, cursor, confirmation }));
    }
  );
  router.get("/system/tasks/history", async (req, res) => {
    if (!services.permissionEngine.can(req.user, "system.read")) throw new AppError(403, "errors.forbidden");
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
    const cursor = req.query.cursor ? validation.objectId(req.query.cursor) : null;
    return res.apiSuccess(await services.systemTasks.history({ limit, cursor }));
  });
  router.get("/system/tasks/:id/events", async (req, res) =>
    res.apiSuccess(await services.tasks.readModel.events({ user: req.user, id: req.params.id, query: req.query }))
  );
  router.get("/system/tasks/:id/logs", async (req, res) =>
    res.apiSuccess(await services.tasks.readModel.events({ user: req.user, id: req.params.id, query: req.query }))
  );
  router.get("/system/tasks/:id/steps", async (req, res) =>
    res.apiSuccess(await services.tasks.readModel.steps({ user: req.user, id: req.params.id, query: req.query }))
  );
  router.get("/system/tasks/:id/relations", async (req, res) =>
    res.apiSuccess(await services.tasks.readModel.relations({ user: req.user, id: req.params.id }))
  );
  router.get("/system/tasks/:id", async (req, res) =>
    res.apiSuccess(
      await services.tasks.readModel.get({
        user: req.user,
        id: req.params.id,
        nativeProgress: req.query.nativeProgress === "true",
        preview: req.query.preview === "true"
      })
    )
  );
  router.post("/system/tasks/:id/diagnostics", async (req, res) => {
    const result = await services.tasks.readModel.diagnostics({ user: req.user, id: req.params.id });
    const recorded = await services.audit.record(req, {
      action: "task_center.diagnostics",
      resource: "system-task",
      target: req.params.id,
      metadata: { eventCount: result.events.length, stepCount: result.steps.length, format: "json" }
    });
    if (!recorded) throw new AppError(503, "errors.service_unavailable");
    res.set("Cache-Control", "private, no-store, max-age=0, must-revalidate").set("Expires", "0");
    return res.apiSuccess(result);
  });
  router.get("/system/tasks/:id/diagnostics.zip", async (req, res) => {
    const result = await services.tasks.readModel.diagnostics({ user: req.user, id: req.params.id });
    const archive = await services.tasks.diagnosticsArchive.build(result);
    const recorded = await services.audit.record(req, {
      action: "task_center.diagnostics",
      resource: "system-task",
      target: req.params.id,
      metadata: {
        eventCount: result.events.length,
        stepCount: result.steps.length,
        format: "zip",
        archiveBytes: archive.length,
        serverRetention: "none"
      }
    });
    if (!recorded) throw new AppError(503, "errors.service_unavailable");
    const safeId =
      String(result.task.id || "task")
        .replace(/[^a-f0-9]/gi, "")
        .slice(0, 24) || "task";
    res.set({
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="task-diagnostics-${safeId}.zip"`,
      "Content-Length": String(archive.length),
      "Cache-Control": "private, no-store, max-age=0, must-revalidate",
      Pragma: "no-cache",
      Expires: "0",
      "X-Content-Type-Options": "nosniff"
    });
    return res.send(archive);
  });
  const taskNativeRate = require("../middleware/rateLimit")({
    windowMs: 60000,
    max: 8,
    scope: "task-center-native-action"
  });
  const nativeTaskVerb = req => ["cancel", "retry", "failed_jobs"].includes(req.params.action);
  router.post(
    "/system/tasks/:id/actions/:action",
    (req, res, next) => (nativeTaskVerb(req) ? recentAuth(req, res, next) : next()),
    (req, res, next) => (nativeTaskVerb(req) ? taskNativeRate(req, res, next) : next()),
    async (req, res) => {
      const task = await services.tasks.readModel.getVisibleTask({ user: req.user, id: req.params.id });
      const action = await services.tasks.actions.execute({
        req,
        task,
        action: req.params.action
      });
      await services.audit.record(req, {
        action: "task_center.action." + req.params.action,
        resource: "system-task",
        target: req.params.id,
        metadata: { status: action.status }
      });
      return res.apiSuccess(action, action.nativeAction ? 202 : 200);
    }
  );
  router.delete("/system/tasks/:id", async (req, res) => {
    const permissions = require("../services/adminPermissions");
    if (!permissions.can(req.user, "system.write") || !permissions.can(req.user, "trash.write"))
      throw new AppError(403, "errors.forbidden");
    await services.systemTasks.discardFailed(req, validation.objectId(req.params.id));
    res.apiSuccess(null);
  });
};
