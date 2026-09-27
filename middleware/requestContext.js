const crypto = require("crypto");
const logger = require("../services/logger");

module.exports = (req, res, next) => {
  const incoming = req.get("X-Request-ID");
  req.id = incoming && /^[A-Za-z0-9._:-]{1,100}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.set("X-Request-ID", req.id);
  // Never log originalUrl here: query strings may contain password-reset or verification tokens.
  req.log = logger.child({ requestId: req.id, method: req.method, path: req.path });
  const started = process.hrtime.bigint();
  res.once("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
    req.log.debug("request.completed", { statusCode: res.statusCode, durationMs: Math.round(durationMs * 10) / 10 });
  });
  next();
};
