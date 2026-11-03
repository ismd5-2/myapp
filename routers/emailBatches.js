"use strict";
const router = require("express").Router();
const batches = require("../services/emailBatches");
const permissions = require("../services/permissionEngine");
const validation = require("../services/validation");
const AppError = require("../services/appError");
const audit = require("../services/audit");
router.use((req, _res, next) => {
  if (!permissions.can(req.user, "email.read")) return next(new AppError(403, "errors.forbidden"));
  if (
    (req.path === "/users" || req.path === "/preview" || req.method === "POST") &&
    (!permissions.can(req.user, "email.write") || !permissions.can(req.user, "users.read"))
  )
    return next(new AppError(403, "errors.forbidden"));
  next();
});
router.get("/users", async (req, res) => res.apiSuccess(await batches.recipients(req.query)));
router.post("/preview", async (req, res) => {
  const { draft, total } = await batches.preview(req.body || {});
  res.apiSuccess({ message: draft.message, total });
});
router.post(
  "/",
  require("../middleware/rateLimit")({
    windowMs: 60000,
    max: 10,
    scope: "admin-email-batch",
    keyBy: req => String(req.user._id)
  }),
  async (req, res) => {
    const item = await batches.create(req.body || {}, req.user._id);
    await audit.record(req, {
      action: "email.batch_create",
      resource: "email",
      target: String(item._id),
      metadata: { mode: item.batch.mode, total: item.batch.total }
    });
    res.apiSuccess(item);
  }
);
router.get("/:id/summary", async (req, res) => {
  validation.objectId(req.params.id);
  const item = await require("../models/EmailOutbox").findById(req.params.id).lean();
  if (!item?.batch) throw new AppError(404, "errors.not_found");
  res.apiSuccess((await batches.summaries([item]))[0]);
});
router.get("/:id/recipients", async (req, res) => {
  validation.objectId(req.params.id);
  res.apiSuccess(await batches.listRecipients(req.params.id, req.query));
});
module.exports = router;
