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
