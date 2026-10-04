/** Core administration grants. Administrators retain every capability. */
const AppError = require("./appError");
const GRANTS = [
  "users.read",
  "users.write",
  "settings.read",
  "settings.write",
  "layout.read",
  "layout.write",
  "layout.code",
  "languages.read",
  "languages.write",
  "backups.read",
  "backups.write",
  "audit.read",
  "email.read",
  "email.write",
  "system.read",
  "system.write",
  "updates.read",
  "updates.write",
  "cron.read",
  "cron.write",
  "analytics.read",
  "notifications.write",
  "addons.manage"
];
function can(user, grant) {
  return (
    !!user &&
    (user.role === "admin" ||
      (GRANTS.includes(grant) &&
        (user.permissions?.admin?.includes(grant) ||
          (grant.endsWith(".read") && user.permissions?.admin?.includes(grant.replace(/\.read$/, ".write"))))))
  );
}
function any(user) {
  return !!user && (user.role === "admin" || user.permissions?.admin?.some(grant => GRANTS.includes(grant)));
}
function normalize(value) {
  if (!Array.isArray(value) || value.some(grant => !GRANTS.includes(grant)))
    throw new AppError(400, "errors.validation");
  return [...new Set(value)];
}
function forRequest(req) {
  const url = String(req.originalUrl || req.path || "").split("?")[0];
  if (url === "/admin" || url === "/api/admin" || url === "/api/admin/" || url === "/api/admin/permissions")
    return null;
  const read = ["GET", "HEAD"].includes(req.method) || /\/layout\/preview$/.test(url);
  const modules = [
    [/\/layout(?:\/|$)|\/site-assets/, "layout"],
    [/\/site-code/, "layout"],
    [/\/languages/, "languages"],
    [/\/users/, "users"],
    [/\/backups/, "backups"],
    [/\/audit/, "audit"],
    [/\/emails|\/outbox|\/smtp|\/email-templates/, "email"],
    [/\/analytics/, "analytics"],
    [/\/notifications/, "notifications"],
    [/\/addons/, "addons"],
    [/\/cron/, "cron"],
    [/\/updates/, "updates"],
    [/\/configs|\/site-settings/, "settings"]
  ];
  const resource = modules.find(([pattern]) => pattern.test(url))?.[1] || "system";
  if (resource === "addons") return "addons.manage";
  if (resource === "audit" || resource === "analytics") return resource + ".read";
  if (resource === "notifications") return "notifications.write";
  if (/\/site-code/.test(url) && !read) return "layout.code";
  return resource + (read ? ".read" : ".write");
}
module.exports = { GRANTS, can, any, normalize, forRequest };
