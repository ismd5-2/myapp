"use strict";

const express = require("express");
const auth = require("../middleware/auth");
const optionalAuth = require("../middleware/optionalAuth");
const rateLimit = require("../middleware/rateLimit");
const permissions = require("../services/adminPermissions");
const trust = require("../services/adminDeviceTrust");
const frontendI18n = require("../services/frontendI18n");
const assets = require("../services/adminBrowserAssets");

const router = express.Router();

router.use((req, res, next) => {
  res.set({ "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "same-origin" });
  next();
});

router.use(
  optionalAuth,
  rateLimit({
    windowMs: 60_000,
    max: 1200,
    scope: "admin-assets",
    failClosed: process.env.RATE_LIMIT_FAIL_CLOSED === "true"
  })
);

router.get("/{*asset}", auth, async (req, res) => {
  if (!permissions.any(req.user)) return res.apiError(403, "errors.forbidden");
  const name = (req.params.asset || []).join("/");
  const rule = assets.lookup(name);
  if (!rule) return res.apiError(404, "errors.page_not_found");
  if (
    rule.grants &&
    !rule.grants.some(grant => (grant === "*" ? req.user.role === "admin" : permissions.can(req.user, grant)))
  )
    return res.apiError(403, "errors.forbidden");
  if (!rule.entry && !(await trust.authorize(req, res))) return res.apiError(403, "admin_device.required");
  if (req.query.scope !== undefined) {
    return res.json(await frontendI18n.refresh(req, assets.prefix + "/" + name));
  }
  return res.sendFile(name, {
    root:
      process.env.CODE_EDITOR_PREVIEW_SANDBOX === "true" && process.env.STAGING_SANDBOX === "true"
        ? "/seed/current/admin-assets"
        : assets.directory,
    dotfiles: "deny",
    cacheControl: false,
    lastModified: false,
    acceptRanges: false
  });
});

module.exports = router;
