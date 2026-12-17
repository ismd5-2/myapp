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

test("email subject, text and HTML use the recipient language, with site language as the fallback", t => {
  t.mock.method(config, "get", (key, fallback) => (key === "site_language" ? "en" : fallback));
  const draft = {
    subject: "Thông báo {{name}}",
    body: "Xin chào {{name}}",
    subjects: { en: "Notice {{name}}" },
    bodies: { en: "Hello {{name}}" },
    mode: "full",
    layout: "standalone",
    html: { vi: "<p>Tiếng Việt {{name}} {{language}}</p>", en: "<p>English {{name}} {{language}}</p>" }
  };
  const vi = templates.render("welcome", { name: "Quang", language: "vi" }, draft);
  assert.equal(vi.subject, "Thông báo Quang");
  assert.equal(vi.text, "Xin chào Quang");
  assert.match(vi.html, /Tiếng Việt Quang vi/);
  const fallback = templates.render("welcome", { name: "Quang" }, draft);
  assert.equal(fallback.subject, "Notice Quang");
  assert.match(fallback.html, /English Quang en/);
  const plain = templates.render(
    "welcome",
    { name: "Quang", language: "vi" },
    {
      subject: draft.subject,
      body: draft.body
    }
  );
  assert.match(plain.html, /<html lang="vi">/);
  const enAction = templates.render("verification", { language: "en", link: "https://example.invalid/verify" });
  assert.match(enAction.html, /<html lang="en">/);
  assert.match(enAction.html, />Verify email<\/a>/);
});

test("Support Center Studio previews show the structured bilingual email and preserve edited templates", t => {
  t.mock.method(config, "get", (_key, fallback) => fallback);
  const id = "email:support_update";
  const documentPreview = require("../../services/documentPreview");
  const draft = require("../../services/documentTemplates").defaults(id);
  for (const [language, title, code, action] of [
    ["vi", "Đội hỗ trợ đã phản hồi", "Mã yêu cầu", "Xem yêu cầu"],
    ["en", "Support has replied", "Ticket number", "View ticket"]
  ]) {
    const { html, text } = documentPreview.render(id, draft, language);
    assert.ok(html.includes(title));
    assert.ok(html.includes(code));
    assert.ok(html.includes("0123456789ABCDEF01234567"));
    assert.ok(html.includes(action + "</a>"));
    assert.ok(text.includes(action + ": https://example.com/preview"));
  }
  const edited = { ...draft, bodies: { en: "Edited {{message}} {{link}}" } };
  const custom = documentPreview.render(id, edited, "en");
  assert.match(custom.html, /Edited Ticket number/);
  assert.doesNotMatch(custom.html, /Support has replied/);
});

test("operational alert delivery localizes the incident and keeps the log key intact", async t => {
  const settings = {
    site_language: "vi",
    system_alert_enabled: true,
    system_alert_recipient: "admin@example.invalid"
  };
  t.mock.method(config, "get", (k, fallback) => settings[k] ?? fallback);
  const email = require("../../services/email");
  t.mock.method(email, "smtpSettings", () => ({ host: "smtp.example.invalid" }));
  t.mock.method(require("../../services/incidentWorkspace"), "alertMuted", async () => false);
  const send = t.mock.method(email, "send", async () => ({}));
  const entry = Object.freeze({ message: "operations.offsite_drill_overdue", time: "2026-12-16T23:04:46.730Z" });
  await require("../../services/systemAlerts").notify(entry);
  const result = send.mock.calls[0].arguments[0];
  const i18n = require("../../services/i18n");
  const key = "frontend.admin_operations.monitor_issue.offsite_drill_overdue";
  assert.match(result.html, /Thông báo/);
  for (const content of [result.html, result.text]) {
    assert.ok(content.includes(i18n.translate("vi", key)));
    assert.ok(!content.includes(entry.message));
  }
  const draft = {
    subject: "Alert",
    body: "Details {{message}}",
    mode: "full",
    html: { vi: "<p>{{message}}</p>", en: "<p>{{message}}</p>" }
  };
  const en = templates.render(
    "critical",
    {
      language: "en",
      incident: { ...entry, requestId: "req-id", error: { message: "Detail" } }
    },
    draft
  );
  for (const content of [en.html, en.text]) {
    assert.ok(content.includes(i18n.translate("en", key) + " (req-id): Detail"));
    assert.ok(content.includes("Incident overview"));
    assert.ok(!content.includes(entry.message));
  }
});

test("monitor translations cover every issue and preserve unknown messages safely", t => {
  t.mock.method(config, "get", (k, fallback) => fallback);
  const i18n = require("../../services/i18n");
  for (const language of ["vi", "en"]) {
    const issues = i18n.baseDictionary(language).frontend.admin_operations.monitor_issue;
    for (const code of Object.keys(issues)) {
      const message = "operations." + code;
      const { text, html } = templates.render("critical", { language, message, incident: { message } });
      assert.ok(text.includes(i18n.translate(language, "frontend.admin_operations.monitor_issue." + code)));
      assert.ok(!html.includes(message) && !text.includes(message));
    }
  }
  const message = "operations.unmapped";
  const unknown = templates.render("critical", { incident: { message } });
  assert.ok(unknown.html.includes(message) && unknown.text.includes(message));
  const raw = templates.render("critical", { incident: { message: "<b>Oops</b> token=abc123" } });
  assert.match(raw.html, /&lt;b&gt;Oops/);
  assert.doesNotMatch(raw.text + raw.html, /abc123/);
});

test("default emails use one responsive action, localized expiry and a readable approval code", t => {
  t.mock.method(config, "get", (k, fallback) => fallback);
  const link = "https://example.invalid/action?token=" + "a".repeat(180);
  const result = templates.render("login_approval", { language: "en", expiryMinutes: 10, link, code: "012345" });
  assert.match(result.html, /prefers-color-scheme:dark/);
  assert.match(result.html, /class="mail-code"[^>]*>012345</);
  assert.doesNotMatch(result.subject, /012345/);
  assert.match(result.text, /10 minutes/);
  assert.ok(result.text.includes(link));
  assert.equal(result.html.split(link).length, 2);
  const vi = templates.render("verification", { expiryMinutes: 1440, link });
  assert.match(vi.text, /24 giờ/);
  assert.match(vi.html, /class="mail-action"/);
  t.mock.method(require("../../services/documentTemplates"), "common", () => ({
    mode: "full",
    html: { vi: "<main>{{body}}</main>" },
    css: ""
  }));
  const custom = templates.render("reset", { link, expiryMinutes: 30 });
  assert.ok(custom.html.includes('href="' + link + '"'));
});
