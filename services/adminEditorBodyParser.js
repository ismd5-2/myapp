"use strict";
const express = require("express");
const auth = require("../middleware/auth");
const json = express.json({ limit: Infinity });
const form = express.urlencoded({ extended: false, limit: Infinity, parameterLimit: Number.MAX_SAFE_INTEGER });
// Verify the full Admin role before allocating editor bodies without an application size quota.
module.exports = (req, res, next) => {
  if (/^\/api\/admin\/studio-transfer(?:\/|$)/i.test(req.path)) return next();

  // Bulk data transfer has its own bounded parser; editor quotas do not apply.
  if (/^\/api\/admin\/core\/database-explorer\/transfer\/(?:export|preview|apply)\/?$/i.test(req.path)) return next();

  if (
    !/^\/api\/(?:admin(?:\/|$)|fragments\/modal(?:\/site\/announcement)?\/?$)/i.test(req.path) ||
    (!req.is("application/json") && !req.is("application/x-www-form-urlencoded"))
  )
    return next();
  if (/^\/api\/fragments\//i.test(req.path)) {
    const token = require("../middleware/token").getAuthToken(req);
    if (!token) return next();
    require("./auth")
      .verifyRequest(req, token)
      .then(verified => {
        require("./accountControl").assertAccess(verified.user);
        if (verified.user.role !== "admin") return next();
        req.user = verified.user;
        req.authSessionId = verified.sessionId;
        (req.is("application/json") ? json : form)(req, res, next);
      })
      .catch(() => next());
    return;
  }
  auth(req, res, error => {
    if (error) return next(error);
    if (req.user?.role !== "admin") return next();
    require("./adminDeviceTrust")
      .authorize(req, res)
      .then(verified => {
        if (!verified) return next(new (require("./appError"))(403, "admin_device.required"));
        (req.is("application/json") ? json : form)(req, res, next);
      })
      .catch(next);
  });
};
