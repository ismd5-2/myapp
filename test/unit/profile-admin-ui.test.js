const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("profile UI exposes avatar and password change without role", () => {
  const info = read("views/themes/default/account/info.ejs");
  const content = read("views/themes/default/account/content.ejs");
  assert.match(info, /\/api\/auth\/avatar/);
  assert.match(info, /\/api\/auth\/password\/change/);
  assert.match(info, /data-profile-avatar-input/);
  assert.match(info, /data-password-form/);
  assert.doesNotMatch(info, /profile\.role/);
  assert.match(content, /systemData\.dataUser\.avatar/);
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
  const admin = read("public/js/admin.js");
  assert.match(admin, /data\.userEditorHost|userEditorHost/);
  assert.match(admin, /form-check form-switch form-check-custom form-check-solid/);
  assert.match(admin, /d-flex justify-content-end gap-3 mt-6/);
  assert.match(admin, /publicInput\.checked = item\.public === true/);
});


test("profile initial tab is server rendered and only tab changes use AJAX", () => {
  const pages = read("routers/pages.js");
  const content = read("views/themes/default/account/content.ejs");
  assert.match(pages, /initialAccountTab: req => req\.query\.tab === "security" \? "security" : "profile"/);
  assert.match(content, /include\(accountInitialTab === "security" \? "settings" : "info"\)/);
  assert.match(content, /let currentTab = root\.dataset\.initialAccountTab/);
  assert.doesNotMatch(content, /showTab\(new URLSearchParams\(location\.search\)/);
});
