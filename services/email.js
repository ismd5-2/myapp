/**
 * Gửi email qua SMTP cấu hình được trong trang quản trị, kèm ghi lịch sử gửi.
 */
const AppError = require("./appError");
const config = require("./config");
const EmailLog = require("../models/EmailLog");
const logger = require("./logger");

function smtpSettings() {
  return {
    host: String(config.get("smtp_host", process.env.SMTP_HOST || "") || "").trim(),
    port: Number(config.get("smtp_port", process.env.SMTP_PORT || 587)) || 587,
    username: String(config.get("smtp_username", process.env.SMTP_USERNAME || "") || "").trim(),
    password: String(config.get("smtp_password", process.env.SMTP_PASSWORD || "") || ""),
    secure: config.get("smtp_secure", false) === true,
    from: String(config.get("smtp_from", process.env.SMTP_FROM || "") || "").trim()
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
  const from = String(input.from || "").trim();
  const secure = input.secure === true;

  if (!host || host.length > 255) throw new AppError(400, "errors.validation");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new AppError(400, "errors.validation");
  if (username.length > 320 || password.length > 1000 || from.length > 320)
    throw new AppError(400, "errors.validation");
  const sender = from.match(/<([^<>]+)>$/)?.[1] || from;
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(sender)) throw new AppError(400, "email_service.invalid_from");
  return { host, port, username, password, secure, from };
}

async function updateSmtp(input = {}) {
  const current = smtpSettings();
  const settings = validate({
    host: input.host ?? current.host,
    port: input.port ?? current.port,
    username: input.username ?? current.username,
    password: input.password === undefined ? current.password : input.password,
    secure: input.secure === undefined ? current.secure : input.secure === true,
    from: input.from ?? current.from
  });

  await config.setMany([
    { key: "smtp_host", value: settings.host, type: "string", description: "SMTP server host" },
    { key: "smtp_port", value: settings.port, type: "number", description: "SMTP server port" },
    { key: "smtp_username", value: settings.username, type: "string", description: "SMTP username" },
    { key: "smtp_password", value: settings.password, type: "string", description: "SMTP password" },
    { key: "smtp_secure", value: settings.secure, type: "boolean", description: "SMTP TLS/SSL mode" },
    { key: "smtp_from", value: settings.from, type: "string", description: "SMTP From address" }
  ]);
  return smtpSettings();
}

async function verify({ timeoutMs = 5000 } = {}) {
  const settings = smtpSettings();
  if (!settings.host || !settings.from) throw new AppError(503, "email_service.smtp_not_configured");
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

async function send({ to, subject, html, text, sensitive = false, messageId, preformatted = false }) {
  const settings = smtpSettings();
  if (!settings.host || !settings.from) throw new AppError(503, "email_service.smtp_not_configured");
  if (!preformatted) {
    const layout = require("./emailLayout");
    html = layout.render({
      subject,
      bodyHtml: html ? String(html) : layout.textHtml(text || "")
    });
  }
  const fields = {
    from: settings.from,
    to: Array.isArray(to) ? to.map(String) : [String(to || "")],
    subject: String(subject || "").slice(0, 500),
    // Links may contain reset or verification tokens. Never store the raw token in history.
    text: sensitive ? "[Security code omitted]" : logger.clean(String(text || ""), "body"),
    html: sensitive ? "" : logger.clean(String(html || ""), "body")
  };
  const record = async details => {
    try {
      await EmailLog.create({ ...fields, ...details });
    } catch (error) {
      logger.warn("email.history_failed", { error });
    }
  };
  try {
    const info = await transport(settings).sendMail({ from: settings.from, to, subject, html, text, messageId });
    await record({
      status: "sent",
      messageId: String(info.messageId || "").slice(0, 500),
      accepted: (info.accepted || []).map(String),
      rejected: (info.rejected || []).map(String),
      response: String(info.response || "").slice(0, 2000)
    });
    return info;
  } catch (error) {
    await record({ status: "failed", error: logger.clean(error) });
    throw error;
  }
}

async function sendTest(to) {
  const recipient = String(to || "").trim();
  if (!recipient || recipient.length > 320 || !recipient.includes("@")) throw new AppError(400, "errors.validation");
  // Lazy import keeps the shared template sender free of a circular initialization.
  return require("./emailTemplates").send("smtp_test", recipient, {
    time: new Date().toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })
  });
}

module.exports = { send, sendTest, verify, updateSmtp, smtpSettings };
