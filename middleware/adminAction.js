// This proof comes only from the active session and its verified Admin device.
// Device trust, login time and password-only reauthentication cannot substitute for it.
const AppError = require("../services/appError");

function fresh(req, now = Date.now()) {
  const at = req.adminActionContext?.at;
  const age = now - new Date(at).getTime();
  return Boolean(req.adminAccessVerified && req.adminActionContext?.device && at && age >= 0 && age < 5 * 60000);
}

function requireAction(req, _res, next) {
  next(fresh(req) ? undefined : new AppError(403, "auth.reauthentication_required"));
}

// Optional step-up only applies to the verified current session and browser.
function optional(req) {
  return Boolean(
    req.authSessionId &&
    req.adminAccessVerified &&
    req.adminActionContext?.device &&
    req.adminActionContext.reauthRequired === false
  );
}

function requireConfiguredAction(req, res, next) {
  if (optional(req)) return next();
  return requireAction(req, res, next);
}

module.exports = { fresh, requireAction, optional, requireConfiguredAction };
