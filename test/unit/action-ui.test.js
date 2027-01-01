const { viewSource } = require("../helpers/view-source");
const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(viewSource(file));

test("shared UI helpers provide Metronic dropdown actions and nearby result alerts", () => {
  const feedback = read("public/js/ui-feedback.js");
  assert.match(feedback, /function actionMenu\(/);
  assert.match(feedback, /dropdown-menu dropdown-menu-end shadow-sm/);
  assert.match(feedback, /actionNotice:/);
  assert.match(feedback, /app-toast-error/);
  assert.match(feedback, /app-toast-success/);
  assert.match(feedback, /actionMenu,/);
  assert.match(feedback, /toast,/);
  assert.match(feedback, /clearActionNotice:/);
});

test("resource-heavy screens use dropdown action menus instead of button clusters", () => {
  const files = read("examples/addons/file-manager/assets/file-manager.js");
  const addons = read("admin-assets/js/addon-manager.js");
  const addonExamples = read("public/js/addon-examples.js");
  const layout = read("admin-assets/js/layout-editor.js");
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/config-center.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/system-cron.js") +
    read("admin-assets/js/admin/system-backups.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  const qr = read("examples/addons/qr-studio/assets/qr-studio.js");

  assert.match(files, /App\.actionMenu\(menuItems/);
  assert.doesNotMatch(files, /node\("details"\)/);

  assert.match(addons, /App\.actionMenu\(actionItems/);
  assert.match(addons, /examples\.href = "\/addons\/examples"/);
  assert.match(addonExamples, /App\.actionMenu\(/);
  assert.match(addonExamples, /Download ZIP/);

  assert.match(layout, /App\.actionMenu\(/);
  assert.match(read("admin-assets/js/admin/config-center.js"), /App\.actionMenu/);
  assert.match(admin, /actions = App\.actionMenu/);
  assert.match(layout, /const mainActions = \[/);
  assert.match(layout, /App\.actionMenu\([\s\S]*allowed\("layout\.write"\)\s*\?\s*mainActions/);

  assert.match(qr, /data-download-menu/);
  assert.match(qr, /App\.actionMenu\(/);
});

test("save and edit results use shared feedback helpers", () => {
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/config-center.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/system-cron.js") +
    read("admin-assets/js/admin/system-backups.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  const profile = read("views/themes/default/account/content.ejs");
  const security = read("views/themes/default/account/settings.ejs");
  const manage = read("public/js/addon-manage.js");
  const notifications = read("public/js/notifications.js");
  const note = read("examples/addons/personal-notes/assets/public-note-share.js");
  const files = read("examples/addons/file-manager/assets/public-files-share.js");

  assert.match(admin, /App\.actionNotice\(target, value, error\)/);
  assert.match(admin, /data-config-actions/);
  assert.match(admin, /data-cron-form-actions/);
  assert.match(admin, /data-backup-toolbar/);

  assert.match(profile, /data-profile-avatar-save/);
  assert.match(read("public/js/profile-info.js"), /App\.toast\(App\.t\("profile\.avatar_updated"\)\)/);
  assert.match(security, /data-password-message[\s\S]*btn btn-primary/);
  assert.match(manage, /App\.actionNotice\(wrap/);
  assert.match(notifications, /data-push-status/);
  assert.match(note, /showError\(error\.message, button\)/);
  assert.match(files, /App\.actionNotice\(button/);
});

test("2FA recovery actions are compacted into a Bootstrap dropdown", () => {
  const security = read("views/themes/default/account/settings.ejs");
  assert.match(security, /data-2fa-copy-recovery/);
  assert.match(security, /dropdown-menu dropdown-menu-end shadow-sm/);
  assert.match(security, /data-bs-toggle="dropdown"/);
});

test("UI conventions are documented for future screens", () => {
  const docs = read("docs/UI_CONVENTIONS.md");
  assert.match(docs, /App\.actionMenu/);
  assert.match(docs, /App\.actionNotice/);
  assert.match(docs, /Từ ba thao tác trở lên/);
  assert.match(docs, /toast nổi/);
});
