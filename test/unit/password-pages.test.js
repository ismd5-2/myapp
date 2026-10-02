const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");

const root = path.resolve(__dirname, "../..");
const file = path.join(root, "views/themes/default/auth/password-reset.ejs");
const render = (mode, token = "") =>
  ejs.renderFile(file, {
    languages: [
      { code: "vi", name: "Tiếng Việt" },
      { code: "en", name: "English" }
    ],
    lang: "vi",
    mode,
    token,
    csrfToken: "csrf-value",
    t: key => key,
    i18n: { language: "vi" },
    systemData: {
      dynamicConfig: {
        site_name: "QuangIT",
        site_description: "Site",
        site_logo: "/logo.svg",
        site_shortcut_icon: "/favicon.ico",
        site_url: "",
        site_theme: "light",
        site_font: "",
        site_keywords: "",
        site_og_locale: "vi_VN",
        site_title: "QuangIT",
        site_canonical: "",
        site_announcement_enabled: false,
        site_announcement_version: 1
      },
      systemConfig: {
        app: { lang: "vi" },
        pusher: { key: "", cluster: "" }
      },
      analytics: { visitorId: "", sessionId: "", visitId: "" }
    }
  });

test("forgot page asks for an identifier and shows no password fields", async () => {
  const html = await render("forgot");
  assert.match(html, /name="username"/);
  assert.doesNotMatch(html, /name="password"/);
  assert.match(html, /pages.forgot_description/);
});

test("reset page requires a token and matching password inputs", async () => {
  const invalid = await render("reset");
  assert.match(invalid, /auth.reset_link_invalid/);
  assert.doesNotMatch(invalid, /<form/);
  const html = await render("reset", "valid-token");
  assert.match(html, /name="password"/);
  assert.match(html, /name="confirmPassword"/);
  assert.doesNotMatch(html, /name="username"/);
});

test("browser sends password confirmation and displays forgot success", () => {
  const script = fs.readFileSync(path.join(root, "public/js/scripts.js"), "utf8");
  assert.match(script, /confirmPassword: data.confirmPassword/);
  assert.match(script, /App\.toast\(form.dataset.successMessage\)/);
  assert.match(script, /location.href = "\/auth\/login"/);
});
