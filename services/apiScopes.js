const AppError = require("./appError");
const permissions = require("./adminPermissions");
const SCOPES = [
  "profile.read",
  "profile.write",
  "notifications.read",
  "notifications.write",
  "notifyvn.send",
  "notifyvn.read",
  "config.read",
  "addons.invoke",
  "health.read",
  "backups.read",
  "users.read"
];
const GRANTS = { "health.read": "system.read", "backups.read": "backups.read", "users.read": "users.read" };
function normalize(value = ["profile.read"]) {
  if (!Array.isArray(value) || value.some(item => !SCOPES.includes(item))) throw new AppError(400, "errors.validation");
  return [...new Set(value)];
}
function allowed(user, scopes) {
  return scopes.every(scope => !GRANTS[scope] || permissions.can(user, GRANTS[scope]));
}
function requireScope(scope) {
  return (req, res, next) =>
    req.apiKeyScopes?.includes(scope) && allowed(req.user, [scope]) ? next() : res.apiError(403, "errors.forbidden");
}
module.exports = { SCOPES, normalize, allowed, requireScope };
