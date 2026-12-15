/** Fixed-window limiter. Redis mode shares atomic counters across app instances; Mongo remains a fallback option. */
const AppError = require("../services/appError");
const requestRateLimits = require("../services/requestRateLimits");
const stores = new Map();
const observationStores = new Map();
const MAX_KEYS = 50_000;
const STORE_MODE = String(process.env.RATE_LIMIT_STORE || "memory").toLowerCase();
const ADMIN_AUTH_PATHS = [
  /^\/(?:auth\/)?(?:login|login-approvals)(?:\/|$)/i,
  /^\/api\/auth\/(?:login|login-approvals|2fa|native|reauthenticate)(?:\/|$)/i,
  /^\/api\/auth\/admin-access\/(?:password|passkey)(?:\/|$)/i,
  /^\/api\/auth\/social\/(?:[^/]+\/(?:start|callback)|complete)(?:\/|$)/i,
  /^\/api\/admin\/users\/[^/]+\/2fa(?:\/|$)/i
];
let sweepCounter = 0;
function sweep(now) {
  if (++sweepCounter % 250 !== 0) return;
  for (const target of [stores, observationStores])
    for (const [key, state] of target) if (state.resetAt <= now) target.delete(key);
}
function hitMemory(key, windowMs, now, target = stores) {
  let state = target.get(key);
  if (!state || state.resetAt <= now) state = { count: 0, resetAt: now + windowMs };
  if (!target.has(key) && target.size >= MAX_KEYS) return null;
  state.count++;
  target.set(key, state);
  return state;
}
async function hitRedis(key, windowMs, now) {
  try {
    return await require("../services/realtimeCluster").hitRateLimit(key, windowMs, now);
  } catch (error) {
    require("../services/logger").warn("ratelimit.store_failed", { error, store: "redis" });
    return null;
  }
}

async function hitMongo(key, windowMs, now) {
  const mongoose = require("mongoose");
  if (mongoose.connection.readyState !== 1) return null;
  const Model = require("../models/RateLimitHit");
  const resetAt = new Date((Math.floor(now / windowMs) + 1) * windowMs);
  try {
    // A new window gets a new key: no reset race and one atomic upsert per hit.
    const id = `${key}:${Math.floor(now / windowMs)}`;
    const doc = await Model.findOneAndUpdate(
      { _id: id },
      { $inc: { count: 1 }, $setOnInsert: { resetAt } },
      { returnDocument: "after", upsert: true }
    ).lean();
    return { count: doc.count, resetAt: doc.resetAt.getTime() };
  } catch (error) {
    require("../services/logger").warn("ratelimit.store_failed", { error, store: "mongo" });
    return null;
  }
}
function formatWait(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
function rateLimit({
  windowMs = 60_000,
  max = 60,
  scope = "global",
  keyBy = null,
  store = STORE_MODE,
  failClosed = false,
  managed = false,
  optional = false,
  exemptAdmin = true
} = {}) {
  return (req, res, next) => {
    if (exemptAdmin && req.user?.role === "admin" && req.authSessionId && !req.apiKeyId) {
      const path = (req.originalUrl || req.path || "").split("?", 1)[0];
      if (!ADMIN_AUTH_PATHS.some(pattern => pattern.test(path))) return next();
    }
    if (optional && !requestRateLimits.applies(scope)) return next();
    const now = Date.now();
    sweep(now);
    const policy = managed ? requestRateLimits.get(scope) : null;
    const duration = policy ? policy.windowMinutes * 60_000 : windowMs;
    // Keep current counters for the default duration, and isolate buckets for other durations.
    const bucketScope = policy && policy.windowMinutes !== policy.defaultWindowMinutes ? `${scope}@${duration}` : scope;
    let key;
    try {
      if (keyBy) {
        const value = keyBy(req);
        if (!value) return next();
        key = `${bucketScope}:${value}`;
      } else key = `${bucketScope}:${req.ip || req.socket?.remoteAddress || "unknown"}`;
    } catch (error) {
      return next(error);
    }
    const candidate = managed && requestRateLimits.proposal(scope);
    if (candidate) {
      const window = candidate.windowMinutes * 60_000;
      const candidateKey = "observe:" + candidate.revision + ":" + key;
      const threshold = typeof max === "function" ? (max(req) ?? candidate.requests) : candidate.requests;
      const observe = state => {
        if (state && state.count > threshold) requestRateLimits.observe(scope, candidate.revision);
      };
      if (store === "mongo" || store === "redis") {
        const hit = store === "mongo" ? hitMongo : hitRedis;
        void hit(candidateKey, window, now).then(observe);
      } else observe(hitMemory(candidateKey, window, now, observationStores));
    }
    if (optional && !policy.configured) return next();
    const limit = typeof max === "function" ? (max(req) ?? policy?.requests) : (policy?.requests ?? max);
    // Keep synchronous memory behavior for existing callers/tests.
    const processState = state => {
      if (!state) return next(new AppError(429, "errors.rate_limited", { wait: "1:00" }));
      res.set("RateLimit-Limit", String(limit));
      res.set("RateLimit-Remaining", String(Math.max(0, limit - state.count)));
      res.set("RateLimit-Reset", String(Math.ceil(state.resetAt / 1000)));
      if (state.count > limit) {
        const retryAfter = Math.max(1, Math.ceil((state.resetAt - now) / 1000));
        res.set("Retry-After", String(retryAfter));
        return next(new AppError(429, "errors.rate_limited", { wait: formatWait(retryAfter) }));
      }
      return next();
    };
    if (!["mongo", "redis"].includes(store)) return processState(hitMemory(key, duration, now));
    const hitShared = store === "redis" ? hitRedis : hitMongo;
    hitShared(key, duration, now).then(state => {
      if (!state && failClosed) return next(new AppError(503, "errors.internal"));
      return processState(state || hitMemory(key, duration, now));
    }, next);
  };
}
rateLimit.reset = () => {
  stores.clear();
  observationStores.clear();
};
rateLimit.STORE_MODE = STORE_MODE;
module.exports = rateLimit;
