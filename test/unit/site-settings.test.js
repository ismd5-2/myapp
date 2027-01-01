const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("site settings are centralized and wired into layout defaults", () => {
  const service = read("services/siteSettings.js");
  const view = read("services/view.js");
  const i18n = read("services/i18n.js");
  const container = read("views/themes/default/container.ejs");
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/website-settings.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");

  assert.match(service, /app_name/);
  assert.match(service, /siteDescription/);
  assert.match(service, /site_theme/);
  assert.match(service, /site_language/);
  assert.match(service, /maintenance/);
  assert.match(view, /site_theme/);
  assert.match(view, /c\.app_name/);
  assert.match(i18n, /site_language/);
  assert.match(i18n, /configs\?\.app_name/);
  assert.match(container, /data-configured-theme/);
  assert.match(read("public/js/theme-bootstrap.js"), /data-bs-theme/);
  assert.match(admin, /\/api\/admin\/site-settings/);
  assert.match(admin, /\/login\?admin=1/);
});

test("uploaded site logos persist in a dedicated Docker volume", () => {
  const compose = read("docker-compose.yml");
  assert.match(compose, /site_uploads_data:\/app\/public\/uploads\/site/);
});

test("site favicon is configurable, persisted and rendered from dynamic config", () => {
  const service = read("services/siteSettings.js");
  const router = read("routers/admin.js");
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/website-settings.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  const container = read("views/themes/default/container.ejs");
  const favicon = fs.readFileSync(path.join(root, "public/media/logos/favicon.ico"));

  assert.equal(favicon.readUInt16LE(0), 0);
  assert.equal(favicon.readUInt16LE(2), 1);
  assert.ok(favicon.readUInt16LE(4) > 0);
  assert.match(service, /site_shortcut_icon/);
  assert.match(service, /async function updateFavicon/);
  assert.match(service, /pwa_icon_192/);
  assert.match(service, /pwa_icon_512/);
  assert.match(service, /pwa_apple_icon/);
  assert.match(service, /pwa_icon_version/);
  assert.match(service, /pngBuffer\(pwa\.icon192, 192\)/);
  assert.match(router, /router\.post\("\/site-settings\/favicon"/);
  assert.match(router, /req\.body\?\.pwa/);
  assert.match(admin, /\/api\/admin\/site-settings\/favicon/);
  assert.match(admin, /pwaPng\(current\.file, 192\)/);
  assert.match(admin, /pwaPng\(current\.file, 512\)/);
  assert.match(admin, /pwaPng\(current\.file, 180\)/);
  assert.match(admin, /"\.ico,image\/x-icon,image\/vnd\.microsoft\.icon"/);
  assert.match(container, /dynamicConfig\.site_shortcut_icon/);
  assert.doesNotMatch(container, /site_url%>\/media\/logos\/favicon\.ico/);
});

test("maintenance page uses configured branding and localized text", () => {
  const page = read("views/themes/default/error/maintenance.ejs");
  assert.match(page, /dynamicConfig\.site_logo/);
  assert.match(page, /maintenance\.title/);
  assert.match(page, /maintenance\.message/);
  assert.doesNotMatch(page, /We're Launching Soon/);
});

test("custom CSS and JS are editable, formatted and persisted separately", async () => {
  const service = read("services/customCode.js");
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/website-settings.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  const container = read("views/themes/default/container.ejs");
  const compose = read("docker-compose.yml");

  const { format } = require("../../services/customCode");
  assert.equal(await format("css", "body{color:red}"), "body {\n  color: red;\n}\n");
  assert.equal(await format("js", "const answer={value:42}"), "const answer = { value: 42 };\n");
  assert.match(service, /custom\.css/);
  assert.match(service, /custom\.js/);
  assert.doesNotMatch(admin, /\/api\/admin\/(?:site-code|email-templates)/);
  assert.match(admin, /\/admin\?tab=layout&editor=/);
  assert.match(admin, /\/admin\?tab=layout&studio=email/);
  assert.match(read("routers/admin.js"), /router\.get\("\/site-code"/);
  assert.match(read("admin-assets/js/studio-source.js"), /Định dạng|Format/);
  assert.match(container, /\/custom\/custom\.css\?v=/);
  assert.match(container, /\/custom\/custom\.js\?v=/);
  assert.match(container, /render_content !== "users\/content"/);
  assert.match(compose, /custom_code_data:\/app\/public\/custom/);
});

test("visitor announcement uses AJAX modal loading and 1 or 3 day snooze", () => {
  const scripts = read("public/js/scripts.js");
  const fragments = read("services/fragments.js");
  const modal = read("views/themes/default/modals/site-announcement.ejs");
  const frontendConfig = read("views/themes/default/footer/config.ejs");

  assert.match(frontendConfig, /announcement:\s*\{/);
  assert.match(frontendConfig, /site_announcement_enabled/);
  assert.match(frontendConfig, /site_announcement_version/);
  assert.match(scripts, /App\.loadModal\("site", "announcement"\)/);
  assert.match(scripts, /SITE_ANNOUNCEMENT_STORAGE/);
  assert.match(scripts, /siteAnnouncementShownVersion/);
  assert.match(scripts, /addEventListener\("app:page-loaded", showSiteAnnouncement\)/);
  assert.match(scripts, /\[1, 3\]/);
  assert.match(fragments, /registerModal\("site", "announcement"/);
  assert.match(modal, /data-announcement-snooze="1"/);
  assert.match(modal, /data-announcement-snooze="3"/);
});

test("main page content has spacing below the fixed header", () => {
  const css = read("public/css/custom.css");
  assert.match(css, /#kt_app_content\s*\{/);
  assert.match(css, /padding-top:\s*1\.25rem/);
});

test("website settings tabs keep save actions and result alerts local to each tab", () => {
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/website-settings.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");

  for (const tab of ["basic", "login", "announcement", "email", "css", "js"]) {
    assert.match(admin, new RegExp('addTab\\("' + tab + '"'));
  }

  assert.match(admin, /basicAlert\.dataset\.siteSettingsAlert = "basic"/);
  assert.match(admin, /saveBasic\.dataset\.siteSettingsSave = "basic"/);
  assert.match(admin, /announcementAlert\.dataset\.siteSettingsAlert = "announcement"/);
  assert.match(admin, /saveAnnouncement\.dataset\.siteSettingsSave = "announcement"/);
  assert.doesNotMatch(admin, /addTab\("(?:smtp|tables)"/);
  assert.match(admin, /save\.dataset\.siteSettingsSave = "siteTime"/);
  assert.match(admin, /saveSmtp\.dataset\.siteSettingsSave = "smtp"/);
  assert.doesNotMatch(
    read("admin-assets/js/admin/website.js") + read("admin-assets/js/admin/website-settings.js"),
    /addTab\("automation"/
  );
  assert.match(
    read("admin-assets/js/admin/website.js") + read("admin-assets/js/admin/website-settings.js"),
    /\/admin\?tab=retention/
  );
  assert.match(admin, /showLocal\(basicAlert/);
  assert.match(admin, /showLocal\(announcementAlert/);
  assert.match(admin, /\/admin\?tab=layout&editor=/);
  assert.match(admin, /announcementEnabled/);
  assert.match(admin, /appName/);
  assert.doesNotMatch(admin, /form\.addEventListener\("submit"[\s\S]{0,1200}announcementEnabled/);
});

test("website keeps compact pills and the separate SMTP screen retains its APIs", () => {
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/website-settings.js") +
    read("admin-assets/js/admin/system-cron.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  const router = read("routers/admin.js");
  const email = read("services/email.js");

  assert.match(admin, /nav nav-pills bg-light rounded-3 p-1 flex-nowrap overflow-auto/);
  assert.match(admin, /request\("\/api\/admin\/smtp"\)/);
  assert.match(admin, /\/api\/admin\/smtp\/test/);
  assert.match(admin, /backup_cleanup/);
  assert.match(admin, /audit_cleanup/);
  assert.match(admin, /analytics_cleanup/);
  assert.match(router, /router\.get\("\/smtp"/);
  assert.match(router, /router\.put\("\/smtp"/);
  assert.match(router, /router\.post\("\/smtp\/test"/);
  assert.match(email, /updateSmtp/);
  assert.match(email, /sendTest/);
});
