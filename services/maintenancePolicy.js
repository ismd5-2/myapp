function getConfig(key, fallback = null) {
  const configs = globalThis.configs;
  if (!configs || typeof configs !== "object") return fallback;
  return Object.prototype.hasOwnProperty.call(configs, key) ? configs[key] : fallback;
}

function enabled() { return getConfig("maintenance", false) === true; }
function retryAfter() {
  const value = Number(getConfig("maintenance_retry_after", 300));
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 300;
}
function bypass(req) {
  if (req.user?.role === "admin") return true;
  const requestPath = req.path || req.originalUrl || "/";
  return requestPath === "/api/system/health" || requestPath === "/api/system/ready" || requestPath.startsWith("/api/admin") || requestPath.startsWith("/api/auth/logout");
}
module.exports = { getConfig, enabled, retryAfter, bypass };
