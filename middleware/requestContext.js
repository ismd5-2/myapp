/**
 * Tạo ngữ cảnh cho mỗi request phục vụ việc debug:
 *   - req.id  : mã request (nhận từ header X-Request-ID nếu hợp lệ, không thì sinh UUID mới).
 *   - req.log : logger đã gắn sẵn requestId/method/path -> mọi log của request đều truy vết được.
 *   - Đo thời gian xử lý và ghi log khi response kết thúc.
 */
const crypto = require("crypto");
const logger = require("../services/logger");
const requestScope = require("../services/requestScope");
const { context, trace } = require("@opentelemetry/api");

module.exports = (req, res, next) => {
  const incoming = req.get("X-Request-ID");
  req.id = incoming && /^[A-Za-z0-9._:-]{1,100}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.set("X-Request-ID", req.id);
  const active = trace.getSpan(context.active())?.spanContext();
  if (active && /^[a-f0-9]{32}$/.test(active.traceId)) {
    req.traceId = active.traceId;
    req.spanId = active.spanId;
    res.set("X-Trace-ID", req.traceId);
  }
  // Never log originalUrl here: query strings may contain password-reset or verification tokens.
  req.log = logger.child({
    requestId: req.id,
    method: req.method,
    path: req.path,
    ...(req.traceId ? { traceId: req.traceId, spanId: req.spanId } : {})
  });
  const started = process.hrtime.bigint();
  res.once("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
    req.log.debug("request.completed", { statusCode: res.statusCode, durationMs: Math.round(durationMs * 10) / 10 });
    require("../services/traceObservability").recordRequest(req, res.statusCode, durationMs);
  });
  requestScope.run(req, next);
};
