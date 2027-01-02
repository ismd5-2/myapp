"use strict";
const router = require("express").Router();
const access = require("../services/codeEditorAccess");
const permissions = require("../services/adminPermissions");
const manager = require("../services/packages/manager");
const inspect = require("../services/packages/inspect");
const { requireAction } = require("../middleware/adminAction");
const audit = require("../services/audit");
const AppError = require("../services/appError");
const rateLimit = require("../middleware/rateLimit");
router.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (!permissions.can(req.user, "updates.read")) throw new AppError(403, "errors.forbidden");
  next();
});
router.get("/", async (req, res) => res.apiSuccess(await manager.inventory(req.query.scope || "core", req.user)));
router.use(requireAction, async (req, res, next) => {
  if (req.user.role !== "admin" || !permissions.can(req.user, "updates.write"))
    throw new AppError(403, "errors.forbidden");
  await access.verify(req, { admin: true });
  next();
});
router.use(rateLimit({ scope: "package-manager", windowMs: 60000, max: 35, failClosed: true }));
const actions = {
  scan: req => manager.refresh(req.body?.scope),
  settings: manager.settings,
  preview: req => manager.plan(req, false),
  publish: req => manager.plan(req, true),
  detail: req => inspect.detail(req.body?.scope, req.body?.name),
  analyze: inspect.analyze,
  sources: inspect.sources,
  logs: req => inspect.logs(req.body?.id)
};
for (const [key, handler] of Object.entries(actions)) {
  router.post("/" + key, async (req, res) => {
    if (
      !(await audit.record(req, {
        action: "packages." + key,
        resource: "packages",
        target: req.body?.scope === "soketi" ? "soketi" : "core"
      }))
    )
      throw new AppError(503, "code_editor.audit_failed");
    res.apiSuccess(await handler(req));
  });
}
module.exports = router;
