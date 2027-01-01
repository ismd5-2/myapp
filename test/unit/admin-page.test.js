const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const vm = require("node:vm");
const ejs = require("ejs");

const root = path.resolve(__dirname, "../..");
test("admin view groups website and system tools under compact parent tabs", async () => {
  const html = await ejs.renderFile(path.join(root, "views/themes/default/users/content.ejs"), {
    lang: "vi",
    t: key => key
  });
  for (const tab of ["analytics", "users", "site", "system", "core", "addons"]) {
    assert.match(html, new RegExp('data-admin-tab="' + tab + '"'));
  }
  for (const child of [
    "wallets",
    "deposits",
    "affiliate",
    "languages",
    "configs",
    "notifications",
    "layout",
    "cron",
    "backups",
    "health",
    "ssh",
    "logs",
    "updates",
    "audit",
    "emails"
  ]) {
    assert.doesNotMatch(html, new RegExp('data-admin-tab="' + child + '"'));
  }
  assert.doesNotMatch(html, /src="\/api\/admin\/assets\/js\/system-tasks\.js"/);
  assert.doesNotMatch(html, /src="\/api\/admin\/assets\/js\/admin-updates\.js"/);
  assert.match(html, /src="\/api\/admin\/assets\/js\/admin-access\.js\?v=[^"]+"/);
  assert.doesNotMatch(html, /\/users\/list/);
});

test("admin controller parses, exposes grouped subtabs and wires each protected API without HTML injection", () => {
  const controllers = [
    "admin.js",
    "admin/analytics.js",
    "admin/users.js",
    "admin/website.js",
    "admin/config-center.js",
    "admin/system.js",
    "admin/system-journals.js",
    "admin/system-cron.js",
    "admin/system-backups.js",
    "admin/website-settings.js",
    "admin/website-notifications.js",
    "admin/addons.js",
    "admin/security.js",
    "audit-log.js",
    "system-tasks.js",
    "admin-updates.js"
  ].map(file => fs.readFileSync(path.join(root, "admin-assets/js", file), "utf8"));
  for (const controller of controllers) new vm.Script(controller);
  const source = controllers.join("\n");
  for (const child of ["site", "languages", "configs", "tasks", "updates", "health", "logs", "ssh", "backups", "cron"])
    assert.match(source, new RegExp('\\"' + child + '\\"'));
  for (const route of [
    "/api/admin/analytics/dashboard",
    "/api/admin/analytics/visitors",
    "/api/admin/users",
    "/api/admin/site-settings",
    "/admin?tab=layout&editor=",
    "/api/admin/configs",
    "/api/admin/cron",
    "/api/admin/backups",
    "/api/admin/system/tasks",
    "/api/admin/system/updates",
    "/api/admin/audit"
  ]) {
    assert.ok(source.includes(route), route);
  }
  assert.doesNotMatch(source, /\.innerHTML\s*=/);
});
