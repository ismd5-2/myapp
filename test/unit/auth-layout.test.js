const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("auth pages constrain uploaded logo size with a shared responsive class", () => {
  const css = read("public/css/custom.css");
  for (const file of [
    "views/themes/default/auth/login.ejs",
    "views/themes/default/auth/regsiter.ejs",
    "views/themes/default/auth/password-reset.ejs"
  ]) {
    assert.match(read(file), /class="auth-brand-logo"/, file);
    assert.match(
      read(file),
      /custom\.css\?v=<%=String\(process\.env\.RELEASE_SHA \|\| "dev"\)\.slice\(0, 12\)%>/,
      file
    );
  }
  assert.match(css, /\.auth-brand-logo\s*\{/);
  assert.match(css, /max-width:\s*min\(320px, 72vw\)/);
  assert.match(css, /max-height:\s*80px/);
  assert.match(css, /object-fit:\s*contain/);
});

test("forgot and reset password pages use the login-style Metronic auth shell", () => {
  const source = read("views/themes/default/auth/password-reset.ejs");
  assert.match(source, /bgi-size-cover/);
  assert.match(source, /auth\/appearance-head/);
  const css = read("public/css/auth-system.css");
  for (const variant of ["", "-night", "-mobile", "-mobile-night"]) {
    assert.ok(css.includes("/media/illustrations/lake" + variant + ".png"));
  }
  assert.match(source, /w-lg-50/);
  assert.match(source, /bg-body d-flex flex-column align-items-stretch flex-center rounded-4 w-md-600px/);
  assert.match(source, /site_description/);
  assert.match(source, /include\("\.\.\/footer\/language"\)/);
  assert.match(source, /include\('\.\.\/footer\/config'\)/);
  assert.match(source, /data-password-mode="<%=mode%>"/);
  assert.match(source, /data-auth-error/);
  assert.match(source, /data-auth-success/);
  assert.match(source, /pages\.forgot_description/);
  assert.match(source, /pages\.reset_description/);
});

test("password recovery keeps the existing backend form contract", () => {
  const source = read("views/themes/default/auth/password-reset.ejs");
  const scripts = read("public/js/auth-forms.js");
  assert.match(source, /id="kt_sign_in_form"/);
  assert.match(source, /name="username"/);
  assert.match(source, /name="password"/);
  assert.match(source, /name="confirmPassword"/);
  assert.match(scripts, /\/api\/auth\/password\/forgot/);
  assert.match(scripts, /\/api\/auth\/password\/reset/);
});
