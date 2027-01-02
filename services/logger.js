/**
 * Logger JSON có lọc bí mật.
 * `clean()` che mật khẩu/token/cookie theo tên field, che credential trong URI, cắt ký tự
 * xuống dòng (chống log injection). Log mức warn/error còn được lưu vào DB và đẩy realtime
 * cho admin; lỗi kèm `alert: true` sẽ kích hoạt kênh cảnh báo.
 */
const mongoose = require("mongoose");
const { context, trace } = require("@opentelemetry/api");
const SystemLog = require("../models/SystemLog");
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const configured = String(
  process.env.LOG_LEVEL || (process.env.NODE_ENV === "production" ? "info" : "debug")
).toLowerCase();
const threshold = LEVELS[configured] || LEVELS.info;
const recent = [];
let alertHandler = null;
function clean(value, key = "", depth = 0) {
  if (/pass(word)?|secret|token|authorization|cookie|(?:api|access|private).?key|pem|credential/i.test(key))
    return "[redacted]";
  if (depth > 4) return "[truncated]";
  if (value instanceof Error)
    return {
      name: value.name,
      message: clean(value.message),
      code: value.code,
      stack: clean(value.stack, "stack", depth + 1),
      command: clean(value.command, "command", depth + 1),
      responseCode: value.responseCode,
      response: clean(value.response, "response", depth + 1),
      cause: value.cause ? clean(value.cause, "cause", depth + 1) : undefined
    };
  if (typeof value === "string")
    return value
      .slice(0, key === "stack" ? 12000 : key === "body" ? 20000 : 4000)
      .replace(/mcpc_[\w-]{43}/g, "[client]")
      .replace(/(\/api\/admin\/core\/(?:zalo|telegram|mcp\/facebook)\/api\/)[\w%-]+/g, "$1[account]")
      .replace(/(\/(?:zalo|telegram-bot|telegram)\/webhook\/)[\w%-]+/g, "$1[bot]")
      .replace(/(\/verify\s+)[\w-]{24}/g, "$1[redacted]")
      .replace(/(Bearer\s+)\S+/gi, "$1[redacted]")
      .replace(/(\b(?:mongodb(?:\+srv)?|https?):\/\/)[^/@\s]+@/gi, "$1[redacted]@")
      .replace(/\/bot\d+(?::|%3A)[^/\s]+/gi, "/bot[redacted]")
      .replace(/\b(password|secret|token|(?:api|access)[_-]?key)\s*[:=]\s*[^\s,}]+/gi, "$1=[redacted]")
      .replace(/((?:[?&]|&amp;)(?:token|key|secret|password|code)=)[^\s&#]+/gi, "$1[redacted]")
      .replace(/[\r\n\u0000-\u001f]/g, " ");
  if (Array.isArray(value)) return value.slice(0, 20).map(item => clean(item, "", depth + 1));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 30)
        .map(([k, v]) => [k, clean(v, k, depth + 1)])
    );
  return value;
}
function publish(payload) {
  try {
    require("./realtime").emitLocalAdmins("system:log", payload);
  } catch {
    /* The log must survive a socket failure. */
  }
}
function write(level, message, meta = {}) {
  if (LEVELS[level] < threshold) return;
  const safeMeta = clean(meta) || {};
  const spanContext = trace.getSpan(context.active())?.spanContext();
  const traceMeta =
    spanContext && /^[a-f0-9]{32}$/.test(spanContext.traceId)
      ? { traceId: spanContext.traceId, spanId: spanContext.spanId }
      : {};
  const runtime = level === "warn" || level === "error" ? require("./journalLogs").origin() : {};
  const payload = {
    ...safeMeta,
    ...traceMeta,
    ...runtime,
    time: new Date().toISOString(),
    level,
    message: clean(message)
  };
  delete payload.alert;
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(JSON.stringify(payload));
  let incident = null;
  if (level === "error" || level === "warn") {
    const groupInput = { ...payload };
    const { groupKey } = require("./incidentWorkspace");
    const host = String(payload.host || require("node:os").hostname());
    const incidentGroupKey = groupKey(groupInput, host);
    const causeKey = groupKey({ ...groupInput, host: "all-nodes" }, "all-nodes");
    Object.assign(payload, { incidentGroupKey, causeKey });
    recent.push(payload);
    if (recent.length > 200) recent.shift();
    if (mongoose.connection.readyState === 1) {
      incident = require("./incidents")
        .capture({ ...groupInput, alert: meta.alert === true })
        .catch(error => {
          console.warn(
            JSON.stringify({
              time: new Date().toISOString(),
              level: "warn",
              message: "incident.capture_failed",
              error: clean(error)
            })
          );
        });
      SystemLog.create({
        time: payload.time,
        level,
        message: payload.message,
        requestId: payload.requestId,
        method: payload.method,
        path: payload.path,
        statusCode: payload.statusCode,
        ...runtime,
        incidentGroupKey,
        causeKey,
        details: Object.fromEntries(
          Object.entries(payload).filter(
            ([key]) =>
              ![
                "time",
                "level",
                "message",
                "requestId",
                "method",
                "path",
                "statusCode",
                ...Object.keys(runtime),
                "incidentGroupKey",
                "causeKey"
              ].includes(key)
          )
        )
      })
        .then(entry => {
          require("./journalHealth").observe("system", true);
          publish({ ...payload, _id: String(entry._id) });
        })
        .catch(error => {
          require("./journalHealth").observe("system", false);
          publish(payload);
          console.warn(
            JSON.stringify({
              time: new Date().toISOString(),
              level: "warn",
              message: "system.log_store_failed",
              error: clean(error)
            })
          );
        });
    } else {
      require("./journalHealth").observe("system", false);
      publish(payload);
    }
  }
  if (level === "error" && meta.alert === true && alertHandler) {
    Promise.resolve()
      .then(() => alertHandler(payload))
      .catch(error => {
        console.warn(
          JSON.stringify({
            time: new Date().toISOString(),
            level: "warn",
            message: "system.alert_failed",
            error: clean(error)
          })
        );
      });
  }
  return incident;
}
module.exports = {
  debug: (message, meta) => write("debug", message, meta),
  info: (message, meta) => write("info", message, meta),
  warn: (message, meta) => write("warn", message, meta),
  error: (message, meta) => write("error", message, meta),
  clean,
  recent: (limit = 50) => recent.slice(-Math.min(Math.max(Number(limit) || 50, 1), 200)).reverse(),
  setAlertHandler(handler) {
    alertHandler = handler;
  },
  child(base = {}) {
    return {
      debug: (message, meta = {}) => write("debug", message, { ...base, ...meta }),
      info: (message, meta = {}) => write("info", message, { ...base, ...meta }),
      warn: (message, meta = {}) => write("warn", message, { ...base, ...meta }),
      error: (message, meta = {}) => write("error", message, { ...base, ...meta })
    };
  }
};
