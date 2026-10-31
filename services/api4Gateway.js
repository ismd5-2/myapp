const AppError = require("./appError");

// Versions are explicit route families. This is NOT a general-purpose proxy.
const SUPPORTED = Object.freeze({ bff: [1], core: [1] });
const VERSION = "1";

function middleware(req, res, next) {
  res.set("Cache-Control", "private, no-store");
  res.set("Vary", "X-API-Version");
  res.set("X-API-Version", VERSION);
  const supplied = req.get("X-API-Version");
  if (supplied !== undefined && supplied !== VERSION) return next(new AppError(406, "errors.validation"));
  next();
}

function manifest() {
  return {
    bff: { current: 1, supported: SUPPORTED.bff, consumers: ["web", "mobile", "admin"] },
    core: { current: 1, supported: SUPPORTED.core },
    compatibility: "existing-routes-unchanged",
    deprecations: []
  };
}

module.exports = { middleware, manifest, SUPPORTED };
