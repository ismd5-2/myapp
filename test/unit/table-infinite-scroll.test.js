const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("shared table helper loads ten rows at eighty percent of each table", () => {
  const scripts = read("public/js/table-scroll.js");
  assert.match(scripts, /function infiniteTable\(/);
  assert.match(scripts, /tableScrollProgress\(table, scrollRoot\) < threshold/);
  assert.match(scripts, /const TABLE_SCROLL_THRESHOLD = 0\.8/);
  assert.match(scripts, /IntersectionObserver/);
  assert.match(scripts, /retry\.addEventListener/);
  assert.match(scripts, /observer\?\.disconnect\(\)/);
  assert.match(scripts, /const LOCAL_TABLE_SIZE = 10/);
  assert.match(scripts, /spinner-border spinner-border-sm text-primary/);
  assert.match(scripts, /App\.infiniteTable = infiniteTable/);
  for (const template of [
    "container",
    "emails/verify",
    "auth/login",
    "auth/password-reset",
    "auth/regsiter",
    "auth/native-captcha"
  ]) {
    const view = read("views/themes/default/" + template + ".ejs");
    const files = [...view.matchAll(/\/js\/([\w-]+)\.js/g)].map(match => match[1]);
    assert.ok(files.includes("scripts"), template);
    assert.equal(files[files.indexOf("scripts") + 1], "table-scroll", template);
    assert.equal(files.filter(file => file === "table-scroll").length, 1);
  }
});

test("admin users use managed tables while email logs retain their cursor pagination", () => {
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  assert.match(admin, /const TABLE_PAGE_SIZE = 10/);
  assert.match(admin, /userInfinite = App\.ui\.dataTable/);
  assert.match(admin, /tableId: "admin.users"/);
  assert.match(admin, /emailInfinite = App\.ui\.dataTable/);
  assert.match(admin, /mode: "page"/);
  assert.match(admin, /request\("\/api\/admin\/emails\?" \+ query, \{ signal \}\)/);
  assert.doesNotMatch(admin, /data-admin-more/);
  assert.doesNotMatch(admin, /data-email-more/);
});

test("audit log requests numbered pages or cursor batches through one managed table", () => {
  const audit = read("admin-assets/js/audit-log.js");
  assert.match(audit, /params\.set\("limit", String\(limit\)\)/);
  assert.match(audit, /window\.App\.ui\.dataTable/);
  assert.match(audit, /fetchPage: \(\{ page, cursor, limit, query, signal, numbered \}\)/);
  assert.match(audit, /if \(numbered\) params\.set\("page", String\(page\)\)/);
  assert.match(audit, /else if \(cursor\) params\.set\("cursor", cursor\)/);
  assert.match(audit, /infinite\.destroy\(\)/);
  assert.doesNotMatch(audit, /window\.App\.infiniteTable/);
  assert.doesNotMatch(audit, /Load more/);
  assert.doesNotMatch(audit, /Xem thêm/);
});

test("table infinite-scroll convention is documented", () => {
  const docs = read("docs/UI_CONVENTIONS.md");
  assert.match(docs, /50 dòng\/trang/);
  assert.match(docs, /80%/);
  assert.match(docs, /App\.infiniteTable/);
});

test("existing remote tables use 80% threshold", () => {
  for (const name of ["api-management", "audit-log", "core-platform", "trash"]) {
    const source = read("admin-assets/js/" + name + ".js");
    assert.doesNotMatch(source, /threshold: 0\.7/, name);
  }
});

test("table contract is required for future code", () => {
  const agents = read("AGENTS.md");
  assert.match(agents, /DataTables — chuẩn Web\/Admin/);
  assert.match(agents, /50 dòng\/trang/);
});
