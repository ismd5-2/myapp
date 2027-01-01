const { viewSource } = require("../helpers/view-source");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const User = require("../../models/User");
const userService = require("../../services/user");
const accountControl = require("../../services/accountControl");

const root = path.resolve(__dirname, "../..");
const read = file => viewSource(file);

test("account control schema stores timed locks and forced password state without leaking admin reason to safe user", () => {
  const until = new Date(Date.now() + 60 * 60 * 1000);
  const user = new User({
    name: "Control Test",
    email: "control@example.com",
    passwordHash: "hash",
    accountControl: {
      lockedUntil: until,
      lockReason: "Internal admin reason",
      forcePasswordChange: true
    }
  });

  assert.equal(user.accountControl.forcePasswordChange, true);
  assert.equal(user.accountControl.lockReason, "Internal admin reason");
  assert.equal(accountControl.isLocked(user), true);

  const safe = userService.createSafeUser(user);
  assert.equal(safe.accountControl.forcePasswordChange, true);
  assert.equal(new Date(safe.accountControl.lockedUntil).getTime(), until.getTime());
  assert.equal(safe.accountControl.lockReason, undefined);
  assert.equal(safe.accountControl.lockedBy, undefined);
  assert.doesNotMatch(JSON.stringify(safe), /Internal admin reason/);
  assert.doesNotMatch(JSON.stringify(user.toJSON()), /Internal admin reason/);
});

test("account lock state expires by absolute time", () => {
  assert.equal(accountControl.isLocked({ accountControl: { lockedUntil: new Date(Date.now() + 10000) } }), true);
  assert.equal(accountControl.isLocked({ accountControl: { lockedUntil: new Date(Date.now() - 10000) } }), false);
  assert.equal(accountControl.isLocked({ accountControl: { lockedUntil: null } }), false);
});

test("shared account policy denies disabled, locked, unverified and forced-password access", () => {
  for (const user of [
    { active: false },
    { status: "disabled" },
    { status: "banned" },
    { permissions: { login: false } },
    { emailVerification: { required: true, verified: false } },
    { accountControl: { lockedUntil: new Date(Date.now() + 60_000) } },
    { accountControl: { forcePasswordChange: true } }
  ])
    assert.throws(
      () => accountControl.assertAccess(user),
      error => [403, 423].includes(error.statusCode)
    );
  assert.doesNotThrow(() =>
    accountControl.assertAccess({ accountControl: { forcePasswordChange: true } }, { allowPasswordChange: true })
  );
  assert.throws(() => accountControl.assertAccess({ permissions: { login: false } }, { allowPasswordChange: true }));
  assert.doesNotThrow(() => accountControl.assertAccess({ emailVerification: { required: false, verified: false } }));
});

test("forced password change is enforced by API and page guards and clears after owner changes password", () => {
  const apiAuth = read("middleware/auth.js");
  const pageAuth = read("middleware/pageAuth.js");
  const auth = read("services/auth.js");
  const fragments = read("services/fragments.js");

  assert.match(apiAuth, /accountControl\.assertAccess/);
  for (const route of ["/api/auth/password/change", "/api/auth/logout", "/api/auth/me"]) {
    assert.ok(apiAuth.includes(route));
  }
  assert.match(apiAuth, /allowPasswordChange: allowed\.has\(path\)/);
  assert.match(pageAuth, /\/profile\?tab=security&forcePassword=1/);
  assert.match(pageAuth, /password_change_required/);
  assert.match(fragments, /forcePasswordChange === true/);
  assert.match(fragments, /String\(type\) === "settings" && String\(action\) === "security"/);
  assert.match(auth, /accountControl\.forcePasswordChange = false/);
  assert.match(auth, /"accountControl\.forcePasswordChange": false/);
});

test("admin account-control APIs audit changes, revoke sessions and protect the current admin", () => {
  const admin = read("routers/adminUsers.js");
  const service = read("services/accountControl.js");

  assert.match(admin, /"\/users\/:id\/account-control"/);
  assert.match(admin, /"\/users\/:id\/revoke-sessions"/);
  assert.match(admin, /user\.account_control/);
  assert.match(admin, /user\.sessions_revoke_all/);
  assert.match(admin, /admin\.self_admin_protected/);
  assert.match(service, /AuthSession\.updateMany/);
  assert.match(service, /activeSessionId: null/);
  assert.match(service, /invalidateUserSessions/);
  assert.match(service, /365 \* 24 \* 60 \* 60 \* 1000/);
});

test("admin Metronic user editor exposes timed lock, reason, forced password switch and dropdown session actions", () => {
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");

  assert.match(admin, /type = "checkbox"/);
  assert.match(admin, /input\("", "datetime-local"\)/);
  assert.match(admin, /lockReason\.maxLength = 500/);
  assert.match(admin, /forcePasswordChange/);
  assert.match(admin, /App\.actionMenu\(menuItems/);
  assert.match(admin, /revoke-sessions/);
  assert.match(admin, /account-control/);
  assert.match(admin, /badge badge-light-danger/);
  assert.match(admin, /badge badge-light-warning/);
});

test("post-login flow sends forced-password users directly to Security", () => {
  const client = read("public/js/auth-forms.js");
  assert.match(client, /function postLoginRedirect/);
  assert.match(client, /forcePasswordChange === true/);
  assert.match(client, /\/profile\?tab=security&forcePassword=1/);
  assert.match(client, /location\.replace\(postLoginRedirect\(result, redirect\)\)/);
  assert.match(client, /const redirect = sessionStorage\.getItem\("auth_2fa_redirect"\)/);
  assert.match(client, /location\.href = postLoginRedirect\(result, redirect\)/);
});

test("forced-password profile renders only password recovery path until the password changes", async () => {
  const content = read("views/themes/default/account/content.ejs");
  const toolbar = read("views/themes/default/header/user-toolbar.ejs");
  const container = read("views/themes/default/container.ejs");
  assert.match(content, /data-force-password-change/);
  assert.match(content, /forcePasswordChange \? "security"/);
  for (const initialAccountTab of ["profile", "security", "notifications", "activity", "unknown"]) {
    const forced = await ejs.renderFile(path.join(root, "views/themes/default/account/content.ejs"), {
      initialAccountTab,
      t: key => key,
      systemData: { dataUser: { accountControl: { forcePasswordChange: true }, settings: { f2a: { active: false } } } }
    });
    assert.match(forced, /data-initial-account-tab="security"/);
    assert.match(forced, /data-password-form/);
    assert.match(forced, /auth\.password_change_required_title/);
    assert.doesNotMatch(
      forced,
      /id="two-factor-card"|login-security|data-profile-avatar-input|data-profile-editor|account-security-nav/
    );
    for (const tab of ["profile", "notifications", "activity"]) {
      const anchor = forced.match(new RegExp('<a[^>]+data-account-tab="' + tab + '"[^>]*>'));
      assert.ok(anchor);
      assert.match(anchor[0], /d-none/);
      assert.match(anchor[0], /aria-selected="false"/);
    }
  }
  assert.match(toolbar, /forcePasswordChange !== true/);
  assert.match(container, /forcePasswordChange !== true/);

  const html = await ejs.renderFile(path.join(root, "views/themes/default/account/settings.ejs"), {
    t: key => key,
    systemData: {
      dataUser: {
        accountControl: { forcePasswordChange: true },
        settings: { f2a: { active: false } }
      }
    }
  });

  assert.match(html, /auth\.password_change_required_title/);
  assert.match(html, /data-password-form/);
  assert.doesNotMatch(html, /id="two-factor-card"/);
  assert.doesNotMatch(html, /login-security/);
});
