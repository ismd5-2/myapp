const AppError = require("../services/appError");

const stores = new Map();
let sweepCounter = 0;

function clientKey(req, scope) {
  return `${scope}:${req.ip || req.socket?.remoteAddress || "unknown"}`;
}

function sweep(now) {
  if (++sweepCounter % 250 !== 0) return;
  for (const [key, value] of stores) if (value.resetAt <= now) stores.delete(key);
}

function rateLimit({ windowMs = 60_000, max = 60, scope = "global" } = {}) {
  return (req, res, next) => {
    const now = Date.now();
    sweep(now);
    const key = clientKey(req, scope);
    let state = stores.get(key);
    if (!state || state.resetAt <= now) state = { count: 0, resetAt: now + windowMs };
    state.count += 1;
    stores.set(key, state);

    const remaining = Math.max(0, max - state.count);
    res.set("RateLimit-Limit", String(max));
    res.set("RateLimit-Remaining", String(remaining));
    res.set("RateLimit-Reset", String(Math.ceil(state.resetAt / 1000)));
    if (state.count > max) {
      const retryAfter = Math.max(1, Math.ceil((state.resetAt - now) / 1000));
      res.set("Retry-After", String(retryAfter));
      const minutes = Math.floor(retryAfter / 60);
      const seconds = retryAfter % 60;
      const wait = minutes > 0 ? `${minutes}:${String(seconds).padStart(2, "0")}` : `0:${String(seconds).padStart(2, "0")}`;
      return next(new AppError(429, "errors.rate_limited", { wait }));
    }
    next();
  };
}

module.exports = rateLimit;
