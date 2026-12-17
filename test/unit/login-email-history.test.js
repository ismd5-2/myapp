const test = require("node:test");
const assert = require("node:assert/strict");
const email = require("../../services/email");
const templates = require("../../services/emailTemplates");
const config = require("../../services/config");
const nodemailer = require("nodemailer");
const EmailLog = require("../../models/EmailLog");
const systemHealth = require("../../services/systemHealth");

test("approval email stores the full delivered body in admin email history", async t => {
  // Keep SMTP reporting, but avoid polling unrelated services on each delivery.
  const refresh = t.mock.method(systemHealth, "refresh", async () => {});
  const originalGet = config.get;
  const originalTransport = nodemailer.createTransport;
  const originalCreate = EmailLog.create;
  const records = [],
    messages = [];
  const settings = { smtp_host: "test.invalid", smtp_from: "test@example.invalid", smtp_port: 587 };
  config.get = (key, fallback) => settings[key] ?? fallback;
  nodemailer.createTransport = () => ({
    sendMail: async data => {
      messages.push(data);
      return { messageId: "test-mail", accepted: [data.to], rejected: [] };
    }
  });
  EmailLog.create = async data => {
    records.push(data);
  };
  try {
    await templates.send("login_approval", "user@example.invalid", {
      name: "<script>Account</script>",
      code: "123456",
      expiry: "10 phút",
      ip: "192.0.2.10",
      userAgent: "Chrome Android",
      time: "21:00",
      link: "https://example.invalid/login-approvals/0123456789abcdef01234567"
    });
    assert.match(messages[0].text, /Mã phê duyệt đăng nhập: 123456/);
    assert.match(messages[0].html, /123456/);
    assert.doesNotMatch(messages[0].html, /<script>/);
    assert.match(records[0].text, /Mã phê duyệt đăng nhập: 123456/);
    assert.match(records[0].html, /123456/);
    assert.equal(records[0].status, "sent");
    await email.send({ to: "user@example.invalid", subject: "Normal mail", text: "Hello" });
    assert.equal(records[1].text, "Hello", "ordinary email logs remain readable");
    assert.match(messages[1].html, /background:#f5f8fa/);
    assert.match(messages[1].html, /Hello/);
    assert.doesNotMatch(messages[1].html, /<script/i);
    settings.email_template_smtp_test = { subject: "SMTP {{appName}}", body: "Test at {{time}}" };
    await email.sendTest("admin@example.invalid");
    assert.match(messages[2].text, /^Test at /);
    assert.match(messages[2].subject, /^SMTP /);
    assert.equal(refresh.mock.callCount(), messages.length);
  } finally {
    config.get = originalGet;
    nodemailer.createTransport = originalTransport;
    EmailLog.create = originalCreate;
  }
});
