const express = require("express");
const middleware = require("../middleware");
const scopes = require("../services/apiScopes");
const services = require("../services");
const validation = require("../services/validation");
const AppError = require("../services/appError");
const User = require("../models/User");
const router = express.Router();
const paths = {};
for (const [path, method, scope, description] of [
  ["/me", "get", "profile.read", "Read your own profile"],
  ["/me", "patch", "profile.write", "Update your own display name"],
  ["/notifications", "get", "notifications.read", "Read your own notifications"],
  ["/notifications/{id}/read", "patch", "notifications.write", "Mark your own notification as read"],
  ["/config", "get", "config.read", "Read public website configuration"],
  ["/health", "get", "health.read", "Read system health (requires system.read administration grant)"],
  ["/backups", "get", "backups.read", "List backups (requires backups.read administration grant)"],
  ["/users", "get", "users.read", "List users (requires users.read administration grant)"]
]) {
  paths[path] ||= {};
  paths[path][method] = {
    summary: description,
    "x-required-scope": scope,
    parameters: path.includes("{id}") ? [{ in: "path", name: "id", required: true, schema: { type: "string" } }] : [],
    responses: {
      200: { description: "JSON API envelope: status, code, message, data" },
      401: { description: "Invalid, revoked or expired key" },
      403: { description: "Missing scope or administration grant" },
      429: { description: "Per-key minute quota or global IP limit exceeded; Retry-After and RateLimit headers" },
      503: { description: "Shared quota store unavailable" }
    }
  };
}
paths["/me"].patch.requestBody = {
  required: true,
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: { name: { type: "string", minLength: 1, maxLength: 200 } },
        required: ["name"]
      }
    }
  }
};
router.get("/openapi.json", (req, res) =>
  res.json({
    openapi: "3.0.3",
    info: {
      title: "Core API",
      version: require("../package.json").version,
      description:
        "Header-only API keys. Select scopes and expiry in your security profile. Pagination: page and limit (maximum 100). Never put keys in URLs."
    },
    servers: [{ url: "/api/core/v1" }],
    components: { securitySchemes: { ApiKey: { type: "apiKey", in: "header", name: "X-API-Key" } } },
    security: [{ ApiKey: [] }],
    paths
  })
);
router.use("/v1", middleware.apiKeyAuth, services.apiManagement.observe, services.apiManagement.limiter);
router.get("/v1/me", scopes.requireScope("profile.read"), (req, res) => res.apiSuccess(req.user));
router.patch("/v1/me", scopes.requireScope("profile.write"), async (req, res) => {
  const name = validation.text(req.body?.name, { min: 1, max: 200 });
  if (!name) throw new AppError(400, "errors.validation");
  res.apiSuccess(await services.auth.updateProfile(req.user._id, { name }));
});
router.get("/v1/notifications", scopes.requireScope("notifications.read"), async (req, res) =>
  res.apiSuccess(await services.notification.inbox(req.user._id, req.lang, req.query))
);
router.patch("/v1/notifications/:id/read", scopes.requireScope("notifications.write"), async (req, res) => {
  validation.objectId(req.params.id);
  if (!(await services.notification.markRead(req.user._id, req.params.id)))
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
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25)),
    page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  res.apiSuccess({
    page,
    limit,
    total: await User.countDocuments(),
    items: await User.find({})
      .select("name username email role status active permissions")
      .sort({ _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean()
  });
});
module.exports = router;
