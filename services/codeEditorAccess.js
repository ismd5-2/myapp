"use strict";
const User = require("../models/User");
const permissions = require("./adminPermissions");
const account = require("./accountControl");
const trust = require("./adminDeviceTrust");
const { satisfiesAdminReauth } = require("../middleware/adminAction");
const AppError = require("./appError");

// Check the live grant even when the HTTP request or Socket.IO session
// originally carried a cached authentication decision.
async function verify(req, { admin = false, recent = true } = {}) {
  const user = await User.findById(req.user?._id).lean();
  if (!user || (admin && user.role !== "admin") || !permissions.can(user, "layout.code"))
    throw new AppError(403, "errors.forbidden");
  account.assertAccess(user);
  const active = { user, authSessionId: req.authSessionId, cookies: req.cookies };
  if (!(await trust.authorize(active))) throw new AppError(403, "admin_device.required");
  if (recent && !satisfiesAdminReauth(active)) throw new AppError(403, "auth.reauthentication_required");
  return active;
}
module.exports = { verify };
