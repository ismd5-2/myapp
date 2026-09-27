const AppError = require("./appError");
const config = require("./config");

function smtpSettings() {
  return {
    host: config.get("smtp_host", process.env.SMTP_HOST || ""),
    port: Number(config.get("smtp_port", process.env.SMTP_PORT || 587)),
    username: config.get("smtp_username", process.env.SMTP_USERNAME || ""),
    password: config.get("smtp_password", process.env.SMTP_PASSWORD || ""),
    secure: Boolean(config.get("smtp_secure", false)),
    from: config.get("smtp_from", process.env.SMTP_FROM || "")
  };
}

async function send({ to, subject, html, text }) {
  const settings = smtpSettings();
  if (!settings.host || !settings.from) {
    throw new AppError(503, "email_service.smtp_not_configured");
  }

  // Lazy require keeps startup independent from SMTP configuration.
  const nodemailer = require("nodemailer");
  const transport = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    auth: settings.username
      ? { user: settings.username, pass: settings.password }
      : undefined
  });

  return transport.sendMail({
    from: settings.from,
    to,
    subject,
    html,
    text
  });
}

module.exports = { send, smtpSettings };
