"use strict";
const os = require("node:os");
const siteTime = require("./siteTime");
const config = require("./config");
const layout = require("./emailLayout");
const logger = require("./logger");
const identity = require("./releaseIdentity");
const labels = {
  vi: {
    summary: "Tổng quan sự cố",
    request: "Request liên quan",
    error: "Chi tiết lỗi",
    context: "Ngữ cảnh chẩn đoán",
    stack: "Stack trace",
    cause: "Nguyên nhân liên quan",
    level: "Mức độ",
    time: "Thời điểm",
    message: "Thông báo",
    environment: "Môi trường",
    host: "Máy chủ",
    node: "VPS / tiến trình",
    version: "Phiên bản",
    release: "Mã phát hành",
    method: "Phương thức",
    path: "Đường dẫn",
    status: "HTTP",
    requestId: "Request ID",
    traceId: "Trace ID",
    spanId: "Span ID",
    name: "Loại lỗi",
    code: "Mã lỗi",
    detail: "Chi tiết",
    command: "Thao tác",
    responseCode: "Mã phản hồi",
    response: "Phản hồi",
    missing: "Không được ghi nhận",
    critical: "Nghiêm trọng",
    open: "Mở mục Sự cố hệ thống"
  },
  en: {
    summary: "Incident overview",
    request: "Related request",
    error: "Error details",
    context: "Diagnostic context",
    stack: "Stack trace",
    cause: "Related cause",
    level: "Severity",
    time: "Time",
    message: "Message",
    environment: "Environment",
    host: "Host",
    node: "VPS / process",
    version: "Version",
    release: "Release SHA",
    method: "Method",
    path: "Path",
    status: "HTTP",
    requestId: "Request ID",
    traceId: "Trace ID",
    spanId: "Span ID",
    name: "Error type",
    code: "Error code",
    detail: "Details",
    command: "Operation",
    responseCode: "Response code",
    response: "Response",
    missing: "Not recorded",
    critical: "Critical",
    open: "Open system incidents"
  }
};
// Operational alerts use a stable log identifier, while the dashboard owns their translations.
function message(value, language) {
  if (typeof value !== "string" || !/^[a-z][\w]*(?:\.[\w]+)+$/i.test(value)) return value;
  const i18n = require("./i18n");
  const key = value.replace(/^operations\./, "frontend.admin_operations.monitor_issue.");
  if (!i18n.has(language, key)) return value;
  const translation = i18n.translate(language, key);
  return translation && !translation.includes("{{") ? translation : value;
}

function render(entry = {}, language = config.get("site_language", "vi")) {
  const t = labels[language === "en" ? "en" : "vi"];
  const safe = logger.clean(entry);
  safe.message = message(safe.message, language);
  const summary =
    (safe.message || t.missing) +
    (safe.requestId ? " (" + safe.requestId + ")" : "") +
    (safe.error?.message ? ": " + safe.error.message : "");
  const current = identity.current();
  const print = value =>
    value === undefined || value === null || value === ""
      ? t.missing
      : typeof value === "object"
        ? JSON.stringify(value, null, 2)
        : String(value);
  const sections = [];
  function table(title, rows) {
    if (!rows.length) return;
    sections.push({ title, rows });
  }
  table(t.summary, [
    [t.message, safe.message],
    [t.time + " (" + siteTime.settings().timeZone + ")", siteTime.formatDateTime(safe.time)],
    [t.environment, current.environment || process.env.NODE_ENV],
    [t.host, os.hostname()],
    [t.node, process.env.VPS_NODE_ID || "primary"],
    [t.version, current.coreVersion],
    [t.release, current.releaseSha]
  ]);
  const request = ["method", "path", "statusCode", "requestId", "traceId", "spanId"]
    .filter(k => safe[k] !== undefined)
    .map(k => [t[k === "statusCode" ? "status" : k], safe[k]]);
  table(t.request, request);
  const error = safe.error || {};
  table(
    t.error,
    ["name", "code", "message", "command", "responseCode", "response"]
      .filter(k => error[k] !== undefined)
      .map(k => [t[k === "message" ? "detail" : k], error[k]])
  );
  let cause = error.cause;
  for (let i = 0; cause && i < 4; i++, cause = cause.cause)
    table(
      t.cause + " " + (i + 1),
      [
        ["name", "code", "message"]
          .filter(k => cause[k] !== undefined)
          .map(k => [t[k === "message" ? "detail" : k], cause[k]])
      ].flat()
    );
  const excluded = new Set([
    "time",
    "level",
    "message",
    "error",
    "method",
    "path",
    "statusCode",
    "requestId",
    "traceId",
    "spanId"
  ]);
  table(
    t.context,
    Object.entries(safe).filter(([k]) => !excluded.has(k))
  );
  const h = layout.escapeHtml;
  let html =
    '<div class="mail-critical" style="display:inline-block;border-radius:6px;background:#ffebef;padding:5px 12px;color:#aa183d;font-size:13px;line-height:20px;font-weight:700">' +
    h(t.critical) +
    "</div>";
  let text = "\n\n" + t.level + ": " + t.critical;
  for (const section of sections) {
    html +=
      '<h2 class="mail-heading" style="font-size:17px;line-height:24px;margin:20px 0 10px;color:#152541">' +
      h(section.title) +
      '</h2><table class="mail-panel" width="100%" cellspacing="0" cellpadding="0" style="border-spacing:0;border:1px solid #dce5ef;border-radius:10px;table-layout:fixed">';
    text += "\n\n" + section.title + "\n";
    section.rows.forEach(([key, value], i) => {
      const v = print(value);
      const edge = i ? "border-top:1px solid #dce5ef;" : "";
      html += `<tr>
        <th scope="row" class="mail-key" align="left" valign="top" width="32%" style="${edge}padding:12px 14px;font-size:13px;line-height:21px;color:#50617a;word-break:break-word;overflow-wrap:anywhere">${h(key)}</th>
        <td class="mail-value" valign="top" style="${edge}padding:12px 14px;font-size:15px;line-height:22px;color:#152541;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere">${h(v)}</td>
      </tr>`;
      text += key + ": " + v + "\n";
    });
    html += "</table>";
  }
  if (error.stack) {
    const stack = String(error.stack).replace(/\s+at /g, "\n    at ");
    html +=
      '<h2 style="font-size:17px;margin:26px 0 10px">' +
      h(t.stack) +
      '</h2><pre style="margin:0;padding:16px;background:#181c32;color:#f5f8fa;border-radius:8px;font:12px/1.7 monospace;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere">' +
      h(stack) +
      "</pre>";
    text += "\n" + t.stack + "\n" + stack;
  }
  return { html, text, summary };
}
module.exports = { render, message };
