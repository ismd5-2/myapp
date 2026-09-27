const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("site settings are centralized and wired into layout defaults", () => {
  const service = read("services/siteSettings.js");
  const view = read("services/view.js");
  const i18n = read("services/i18n.js");
  const container = read("views/themes/default/container.ejs");
  const admin = read("public/js/admin.js");

  assert.match(service, /app_name/);
  assert.match(service, /siteDescription/);
  assert.match(service, /site_theme/);
  assert.match(service, /site_language/);
  assert.match(service, /maintenance/);
  assert.match(view, /site_theme/);
  assert.match(view, /c\.app_name/);
  assert.match(i18n, /site_language/);
  assert.match(i18n, /configs\?\.app_name/);
  assert.match(container, /data-bs-theme/);
  assert.match(admin, /\/api\/admin\/site-settings/);
  assert.match(admin, /\/login\?admin=1/);
});

test("uploaded site logos persist in a dedicated Docker volume", () => {
  const compose = read("docker-compose.yml");
  assert.match(compose, /site_uploads_data:\/app\/public\/uploads\/site/);
});

test("maintenance page uses configured branding and localized text", () => {
  const page = read("views/themes/default/error/maintenance.ejs");
  assert.match(page, /dynamicConfig\.site_logo/);
  assert.match(page, /maintenance\.title/);
  assert.match(page, /maintenance\.message/);
  assert.doesNotMatch(page, /We're Launching Soon/);
});
