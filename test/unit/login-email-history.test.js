const test = require("node:test");
const assert = require("node:assert/strict");
const email = require("../../services/email");
const config = require("../../services/config");
const nodemailer = require("nodemailer");
const EmailLog = require("../../models/EmailLog");
test("approval email delivers its code but never stores it in email history", async () => {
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
    await email.send({
      to: "user@example.invalid",
      subject: "Login approval",
      text: "Code: 123456",
      html: "<p>123456</p>",
      sensitive: true
    });
    assert.equal(messages[0].text, "Code: 123456");
    assert.equal(messages[0].html, "<p>123456</p>");
    assert.ok(!JSON.stringify(records).includes("123456"));
    assert.equal(records[0].status, "sent");
    await email.send({ to: "user@example.invalid", subject: "Normal mail", text: "Hello" });
    assert.equal(records[1].text, "Hello", "ordinary email logs remain readable");
  } finally {
    config.get = originalGet;
    nodemailer.createTransport = originalTransport;
    EmailLog.create = originalCreate;
  }
});
