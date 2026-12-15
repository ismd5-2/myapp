const express = require("express");
const middleware = require("../middleware");
const scopes = require("../services/apiScopes");
const services = require("../services");
const validation = require("../services/validation");
const apiContract = require("../services/apiContract");
const apiPagination = require("../services/apiPagination");
const AppError = require("../services/appError");
const User = require("../models/User");
const notifyVn = require("../services/notifyVn");
const router = express.Router();
const specification = require("../services/coreApiSpec");
router.get("/", (_req, res) => res.redirect(302, "/open-api"));
router.get("/docs", (_req, res) => res.redirect(302, "/open-api"));
router.get("/openapi.json", (_req, res) => res.json(specification));
router.use("/v1", middleware.apiKeyAuth, services.apiManagement.observe, (req, res, next) =>
  req.path === "/v1/addons" || req.path.startsWith("/v1/addons/")
    ? next() // No per-key request quota for addon APIs; provider capacity still applies.
    : services.apiManagement.limiter(req, res, next)
);
router.use("/v1/addons", scopes.requireScope("addons.invoke"), require("./addonApi"));
require("../services/apiMonitor").addMount("/api/core/v1/addons", [require("./addonApi")]);
router.get("/v1/me", scopes.requireScope("profile.read"), (req, res) => res.apiSuccess(req.user));
router.patch("/v1/me", scopes.requireScope("profile.write"), async (req, res) => {
  const name = validation.text(req.body?.name, { min: 1, max: 200 });
  if (!name) throw new AppError(400, "errors.validation");
  res.apiSuccess(await services.auth.updateProfile(req.user._id, { name }));
});
router.post("/v1/notifyvn", scopes.requireScope("notifyvn.send"), async (req, res) => {
  if (!req.is("application/json")) throw new AppError(400, "errors.validation");
  res.apiSuccess(await notifyVn.send(req.user._id, "API", req.apiKeyId, req.body));
});
router.get("/v1/notifyvn/events", scopes.requireScope("notifyvn.read"), notifyVn.events);
const fcm = require("../services/notifyVnFcm");
const native = handle => async (req, res) => {
  res.locals.mcpPrivate = true;
  res.set("Cache-Control", "private, no-store");
  res.apiSuccess(await handle(req));
};
router.get("/v1/notifyvn/fcm", scopes.requireScope("notifyvn.read"), native(fcm.client));
router.put("/v1/notifyvn/fcm", scopes.requireScope("notifyvn.read"), native(fcm.register));
router.delete("/v1/notifyvn/fcm", scopes.requireScope("notifyvn.read"), native(fcm.remove));
router.get("/v1/notifyvn/snapshot", scopes.requireScope("notifyvn.read"), native(fcm.snapshot));
router.get("/v1/notifications", scopes.requireScope("notifications.read"), async (req, res) =>
  res.apiSuccess(await services.notification.inbox(req.user._id, req.lang, req.query, req.user))
);
router.patch("/v1/notifications/:id/read", scopes.requireScope("notifications.write"), async (req, res) => {
  validation.objectId(req.params.id);
  if (!(await services.notification.markRead(req.user._id, req.params.id, req.user)))
    throw new AppError(404, "notifications.not_found");
  res.apiSuccess(null);
});
router.get("/v1/config", scopes.requireScope("config.read"), async (req, res) =>
  res.apiSuccess(await services.config.getPublic())
);
router.get("/v1/health", scopes.requireScope("health.read"), async (req, res) =>
  res.apiSuccess(await services.systemHealth.snapshot())
);
router.get("/v1/backups", scopes.requireScope("backups.read"), async (req, res) =>
  res.apiSuccess(await services.backup.list())
);
router.get("/v1/users", scopes.requireScope("users.read"), async (req, res) => {
  const { page, limit } = apiContract.pageLimit(req.query);
  const cursor = req.query.cursor;
  const cursorMode = req.query.mode === "cursor" || cursor !== undefined;
  if ((req.query.mode !== undefined && req.query.mode !== "cursor") || (cursorMode && req.query.page !== undefined))
    throw new AppError(400, "errors.validation");
  const rawTotal = req.query.includeTotal;
  if (rawTotal !== undefined && !["true", "false"].includes(rawTotal)) throw new AppError(400, "errors.validation");
  if (!cursorMode && rawTotal === "false") throw new AppError(400, "errors.validation");
  const includeTotal = rawTotal !== "false";
  const direction = apiPagination.order(req.query, "oldest");
  const allowed = ["name", "username", "email", "role", "status", "active", "permissions"];
  const select = apiPagination.fields(req.query.fields, allowed, allowed.join(" "));
  const search = req.query.q;
  if (search !== undefined && (typeof search !== "string" || search.length > 100))
    throw new AppError(400, "errors.validation");
  const filter = search
    ? {
        $or: ["name", "username", "email"].map(field => ({
          [field]: { $regex: "^" + validation.escapeRegex(search.trim()), $options: "i" }
        }))
      }
    : {};
  if (cursor !== undefined) {
    const before = apiPagination.parse({ limit, cursor }, { defaultLimit: 25 }).before;
    filter._id = { [direction === 1 ? "$gt" : "$lt"]: before };
  }
  const query = User.find(filter).select(select).sort({ _id: direction });
  if (!cursorMode) query.skip((page - 1) * limit);
  const rows = await query.limit(limit + (cursorMode ? 1 : 0)).lean();
  const total = includeTotal ? await User.countDocuments(search ? { $or: filter.$or } : {}) : undefined;
  const nextCursor = cursorMode && rows.length > limit ? String(rows[limit - 1]._id) : null;
  res.apiSuccess({
    page,
    limit,
    ...(includeTotal ? { total } : {}),
    items: rows.slice(0, limit),
    ...(cursorMode ? { nextCursor, hasMore: Boolean(nextCursor) } : {})
  });
});
module.exports = router;
