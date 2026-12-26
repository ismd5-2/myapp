const siteTime = require("./siteTime");
/**
 * Gửi email qua SMTP cấu hình được trong trang quản trị, kèm ghi lịch sử gửi.
 */
const AppError = require("./appError");
const config = require("./config");
const EmailLog = require("../models/EmailLog");
const logger = require("./logger");

function parseFrom(value) {
  const source = String(value || "").trim();
  if (!source) return { name: "", email: "" };
  const match = /^(?:"([^"]*)"|([^<>]*?))?\s*<([^<>]+)>$/.exec(source);
  if (!match) return { name: "", email: source };
  return {
    name: String(match[1] ?? match[2] ?? "").trim(),
    email: String(match[3] || "").trim()
  };
}

function formatFrom(name, email) {
  const senderName = String(name || "").trim();
  const senderEmail = String(email || "").trim();
  if (!senderEmail) return "";
  return senderName ? senderName + " <" + senderEmail + ">" : senderEmail;
}

function smtpSettings() {
  const legacy = parseFrom(config.get("smtp_from", process.env.SMTP_FROM || ""));
  const fromName = String(
    config.get("smtp_from_name", process.env.SMTP_FROM_NAME ?? legacy.name) ?? legacy.name
  ).trim();
  const fromEmail = String(
    config.get("smtp_from_email", process.env.SMTP_FROM_EMAIL ?? legacy.email) ?? legacy.email
  ).trim();
  return {
    host: String(config.get("smtp_host", process.env.SMTP_HOST || "") || "").trim(),
    port: Number(config.get("smtp_port", process.env.SMTP_PORT || 587)) || 587,
    username: String(config.get("smtp_username", process.env.SMTP_USERNAME || "") || "").trim(),
    password: String(config.get("smtp_password", process.env.SMTP_PASSWORD || "") || ""),
    secure: config.get("smtp_secure", false) === true,
    fromName,
    fromEmail,
    from: formatFrom(fromName, fromEmail)
  };
}

function transport(settings = smtpSettings(), options = {}) {
  const nodemailer = require("nodemailer");
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    auth: settings.username ? { user: settings.username, pass: settings.password } : undefined,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
    ...options
  });
}

function validate(input) {
  const host = String(input.host || "").trim();
  const port = Number(input.port);
  const username = String(input.username || "").trim();
  const password = String(input.password || "");
  const legacy = parseFrom(input.from);
  const fromName = String(input.fromName ?? legacy.name ?? "").trim();
  const fromEmail = String(input.fromEmail ?? legacy.email ?? "").trim();
  const secure = input.secure === true;

  if (!host || host.length > 255) throw new AppError(400, "errors.validation");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new AppError(400, "errors.validation");
  if (username.length > 320 || password.length > 1000 || fromName.length > 120 || /[\r\n<>]/.test(fromName))
    throw new AppError(400, "errors.validation");
  if (!fromEmail || fromEmail.length > 320 || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(fromEmail))
    throw new AppError(400, "email_service.invalid_from");
  return {
    host,
    port,
    username,
    password,
    secure,
    fromName,
    fromEmail,
    from: formatFrom(fromName, fromEmail)
  };
}

async function updateSmtp(input = {}, tx = null) {
  const current = smtpSettings();
  const legacyInput = input.from === undefined ? null : parseFrom(input.from);
  const settings = validate({
    host: input.host ?? current.host,
    port: input.port ?? current.port,
    username: input.username ?? current.username,
    password: input.password === undefined ? current.password : input.password,
    secure: input.secure === undefined ? current.secure : input.secure === true,
    fromName: input.fromName ?? legacyInput?.name ?? current.fromName,
    fromEmail: input.fromEmail ?? legacyInput?.email ?? current.fromEmail
  });

  await config.setMany(
    [
      { key: "smtp_host", value: settings.host, type: "string", description: "SMTP server host" },
      { key: "smtp_port", value: settings.port, type: "number", description: "SMTP server port" },
      { key: "smtp_username", value: settings.username, type: "string", description: "SMTP username" },
      { key: "smtp_password", value: settings.password, type: "string", description: "SMTP password" },
      { key: "smtp_secure", value: settings.secure, type: "boolean", description: "SMTP TLS/SSL mode" },
      { key: "smtp_from_name", value: settings.fromName, type: "string", description: "SMTP sender display name" },
      { key: "smtp_from_email", value: settings.fromEmail, type: "string", description: "SMTP sender email" },
      { key: "smtp_from", value: settings.from, type: "string", description: "SMTP From address (compatibility)" }
    ],
    tx
  );
  return smtpSettings();
}

async function verify({ timeoutMs = 5000 } = {}) {
  const settings = smtpSettings();
  if (!settings.host || !settings.fromEmail) throw new AppError(503, "email_service.smtp_not_configured");
  const client = transport(settings, {
    connectionTimeout: timeoutMs,
    greetingTimeout: timeoutMs,
    socketTimeout: timeoutMs,
    dnsTimeout: timeoutMs
  });
  try {
    await client.verify();
    return true;
  } finally {
    client.close?.();
  }
}

async function send({ to, subject, html, text, messageId, outboxId, batchId, preformatted = false }) {
  const settings = smtpSettings();
  if (!settings.host || !settings.fromEmail) throw new AppError(503, "email_service.smtp_not_configured");
  if (!preformatted) {
    const layout = require("./emailLayout");
    html = layout.render({
      subject,
      bodyHtml: html ? String(html) : layout.textHtml(text || "")
    });
  }
  if (batchId) await require("./emailContent").remember(batchId, { html, text });
  const fields = {
    from: settings.from,
    messageId,
    outboxId,
    batchId,
    to: Array.isArray(to) ? to.map(String) : [String(to || "")],
    subject: String(subject || "").slice(0, 500),
    // Email history is admin-only: keep the exact delivered body so administrators can inspect delivery issues.
    text: batchId ? "" : String(text || ""),
    html: batchId ? "" : String(html || "")
  };
  const record = async details => {
    try {
      await EmailLog.create({ ...fields, ...details });
    } catch (error) {
      logger.warn("email.history_failed", { error });
    }
  };
  const startedAt = new Date();
  const correlation = messageId
    ? require("node:crypto").createHash("sha256").update(String(messageId)).digest("hex")
    : "";
  try {
    const sender = settings.fromName ? { name: settings.fromName, address: settings.fromEmail } : settings.fromEmail;
    const info = await transport(settings).sendMail({ from: sender, to, subject, html, text, messageId });
    if (Array.isArray(info.accepted) && !info.accepted.length)
      throw Object.assign(new Error("SMTP rejected all recipients"), {
        code: "EENVELOPE",
        response: String(info.response || "")
      });
    await record({
      status: "sent",
      transportOutcome: "accepted",
      deliveryStatus: "unknown",
      messageId: String(info.messageId || "").slice(0, 500),
      accepted: (info.accepted || []).map(String),
      rejected: (info.rejected || []).map(String),
      response: String(info.response || "").slice(0, 2000)
    });
    await require("./smtpHealth").safelyReport({ settings, startedAt, correlation, source: "send" });
    return info;
  } catch (error) {
    await require("./smtpHealth").safelyReport({ settings, startedAt, correlation, error, source: "send" });
    const unknown = require("./emailDelivery").unknown(error);
    if (unknown) error.deliveryOutcome = "unknown";
    await record({
      status: unknown ? "unknown" : "failed",
      transportOutcome: unknown ? "unknown" : "rejected",
      deliveryStatus: "unknown",
      error: logger.clean(error)
    });
    throw error;
  }
}

async function sendTest(to) {
  const recipient = String(to || "").trim();
  if (!recipient || recipient.length > 320 || !recipient.includes("@")) throw new AppError(400, "errors.validation");
  // Lazy import keeps the shared template sender free of a circular initialization.
  return require("./emailTemplates").send("smtp_test", recipient, {
    time: siteTime.formatDateTime(Date.now())
  });
}

module.exports = { send, sendTest, verify, updateSmtp, smtpSettings, parseFrom, formatFrom, validate };
