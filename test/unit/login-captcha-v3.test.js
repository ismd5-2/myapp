const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("reCAPTCHA v3 validates invisible action and risk score on the server", () => {
  const backend = read("services/loginCaptcha.js");
  const frontend = read("public/js/login-methods.js");
  const settings = read("services/loginMethodsSettings.js");
  const admin = read("public/js/login-methods-admin.js");

  assert.match(backend, /data\.action !== action/);
  assert.match(backend, /score < minScore/);
  assert.match(backend, /captchaMinScore/);
  assert.match(frontend, /grecaptcha\.execute\(settings\.captchaSiteKey, \{ action \}\)/);
  assert.match(frontend, /render=" \+/);
  assert.doesNotMatch(frontend, /grecaptcha\.render/);
  assert.match(settings, /login_captcha_min_score/);
  assert.match(settings, /configured\("login_captcha_secret"\)/);
  assert.match(admin, /reCAPTCHA v3/);
  assert.match(admin, /captchaMinScore/);
});
