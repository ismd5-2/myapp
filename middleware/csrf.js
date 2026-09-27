const AppError = require("../services/appError");
const crypto = require("crypto");

const COOKIE = "csrf_token";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function makeToken() {
  return crypto.randomBytes(32).toString("hex");
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const aa = Buffer.from(a);
  const bb = Buffer.from(b);
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

function tokenFromRequest(req) {
  return req.get("x-csrf-token") || req.body?._csrf || null;
}

function csrf(req, res, next) {
  let cookieToken = req.cookies?.[COOKIE];

  if (!cookieToken) {
    cookieToken = makeToken();
    res.cookie(COOKIE, cookieToken, {
      httpOnly: false,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/"
    });
  }

  req.csrfToken = () => cookieToken;
  res.locals.csrfToken = cookieToken;

  if (SAFE_METHODS.has(req.method)) return next();

  // CSRF protects credentials automatically sent by the browser. Explicit Bearer/API keys are not CSRF-prone.
  const hasExplicitCredential = Boolean(req.get("authorization") || req.get("x-api-key") || req.get("x-tool-key"));
  if (hasExplicitCredential && !req.cookies?.auth_token) return next();

  const requestToken = tokenFromRequest(req);
  if (!safeEqual(cookieToken, requestToken)) {
    return next(new AppError(403, "csrf_error"));
  }

  next();
}

module.exports = csrf;
