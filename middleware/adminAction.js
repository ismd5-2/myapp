const AppError = require("../services/appError");

const ACTION_WINDOW_MS = 5 * 60 * 1000;

// The preference and the proof both belong to the verified session and device.
function verified(req) {
  return Boolean(req.authSessionId && req.adminAccessVerified && req.adminActionContext?.device);
}

// Keep the actual verification time separate from the decision to skip a prompt.
function fresh(req, now = Date.now()) {
  const at = req.adminActionContext?.at;
  if (!verified(req) || !at) return false;
  const age = now - new Date(at).getTime();
  return age >= 0 && age < ACTION_WINDOW_MS;
}

function optional(req) {
  return verified(req) && req.adminActionContext.reauthRequired === false;
}

function satisfiesAdminReauth(req, now = Date.now()) {
  return optional(req) || fresh(req, now);
}

function requireAction(req, _res, next) {
  next(satisfiesAdminReauth(req) ? undefined : new AppError(403, "auth.reauthentication_required"));
}

module.exports = { ACTION_WINDOW_MS, fresh, optional, satisfiesAdminReauth, requireAction };
