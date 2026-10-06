/** Fixed-window limiter. Redis mode shares atomic counters across app instances; Mongo remains a fallback option. */
const AppError = require("../services/appError");
const stores = new Map();
const MAX_KEYS = 50_000;
const STORE_MODE = String(process.env.RATE_LIMIT_STORE || "memory").toLowerCase();
let sweepCounter = 0;
function sweep(now) {
  if (++sweepCounter % 250 !== 0) return;
  for (const [key, state] of stores) if (state.resetAt <= now) stores.delete(key);
}
function hitMemory(key, windowMs, now) {
  let state = stores.get(key);
  if (!state || state.resetAt <= now) state = { count: 0, resetAt: now + windowMs };
  if (!stores.has(key) && stores.size >= MAX_KEYS) return null;
  state.count++;
  stores.set(key, state);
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
      { new: true, upsert: true }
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
  failClosed = false
} = {}) {
  return (req, res, next) => {
    const now = Date.now();
    sweep(now);
    let key;
    try {
      if (keyBy) {
        const value = keyBy(req);
        if (!value) return next();
        key = `${scope}:${value}`;
      } else key = `${scope}:${req.ip || req.socket?.remoteAddress || "unknown"}`;
    } catch (error) {
      return next(error);
    }
    const limit = typeof max === "function" ? max(req) : max;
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
    if (!["mongo", "redis"].includes(store)) return processState(hitMemory(key, windowMs, now));
    const hitShared = store === "redis" ? hitRedis : hitMongo;
    hitShared(key, windowMs, now).then(state => {
      if (!state && failClosed) return next(new AppError(503, "errors.internal"));
      return processState(state || hitMemory(key, windowMs, now));
    }, next);
  };
}
rateLimit.reset = () => stores.clear();
rateLimit.STORE_MODE = STORE_MODE;
module.exports = rateLimit;
