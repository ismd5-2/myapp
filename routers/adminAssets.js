"use strict";

const express = require("express");
const auth = require("../middleware/auth");
const permissions = require("../services/adminPermissions");
const trust = require("../services/adminDeviceTrust");
const assets = require("../services/adminBrowserAssets");

const router = express.Router();

router.use((req, res, next) => {
  res.set({ "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "same-origin" });
  next();
});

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
  return res.sendFile(name, {
    root: assets.directory,
    dotfiles: "deny",
    cacheControl: false,
    lastModified: false,
    acceptRanges: false
  });
});

module.exports = router;
