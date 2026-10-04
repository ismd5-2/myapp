const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const templates = require("../../services/emailTemplates");
const config = require("../../services/config");

const root = path.resolve(__dirname, "../..");

test("all system email templates render through the shared email-safe theme", () => {
  const originalGet = config.get;
  const settings = {
    app_name: "Example App",
    site_url: "https://example.invalid",
    site_logo: "/uploads/site/logo.png",
    siteDescription: "Example description",
    site_language: "vi"
  };
  config.get = (key, fallback) => settings[key] ?? fallback;
  try {
    const variables = {
      name: "<script>Unsafe</script>",
      link: "https://example.invalid/action",
      expiry: "10 phút",
      time: "21:00",
      message: "System event",
      ip: "192.0.2.1",
      userAgent: "Chrome Android",
      code: "123456"
    };
    for (const kind of Object.keys(templates.DEFAULTS)) {
      const result = templates.render(kind, variables);
      assert.match(result.html, /<!doctype html>/i, kind);
      assert.match(result.html, /background:#f5f8fa/, kind);
      assert.match(result.html, /https:\/\/example\.invalid\/uploads\/site\/logo\.png/, kind);
      assert.match(result.html, /Example App/, kind);
      assert.doesNotMatch(result.html, /<script>Unsafe<\/script>/, kind);
      assert.doesNotMatch(result.html, /<script\b/i, kind);
    }

    const verification = templates.render("verification", variables);
    assert.match(verification.html, />Xác minh email<\/a>/);
    assert.match(verification.html, /href="https:\/\/example\.invalid\/action"/);
  } finally {
    config.get = originalGet;
  }
});

test("shared email layout stays compatible with email clients and mirrors verify page branding", () => {
  const layout = fs.readFileSync(path.join(root, "views/themes/default/emails/layout.ejs"), "utf8");
  const verifyPage = fs.readFileSync(path.join(root, "views/themes/default/emails/verify.ejs"), "utf8");

  assert.match(layout, /role="presentation"/);
  assert.match(layout, /<img src="<%=logo%>"/);
  assert.match(layout, /background:#ffffff/);
  assert.match(layout, /#009ef7/);
  assert.doesNotMatch(layout, /<script\b/i);
  assert.doesNotMatch(layout, /stylesheet/i);
  assert.match(verifyPage, /dynamicConfig\.site_logo/);
  assert.match(verifyPage, /card-body/);
});
