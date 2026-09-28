const AppError = require("./appError");
const config = require("./config");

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

function transport(settings = smtpSettings()) {
  const nodemailer = require("nodemailer");
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    auth: settings.username
      ? { user: settings.username, pass: settings.password }
      : undefined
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
  if (username.length > 320 || password.length > 1000 || !from || from.length > 320) throw new AppError(400, "errors.validation");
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

async function verify() {
  const settings = smtpSettings();
  if (!settings.host || !settings.from) throw new AppError(503, "email_service.smtp_not_configured");
  await transport(settings).verify();
  return true;
}

async function send({ to, subject, html, text }) {
  const settings = smtpSettings();
  if (!settings.host || !settings.from) throw new AppError(503, "email_service.smtp_not_configured");
  return transport(settings).sendMail({ from: settings.from, to, subject, html, text });
}

async function sendTest(to) {
  const recipient = String(to || "").trim();
  if (!recipient || recipient.length > 320 || !recipient.includes("@")) throw new AppError(400, "errors.validation");
  await verify();
  return send({
    to: recipient,
    subject: "SMTP test",
    text: "SMTP configuration is working.",
    html: "<p>SMTP configuration is working.</p>"
  });
}

module.exports = { send, sendTest, verify, updateSmtp, smtpSettings };
