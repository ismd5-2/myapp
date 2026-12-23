/**
 * Quy tắc chế độ bảo trì: ai được đi qua, "admin lane" mở bằng ?admin=1 và cookie riêng.
 */
const productionUpdate = require("./productionUpdate");
const ADMIN_COOKIE = "maintenance_admin";
const ADMIN_COOKIE_TTL_MS = 30 * 60 * 1000;

function getConfig(key, fallback = null) {
  const configs = globalThis.configs;
  if (!configs || typeof configs !== "object") return fallback;
  return Object.prototype.hasOwnProperty.call(configs, key) ? configs[key] : fallback;
}

function enabled() {
  return productionUpdate.active() || getConfig("maintenance", false) === true;
}

function retryAfter() {
  const value = Number(getConfig("maintenance_retry_after", 300));
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 300;
}

function requestPath(req) {
  return String(req.path || req.originalUrl || "/").split("?")[0];
}

function adminEntryRequested(req) {
  const path = requestPath(req);
  return (
    req.method === "GET" &&
    [
      "/login",
      "/auth/login",
      "/forgot-password",
      "/auth/forgot-password",
      "/reset-password",
      "/auth/reset-password",
      "/auth/native-captcha"
    ].includes(path) &&
    String(req.query?.admin || "") === "1"
  );
}

function hasAdminLane(req) {
  return adminEntryRequested(req) || req.cookies?.[ADMIN_COOKIE] === "1";
}

function isAdminAuthPath(req) {
  const path = requestPath(req);
  return [
    "/login",
    "/auth/login",
    "/forgot-password",
    "/auth/forgot-password",
    "/reset-password",
    "/auth/reset-password",
    "/change-language",
    "/api/system/csrf-token",
    "/api/auth/login",
    "/api/auth/login/methods",
    "/api/auth/me",
    "/api/auth/native/captcha/start",
    "/api/auth/native/captcha/info",
    "/api/auth/native/captcha/complete",
    "/auth/native-captcha",
    "/api/auth/login/passkey/options",
    "/api/auth/login/passkey/verify",
    "/api/auth/login/2fa",
    "/api/auth/login/approval",
    "/api/auth/password/forgot",
    "/api/auth/password/reset",
    "/api/auth/logout"
  ].includes(path);
}

function bypass(req) {
  if (req.user?.role === "admin") return true;
  if (req.method === "POST" && requestPath(req) === "/api/auth/native/admin-entry") return true;
  const path = requestPath(req);
  if (path === "/api/system/health" || path === "/api/system/ready") return true;
  return hasAdminLane(req) && isAdminAuthPath(req);
}

function openAdminLane(res) {
  res.cookie(ADMIN_COOKIE, "1", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: ADMIN_COOKIE_TTL_MS,
    path: "/"
  });
}

function clearAdminLane(res) {
  res.clearCookie(ADMIN_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/"
  });
}

module.exports = {
  ADMIN_COOKIE,
  getConfig,
  enabled,
  retryAfter,
  bypass,
  adminEntryRequested,
  hasAdminLane,
  isAdminAuthPath,
  openAdminLane,
  clearAdminLane
};
