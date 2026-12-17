const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const email = require("../../services/email");
const config = require("../../services/config");
const nodemailer = require("nodemailer");
const EmailLog = require("../../models/EmailLog");
const systemHealth = require("../../services/systemHealth");

test("SMTP sender supports separate display name and email with legacy compatibility", async () => {
  assert.deepEqual(email.parseFrom("ISMD5 <noreply@quangit.pro>"), {
    name: "ISMD5",
    email: "noreply@quangit.pro"
  });
  assert.deepEqual(email.parseFrom("noreply@quangit.pro"), {
    name: "",
    email: "noreply@quangit.pro"
  });
  assert.equal(email.formatFrom("ISMD5", "noreply@quangit.pro"), "ISMD5 <noreply@quangit.pro>");

  const originalGet = config.get;
  const originalSetMany = config.setMany;
  const settings = {
    smtp_host: "smtp.example.invalid",
    smtp_port: 587,
    smtp_from: "Legacy Sender <legacy@example.invalid>"
  };
  config.get = (key, fallback) => settings[key] ?? fallback;
  config.setMany = async rows => {
    for (const row of rows) settings[row.key] = row.value;
  };

  try {
    let current = email.smtpSettings();
    assert.equal(current.fromName, "Legacy Sender");
    assert.equal(current.fromEmail, "legacy@example.invalid");

    current = await email.updateSmtp({
      fromName: "ISMD5",
      fromEmail: "noreply@quangit.pro"
    });
    assert.equal(current.fromName, "ISMD5");
    assert.equal(current.fromEmail, "noreply@quangit.pro");
    assert.equal(current.from, "ISMD5 <noreply@quangit.pro>");
    assert.equal(settings.smtp_from_name, "ISMD5");
    assert.equal(settings.smtp_from_email, "noreply@quangit.pro");
    assert.equal(settings.smtp_from, "ISMD5 <noreply@quangit.pro>");

    current = await email.updateSmtp({ from: "Support <support@quangit.pro>" });
    assert.equal(current.fromName, "Support");
    assert.equal(current.fromEmail, "support@quangit.pro");
  } finally {
    config.get = originalGet;
    config.setMany = originalSetMany;
  }
});

test("SMTP delivery passes sender name and address separately to Nodemailer", async t => {
  const refresh = t.mock.method(systemHealth, "refresh", async () => {});
  const originalGet = config.get;
  const originalTransport = nodemailer.createTransport;
  const originalCreate = EmailLog.create;
  const sent = [];
  const settings = {
    smtp_host: "smtp.example.invalid",
    smtp_port: 587,
    smtp_from_name: "ISMD5",
    smtp_from_email: "noreply@quangit.pro"
  };
  config.get = (key, fallback) => settings[key] ?? fallback;
  nodemailer.createTransport = () => ({
    sendMail: async message => {
      sent.push(message);
      return { messageId: "sender-test", accepted: [message.to], rejected: [] };
    }
  });
  EmailLog.create = async () => {};

  try {
    await email.send({
      to: "user@example.invalid",
      subject: "Sender test",
      text: "Hello"
    });
    assert.deepEqual(sent[0].from, {
      name: "ISMD5",
      address: "noreply@quangit.pro"
    });
    assert.equal(refresh.mock.callCount(), 1);
  } finally {
    config.get = originalGet;
    nodemailer.createTransport = originalTransport;
    EmailLog.create = originalCreate;
  }
});

test("SMTP admin UI exposes two sender fields and Gmail-style preview", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.resolve(__dirname, "../..");
  const admin = [
    "admin-assets/js/admin.js",
    "admin-assets/js/admin/analytics.js",
    "admin-assets/js/admin/users.js",
    "admin-assets/js/admin/website.js",
    "admin-assets/js/admin/system.js",
    "admin-assets/js/admin/addons.js",
    "admin-assets/js/admin/security.js"
  ]
    .map(file => localizedSource(fs.readFileSync(path.join(root, file), "utf8")))
    .join("\n");
  const router = fs.readFileSync(path.join(root, "routers/admin.js"), "utf8");

  assert.match(admin, /Tên người gửi/);
  assert.match(admin, /Email người gửi/);
  assert.match(admin, /smtpData\.fromName/);
  assert.match(admin, /smtpData\.fromEmail/);
  assert.match(admin, /fromName: smtpFromName\.value\.trim\(\)/);
  assert.match(admin, /fromEmail: smtpFromEmail\.value\.trim\(\)/);
  assert.match(admin, /Xem trước Gmail:/);
  assert.match(router, /fromName: settings\.fromName/);
  assert.match(router, /fromEmail: settings\.fromEmail/);
});
