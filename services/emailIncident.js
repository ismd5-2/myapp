"use strict";
const os = require("node:os");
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
    time: "Thời điểm (UTC)",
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
    time: "Time (UTC)",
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
function render(entry = {}) {
  const t = labels[config.get("site_language", "vi") === "en" ? "en" : "vi"];
  const safe = logger.clean(entry);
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
    [t.level, t.critical],
    [t.time, safe.time],
    [t.message, safe.message],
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
    '<div style="border-left:4px solid #f1416c;background:#fff5f8;padding:14px 16px;margin:20px 0;color:#b42346;font-weight:700">' +
    h(t.critical) +
    "</div>";
  let text = "";
  for (const section of sections) {
    html +=
      '<h2 style="font-size:17px;margin:26px 0 10px;color:#181c32">' +
      h(section.title) +
      '</h2><table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;border:1px solid #e4e6ef;table-layout:fixed">';
    text += "\n\n" + section.title + "\n";
    section.rows.forEach(([key, value], i) => {
      const v = print(value);
      html +=
        '<tr style="background:' +
        (i % 2 ? "#ffffff" : "#f5f8fa") +
        '"><th scope="row" align="left" valign="top" width="34%" style="padding:11px 12px;border-bottom:1px solid #e4e6ef;font-size:12px;color:#5e6278;overflow-wrap:anywhere">' +
        h(key) +
        '</th><td valign="top" style="padding:11px 12px;border-bottom:1px solid #e4e6ef;font-size:13px;color:#181c32;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere">' +
        h(v) +
        "</td></tr>";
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
  return { html, text };
}
module.exports = { render };
