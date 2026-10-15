"use strict";
/** Shared, display-only QuangIT log formatter. Structured JSON storage/transport stays unchanged. */
(() => {
  if (window.QuangLogFormatter) return;

  const colors = {
    info: ["info", "information-5"],
    error: ["danger", "cross-circle"],
    warn: ["warning", "warning-2"],
    debug: ["secondary", "code"],
    log: ["secondary", "document"]
  };
  const events = {
    "cache.initialized": "cache_initialized",
    "cache.initialization_failed": "cache_failed",
    "cache.initialize_failed": "cache_failed",
    "cache.failed": "cache_failed",
    "request.completed": "request_completed",
    "request.failed": "request_failed",
    "request.rejected": "request_rejected"
  };
  const excluded = new Set([
    "time",
    "timestamp",
    "level",
    "message",
    "error",
    "stack",
    "alert",
    "requestId",
    "details",
    "_id",
    "__v"
  ]);

  function parse(value, timestamp = "") {
    const raw = typeof value === "string" ? value : JSON.stringify(value);
    let data = null;
    if (value && typeof value === "object" && !Array.isArray(value)) data = value;
    else if (typeof value === "string" && value.trimStart().startsWith("{")) {
      try {
        const parsed = JSON.parse(value);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed;
      } catch {}
    }
    if (!data) return { time: timestamp, level: "log", message: String(value ?? ""), meta: {}, raw };
    const meta = { ...data, ...(data.details && typeof data.details === "object" ? data.details : {}) };
    return {
      time: data.time || data.timestamp || timestamp,
      level: ["info", "error", "warn", "debug"].includes(data.level) ? data.level : "log",
      message: String(data.message ?? data.event ?? raw),
      meta,
      raw
    };
  }

  function time(value) {
    const date = new Date(value);
    if (!value || Number.isNaN(date.getTime())) return "";
    const pad = n => String(n).padStart(2, "0");
    // Source log timestamps are UTC: show their original clock (e.g. 04:29Z -> 04:29).
    return (
      [pad(date.getUTCHours()), pad(date.getUTCMinutes()), pad(date.getUTCSeconds())].join(":") +
      " " +
      [pad(date.getUTCDate()), pad(date.getUTCMonth() + 1), date.getUTCFullYear()].join("/")
    );
  }

  function translate(log, t) {
    if (log.message === "cache.initialized" && log.level === "error") return t("cache_failed");
    const event = events[log.message];
    return event ? t(event) : log.message;
  }

  function summary(log) {
    if (log.message.startsWith("cache.") && log.meta.redis != null) return "redis: " + String(log.meta.redis);
    const values = [];
    for (const [key, value] of Object.entries(log.meta)) {
      if (
        excluded.has(key) ||
        /pass(word)?|secret|token|cookie|authorization|credential|(?:api|access).?key/i.test(key)
      )
        continue;
      if (value === null || typeof value === "object" || (typeof value === "string" && value.length > 90)) continue;
      values.push(key + ": " + String(value));
      if (values.length === 3) break;
    }
    return values.join(", ");
  }

  function element(tag, value = "", cls = "") {
    const node = document.createElement(tag);
    node.textContent = String(value ?? "");
    if (cls) node.className = cls;
    return node;
  }

  function row(value, t, options = {}) {
    const log = value && Object.hasOwn(value, "meta") && Object.hasOwn(value, "raw") ? value : parse(value);
    const line = element("div", "", "d-flex flex-wrap align-items-start gap-2 py-2 border-bottom border-gray-200");
    line.dataset.logLevel = log.level;
    if (options.raw) {
      const raw = element("span", log.raw, "font-monospace fs-7 text-break");
      raw.style.whiteSpace = "pre-wrap";
      raw.style.overflowWrap = "anywhere";
      line.append(raw);
      return line;
    }
    const clock = time(log.time);
    if (clock) {
      const stamp = element("time", clock, "font-monospace fs-8 text-muted text-nowrap");
      stamp.dateTime = log.time;
      stamp.title = t("timestamp_utc");
      line.append(stamp);
    }
    const [color, iconName] = colors[log.level] || colors.log;
    const badge = element("span", "", "badge badge-light-" + color + " d-inline-flex gap-1 align-items-center");
    const icon = element("i", "", "ki-solid ki-" + iconName + " text-" + color + " fs-6");
    icon.setAttribute("aria-hidden", "true");
    badge.append(icon, element("span", "[" + log.level + "]"));
    line.append(badge, element("span", translate(log, t), "fw-semibold fs-7 text-break"));
    const details = summary(log);
    if (details) line.append(element("span", "(" + details + ")", "text-muted fs-7 text-break"));
    return line;
  }
  window.QuangLogFormatter = Object.freeze({ parse, time, translate, summary, row });
})();
