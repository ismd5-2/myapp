/**
 * Gửi cảnh báo cho quản trị viên khi có lỗi nghiêm trọng.
 */
const logger = require("./logger");
const emailTemplates = require("./emailTemplates");
const email = require("./email");
const layout = require("./emailLayout");
const outbox = require("./emailOutbox");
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
  // Inbox transitions are delivered through the durable, keyed queue below.
  if (entry.inboxEpisode) return;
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
    incident: entry
  });
}
async function notifyInbox(entry, recovered) {
  const { enabled, recipient } = settings();
  if (!enabled || !recipient || !email.smtpSettings().host) return false;
  if (await require("./incidentWorkspace").alertMuted(entry)) return false;
  const requestKey = "inbox:" + entry.inboxEpisode + (recovered ? ":recovered" : ":critical");
  if (!recovered) {
    await emailTemplates.send(
      "critical",
      recipient,
      { time: entry.time, incident: entry },
      { queued: true, requestKey }
    );
    return true;
  }
  const language = config.get("site_language", "vi");
  const title = language === "en" ? "Inbox recovered" : "Hộp thư đã phục hồi";
  const subject = "[" + config.get("app_name", "ISMD5") + "] " + title;
  const text = [title, entry.message, entry.clientRef, entry.time].join(" · ");
  const html = layout.render({ subject, bodyHtml: layout.textHtml(text), language });
  await outbox.enqueue(
    { to: recipient, subject, text, html, preformatted: true },
    { kind: "inbox_recovered", requestKey }
  );
  return true;
}
function start() {
  logger.setAlertHandler(notify);
}
module.exports = { settings, update, notify, notifyInbox, start };
