/**
 * Gửi cảnh báo cho quản trị viên khi có lỗi nghiêm trọng.
 */
const logger = require("./logger");
const emailTemplates = require("./emailTemplates");
const email = require("./email");
const config = require("./config");
const AppError = require("./appError");

const cooldown = new Map();
const COOLDOWN_MS = 15 * 60 * 1000;
function settings() {
  return {
    enabled: config.get("system_alert_enabled", false) === true,
    recipient: String(config.get("system_alert_recipient", "") || "")
  };
}
async function update(input = {}) {
  const enabled = input.enabled === true;
  const recipient = String(input.recipient || "").trim();
  if (
    (recipient && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) || recipient.length > 320)) ||
    (enabled && !recipient)
  ) {
    throw new AppError(400, "errors.validation");
  }
  await config.setMany([
    { key: "system_alert_enabled", value: enabled, type: "boolean", description: "Critical error email enabled" },
    { key: "system_alert_recipient", value: recipient, type: "string", description: "Critical error email recipient" }
  ]);
  return settings();
}
async function notify(entry) {
  const { enabled, recipient } = settings();
  if (!enabled || !recipient || !email.smtpSettings().host) return;
  if (await require("./incidentWorkspace").alertMuted(entry)) return;
  const now = Date.now();
  const key = String(entry.message);
  if (now - (cooldown.get(key) || 0) < COOLDOWN_MS) return;
  cooldown.set(key, now);
  if (cooldown.size > 100) for (const [name, last] of cooldown) if (now - last >= COOLDOWN_MS) cooldown.delete(name);
  await emailTemplates.send("critical", recipient, {
    time: entry.time,
    incident: entry,
    message:
      entry.message +
      (entry.requestId ? " (" + entry.requestId + ")" : "") +
      (entry.error?.message ? ": " + entry.error.message : "")
  });
}
function start() {
  logger.setAlertHandler(notify);
}
module.exports = { settings, update, notify, start };
