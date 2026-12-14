const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("auth CAPTCHA supports reCAPTCHA v2/v3 and Cloudflare Turnstile while social OAuth stays CAPTCHA-free", () => {
  const backend = read("services/loginCaptcha.js");
  const frontend = read("public/js/login-methods.js");
  const widget = read("public/js/auth-captcha.js");
  const settings = read("services/loginMethodsSettings.js");
  const admin = read("admin-assets/js/login-methods-admin.js");
  const router = read("routers/auth.js");
  const csp = read("middleware/securityHeaders.js");
  const credentials = read("services/credentialProviders.js");

  assert.match(settings, /recaptcha_v2/);
  assert.match(settings, /recaptcha_v3/);
  assert.match(settings, /turnstile/);
  assert.match(settings, /login_captcha_v2_site_key/);
  assert.match(settings, /login_captcha_v2_secret/);
  assert.match(settings, /login_captcha_turnstile_site_key/);
  assert.match(settings, /login_captcha_turnstile_secret/);
  assert.match(settings, /login_captcha_provider/);
  assert.match(settings, /login_captcha_min_score/);

  assert.match(backend, /https:\/\/www\.google\.com\/recaptcha\/api\/siteverify/);
  assert.match(backend, /https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/siteverify/);
  assert.match(backend, /data\.action !== action/);
  assert.match(backend, /score < minScore/);
  assert.match(backend, /selected\.provider === "recaptcha_v2"/);
  assert.match(backend, /selected\.provider === "turnstile"/);
  assert.deepEqual(
    require("../../services/loginCaptcha").ACTIONS,
    new Set(["login", "register", "telegram_login", "forgot_password", "support_access"])
  );

  assert.match(widget, /grecaptcha\.execute\(siteKey, \{ action \}\)/);
  assert.match(widget, /window\.grecaptcha\.render/);
  assert.match(widget, /window\.turnstile\.render/);
  assert.match(widget, /sdk\(\)\.getResponse/);
  assert.match(frontend, /data-social-provider/);
  const socialHandler = frontend.slice(
    frontend.lastIndexOf(
      'methods?.querySelectorAll("[data-social-provider]")',
      frontend.indexOf('const otpBox = form.querySelector("[data-telegram-code]")')
    ),
    frontend.indexOf('const otpBox = form.querySelector("[data-telegram-code]")')
  );
  assert.doesNotMatch(socialHandler, /captchaToken\(/);

  const start = router.search(/router\.post\(\s*"\/social\/:provider\/start"/);
  const link = router.search(/router\.post\(\s*"\/social\/:provider\/link"/);
  assert.ok(start >= 0 && link > start, "expected the social start route before the link route");
  const socialRoute = router.slice(start, link);
  assert.match(socialRoute, /services\.socialLogin\.start\(/);
  assert.doesNotMatch(socialRoute, /loginCaptcha\.verify|captchaToken/);

  assert.match(admin, /Google reCAPTCHA v2 Checkbox/);
  assert.match(admin, /Google reCAPTCHA v3/);
  assert.match(admin, /Cloudflare Turnstile/);
  assert.match(admin, /captchaProvider/);
  assert.match(admin, /captchaV2SiteKey/);
  assert.match(admin, /captchaTurnstileSiteKey/);

  assert.match(credentials, /login_captcha_v2_secret/);
  assert.match(credentials, /login_captcha_turnstile_secret/);
  assert.match(csp, /https:\/\/challenges\.cloudflare\.com/);
});
