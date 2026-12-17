"use strict";
const AppError = require("../appError");
const permissions = require("../adminPermissions");
const { encrypt, decrypt } = require("../secretCrypto");
const { hash } = require("./transport");
const flags = () => ({
  enabled: process.env.MIKA_ENABLED === "1",
  conversation: process.env.MIKA_CONVERSATION === "1",
  schedules: process.env.MIKA_SCHEDULES === "1",
  multiDevice: process.env.MIKA_MULTI_DEVICE === "1",
  files: process.env.MIKA_FILES === "1",
  mcpInbound: process.env.MIKA_MCP_INBOUND === "1"
});
function check(ok, status = 409, key = "mika.invalid") {
  if (!ok) throw new AppError(status, key);
}
function permit(user, action = "read") {
  return (
    permissions.can(user, "android.read") &&
    permissions.can(user, "mika.read") &&
    (action === "read" || (permissions.can(user, "android.write") && permissions.can(user, "mika." + action)))
  );
}
const allowed = (user, action) => check(permit(user, action), 403, "errors.forbidden");
function enabled(key = "enabled") {
  const f = flags();
  check(f.enabled && f[key], 403, "mika.disabled");
}
function parse(schema, data) {
  const result = schema.safeParse(data);
  check(result.success, 400, "errors.validation");
  return result.data;
}
function redact(s) {
  return String(s ?? "")
    .slice(0, 1800)
    .replace(
      /(?:bearer\s+\S+|(?:password|token|api[_ -]?key|otp|mật khẩu)\s*[:=]?\s*\S+|[\w-]{32,}|\b\d{4,}\b)/giu,
      "[•••]"
    )
    .replace(/[\x00-\x08\x0b-\x1f]/g, " ");
}
const secret = s => (s ? encrypt(redact(s)) : "");
const reveal = s => (s ? decrypt(s) : "");
const template = "agent-version-v1";
const goal =
  "Mở ứng dụng Android có tên gói com.ismd5.agent, đọc phiên bản ứng dụng trong phần giới thiệu. Chỉ trả lại số phiên bản dạng X.Y.Z. Không thay đổi cài đặt hoặc thực hiện tác vụ khác.";
function binding(c) {
  return hash(JSON.stringify([String(c.owner), String(c.device), c.revision, c.pin, c.expected, template, goal]));
}
function next(hour, now = Date.now()) {
  const local = new Date(now + 25200000),
    candidate = local.setUTCHours(hour, 0, 0, 0) - 25200000;
  return new Date(candidate > now ? candidate : candidate + 86400000);
}
module.exports = {
  flags,
  check,
  permit,
  allowed,
  enabled,
  parse,
  redact,
  secret,
  reveal,
  template,
  goal,
  binding,
  next
};
