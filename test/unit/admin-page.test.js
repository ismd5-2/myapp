const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const vm = require("node:vm");
const ejs = require("ejs");

const root = path.resolve(__dirname, "../..");
test("admin view renders all management tabs and loads its controller", async () => {
  const html = await ejs.renderFile(path.join(root, "views/themes/default/users/content.ejs"), {
    lang: "vi",
    t: key => key
  });
  for (const tab of ["analytics", "users", "site", "configs", "cron", "backups", "audit"]) {
    assert.match(html, new RegExp('data-admin-tab="' + tab + '"'));
  }
  assert.match(html, /src="\/js\/admin\.js"/);
  assert.doesNotMatch(html, /\/users\/list/);
});

test("admin controller parses and wires each protected API without HTML injection", () => {
  const controllers = ["admin.js", "audit-log.js"].map(file =>
    fs.readFileSync(path.join(root, "public/js", file), "utf8")
  );
  for (const controller of controllers) new vm.Script(controller);
  const source = controllers.join("\n");
  new vm.Script(source);
  for (const route of [
    "/api/admin/analytics/dashboard",
    "/api/admin/analytics/visitors",
    "/api/admin/users",
    "/api/admin/site-settings",
    "/api/admin/site-code",
    "/api/admin/configs",
    "/api/admin/cron",
    "/api/admin/backups",
    "/api/admin/audit"
  ]) {
    assert.ok(source.includes(route), route);
  }
  assert.doesNotMatch(source, /\.innerHTML\s*=/);
});
