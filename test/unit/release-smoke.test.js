const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const smoke = require("../../services/releaseSmoke");
const publicBrowserSmoke = require("../../services/publicBrowserSmoke");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("P7 classifies configured providers without exposing credentials", () => {
  const previous = globalThis.configs;
  const previousUrl = process.env.APP_URL;
  globalThis.configs = {
    site_url: "https://example.test",
    login_google_enabled: true,
    login_google_client_id: "google-id",
    login_google_client_secret: "google-secret",
    login_facebook_enabled: false,
    login_facebook_app_id: "facebook-id",
    login_facebook_app_secret: "facebook-secret",
    login_captcha_enabled: true,
    login_captcha_provider: "recaptcha_v2",
    login_captcha_v2_site_key: "site",
    login_captcha_v2_secret: "captcha-secret",
    login_captcha_site_key: "v3-site",
    login_captcha_secret: "v3-secret",
    smtp_host: "smtp.example.test",
    smtp_from_email: "sender@example.test",
    smtp_port: 465,
    smtp_secure: true
  };
  process.env.APP_URL = "https://example.test";
  try {
    const state = smoke.state();
    assert.equal(state.google_oauth.enabled, true);
    assert.equal(state.facebook_oauth.configured, true);
    assert.equal(state.facebook_oauth.enabled, false);
    assert.equal(state.recaptcha_v2.enabled, true);
    assert.equal(state.recaptcha_v3.configured, true);
    assert.equal(state.recaptcha_v3.enabled, false);
    assert.equal(state.smtp.enabled, true);
    assert.equal(JSON.stringify(state).includes("google-secret"), false);
    assert.equal(JSON.stringify(state).includes("captcha-secret"), false);
  } finally {
    globalThis.configs = previous;
    if (previousUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = previousUrl;
  }
});

test("P7 provider catalog and evidence errors stay bounded", () => {
  const ids = new Set(smoke.PROVIDERS.map(item => item.id));
  for (const id of [
    "google_oauth",
    "facebook_oauth",
    "recaptcha_v2",
    "recaptcha_v3",
    "turnstile",
    "telegram_otp",
    "smtp",
    "storage_s3",
    "backup_offsite",
    "browser_public",
    "browser_ci"
  ])
    assert.equal(ids.has(id), true, id);

  const error = smoke.safeError({
    name: "ProviderFailure",
    code: "E_PROVIDER",
    message: "x".repeat(1000)
  });
  assert.equal(error.message.length, 300);
  assert.equal(error.code, "E_PROVIDER");
  assert.equal(smoke.PROVIDERS.find(item => item.id === "browser_public").external, true);
  assert.equal(smoke.PROVIDERS.find(item => item.id === "browser_ci").external, true);
  assert.equal(publicBrowserSmoke.normalizeOrigin("https://quangit.pro/path"), "https://quangit.pro");
  assert.throws(() => publicBrowserSmoke.normalizeOrigin("file:///etc/passwd"));
});

test("P7 release identity and Admin UI are wired into deploy/runtime", () => {
  assert.match(read("Dockerfile"), /ARG RELEASE_SHA=unknown/);
  assert.match(read("Dockerfile"), /ENV RELEASE_SHA=\$\{RELEASE_SHA\}/);
  assert.match(read("docker-compose.yml"), /RELEASE_SHA: \$\{RELEASE_SHA:-unknown\}/);
  assert.match(read("deploy.sh"), /export RELEASE_SHA="\$NEW_COMMIT"/);
  assert.match(read("routers/admin.js"), /system\/release-smoke/);
  assert.match(read("admin-assets/js/admin.js"), /"release-smoke"/);
  assert.match(read("admin-assets/js/admin/system.js"), /release-smoke\.js/);
  assert.match(read("admin-assets/js/release-smoke.js"), /Provider & Release Smoke/);
  assert.match(read("package.json"), /release:smoke/);
  assert.match(read("package.json"), /release:browser-smoke/);
  assert.match(read(".github/workflows/full-ci.yml"), /Run production public browser smoke/);
  assert.match(read(".github/workflows/full-ci.yml"), /node scripts\/ci-live-reporter\.js browser/);
  assert.match(
    read("scripts/ci-live-reporter.js"),
    /PUBLIC_SMOKE_ORIGIN=.*PUBLIC_SMOKE_ORIGIN:\?Production origin required/
  );
  assert.match(read("scripts/release-smoke.js"), /record-browser-public/);
});
