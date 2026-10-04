const test = require("node:test");
const assert = require("node:assert/strict");
const logger = require("../../services/logger");
const templates = require("../../services/emailTemplates");

test("email templates escape account data and preserve reset link", () => {
  const rendered = templates.render(
    "reset",
    {
      appName: "QuangIT",
      name: "<script>alert(1)</script>",
      link: "https://example.com/reset?token=abc&admin=1",
      expiry: "30 phút"
    },
    { subject: "Đặt lại {{appName}}", body: "Chào {{name}}\n{{link}}" }
  );
  assert.match(rendered.html, /&lt;script&gt;/);
  assert.doesNotMatch(rendered.html, /<script>/);
  assert.match(rendered.html, /href="https:\/\/example.com\/reset\?token=abc&amp;admin=1"/);
  assert.throws(() => templates.validate("reset", { subject: "Reset", body: "No link" }));
  assert.throws(() => templates.validate("welcome", { subject: "A", body: "{{unknown}}" }));
});

test("system log redacts sensitive values and bounds recent entries", () => {
  logger.warn("ci.security", { token: "secret-token", detail: "Bearer abc123?token=test" });
  const row = logger.recent(1)[0];
  assert.equal(row.token, "[redacted]");
  assert.doesNotMatch(row.detail, /abc123|test/);
  assert.ok(logger.recent(999).length <= 200);
});

test("login templates require body code, escape metadata and use saved templates", () => {
  const config = require("../../services/config");
  const originalGet = config.get;
  const stored = {
    email_template_login_alert: { subject: "New login {{name}}", body: "{{ip}} | {{userAgent}} | {{time}} | {{link}}" },
    email_template_login_approval: { subject: "Approve {{appName}}", body: "Custom code {{code}} · {{expiry}}" }
  };
  config.get = (key, fallback) => stored[key] ?? fallback;
  try {
    const rendered = templates.render("login_alert", {
      name: "Quang",
      ip: "192.0.2.10",
      userAgent: "<img onerror=attack>",
      time: "21:00",
      link: "https://example.invalid/security"
    });
    assert.equal(rendered.subject, "New login Quang");
    assert.match(rendered.text, /192.0.2.10/);
    assert.doesNotMatch(rendered.html, /<img\s+onerror/i);
    assert.match(rendered.html, /&lt;img onerror=attack&gt;/);
    assert.match(templates.render("login_approval", { code: "654321", expiry: "10 phút" }).text, /Custom code 654321/);
    assert.throws(() => templates.validate("login_approval", { subject: "Approval", body: "Missing code" }));
    assert.throws(() => templates.validate("login_approval", { subject: "Code {{code}}", body: "{{code}}" }));
    assert.throws(() => templates.validate("login_alert", { subject: "Alert", body: "{{code}}" }));
  } finally {
    config.get = originalGet;
  }
});
