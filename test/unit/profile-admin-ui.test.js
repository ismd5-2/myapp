const { viewSource } = require("../helpers/view-source");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");

const root = path.resolve(__dirname, "../..");
const read = file => viewSource(file);

test("profile tab keeps avatar/name editing and the header reflects email verification", async () => {
  const info = read("views/themes/default/account/info.ejs");
  assert.match(read("public/js/profile-info.js"), /\/api\/auth\/avatar/);
  assert.doesNotMatch(info, /profile\.role/);
  for (const verified of [true, false]) {
    const content = await ejs.renderFile(path.join(root, "views/themes/default/account/content.ejs"), {
      t: key => key,
      systemData: {
        dataUser: {
          avatar: "/avatar.png",
          name: "Member",
          email: "member@example.test",
          emailVerification: { verified }
        }
      }
    });
    assert.match(content, /<img src="\/avatar\.png" alt=""/);
    assert.equal((content.match(/data-profile-avatar-input/g) || []).length, 1);
    assert.equal((content.match(/<img /g) || []).length, 1);
    assert.match(content, /for="profile-display-name"/);
    assert.doesNotMatch(content, /data-profile-email-form/);
    assert.match(content, /<h1[^>]*>Member<\/h1>/);
    assert.equal(content.includes('href="/auth/verify-email"'), !verified);
  }
  // Đổi mật khẩu đã chuyển sang tab Bảo mật.
  assert.doesNotMatch(info, /data-password-form/);
  assert.doesNotMatch(info, /\/api\/auth\/password\/change/);
});

test("security tab renders the password form above the two-factor card", () => {
  const security = read("views/themes/default/account/settings.ejs");
  assert.match(security, /data-password-form/);
  assert.match(security, /\/api\/auth\/password\/change/);
  assert.ok(
    security.indexOf("data-password-card") < security.indexOf('id="two-factor-card"'),
    "password card must be rendered before the two-factor card"
  );
});

test("duplicate settings navigation is hidden and legacy route redirects to security tab", () => {
  const pages = read("routers/pages.js");
  const navbar = read("views/themes/default/header/navbar.ejs");
  const toolbar = read("views/themes/default/header/user-toolbar.ejs");
  const sidebar = read("views/themes/default/header/sidebar.ejs");
  assert.match(pages, /res\.redirect\(302, "\/profile\?tab=security"\)/);
  assert.doesNotMatch(navbar, /href="\/settings"/);
  assert.doesNotMatch(toolbar, /href="\/settings"/);
  assert.doesNotMatch(sidebar, /href="\/settings"/);
});

test("avatar uploads are persisted and JSON body limit supports base64 payloads", () => {
  const compose = read("docker-compose.yml");
  assert.match(compose, /avatars_data:\/app\/public\/uploads\/avatars/);
  assert.match(compose, /JSON_BODY_LIMIT: \$\{JSON_BODY_LIMIT:-4mb\}/);
});

test("admin user and config editors use Metronic cards, switches and spaced actions", () => {
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/config-center.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  assert.match(admin, /data\.userEditorHost|userEditorHost/);
  assert.match(admin, /form-check form-switch form-check-custom form-check-solid/);
  assert.match(admin, /d-flex justify-content-end gap-3 mt-6/);
  assert.match(admin, /publicInput\.checked = Boolean\(item\?\.public\)/);
});

test("profile initial tab is server rendered and profile/security/notifications/activity tab changes use AJAX", () => {
  const pages = read("routers/pages.js");
  const content = read("views/themes/default/account/content.ejs");
  assert.match(pages, /\["security", "notifications", "activity"\]\.includes\(req\.query\.tab\)/);
  assert.match(content, /data-account-tab="notifications"/);
  assert.match(content, /data-account-tab="activity"/);
  assert.match(content, /accountInitialTab === "notifications" \? "notifications"/);
  assert.match(content, /href="\/profile\?tab=security"/);
  assert.doesNotMatch(content, /profile-content\.js|history\.pushState|\/api\/fragments\/section/);
  assert.doesNotMatch(content, /showTab\(new URLSearchParams\(location\.search\)/);
});
