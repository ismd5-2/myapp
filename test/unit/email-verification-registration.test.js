const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("new-account email verification is opt-in without locking legacy users", () => {
  const userModel = read("models/User.js");
  const settings = read("services/siteSettings.js");
  const auth = read("services/auth.js");
  const router = read("routers/auth.js");
  const policy = read("services/accountControl.js");

  assert.match(userModel, /emailVerification:[\s\S]*required:[\s\S]*default: false/);
  assert.match(settings, /require_email_verification/);
  assert.match(settings, /requireEmailVerification/);
  assert.match(auth, /requireEmailVerification = false/);
  assert.match(policy, /emailVerification\?\.required === true/);
  assert.match(policy, /auth\.email_verification_required/);
  assert.match(auth, /await sendVerificationEmail\(user\)/);
  assert.match(auth, /User\.deleteOne/);
  assert.match(router, /siteSettings\.get\(\)\.requireEmailVerification/);
  assert.match(router, /requiresEmailVerification: requireEmailVerification/);
});

test("registration UI explains verification and redirects to the verification notice", () => {
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website-settings.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  const scripts = read("public/js/auth-forms.js");
  const pages = read("routers/pages.js");
  const verify = read("views/themes/default/emails/verify.ejs");

  assert.match(admin, /Yêu cầu xác minh email khi tạo tài khoản/);
  assert.match(admin, /requireEmailVerification\.checked/);
  assert.match(scripts, /\/auth\/verify-email\?sent=1/);
  assert.match(scripts, /requiresEmailVerification/);
  assert.match(pages, /verificationSent: req => req\.query\.sent === "1"/);
  assert.match(verify, /pages\.verification_email_sent/);
});

test("Vietnamese user addon label is presented as Tiện ích", () => {
  const vi = JSON.parse(read("locales/vi.json"));
  assert.equal(vi.addons.catalog, "Tiện ích");
});

test("verification resend is rendered only for a signed-in unverified account", () => {
  const ejs = require("ejs");
  const template = fs
    .readFileSync(path.join(root, "views/themes/default/emails/verify.ejs"), "utf8")
    .replace(/<%-include[\s\S]*?%>/g, "");
  for (const user of [null, { emailVerification: { verified: false } }, { emailVerification: { verified: true } }]) {
    const html = ejs.render(template, {
      user,
      token: "",
      verificationSent: false,
      cspNonce: "test",
      i18n: { language: "vi" },
      t: key => key,
      systemData: { dynamicConfig: {} }
    });
    assert.equal(html.includes("data-resend-verification"), Boolean(user && !user.emailVerification.verified));
  }
  assert.doesNotMatch(read("views/themes/default/auth/login.ejs"), /data-resend-verification/);
});

test("verification-only account access remains blocked by default", () => {
  const policy = require("../../services/accountControl");
  const pending = { emailVerification: { required: true, verified: false } };
  assert.throws(
    () => policy.assertAccess(pending),
    error => error.statusCode === 403
  );
  assert.doesNotThrow(() => policy.assertAccess(pending, { allowEmailVerification: true }));
  assert.throws(() => policy.assertAccess({ ...pending, active: false }, { allowEmailVerification: true }));
});
