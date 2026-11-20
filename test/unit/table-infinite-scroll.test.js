const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("shared table helper loads ten rows at eighty percent of each table", () => {
  const scripts = read("public/js/scripts.js");
  assert.match(scripts, /function infiniteTable\(/);
  assert.match(scripts, /tableScrollProgress\(table, scrollRoot\) < threshold/);
  assert.match(scripts, /const TABLE_SCROLL_THRESHOLD = 0\.8/);
  assert.match(scripts, /IntersectionObserver/);
  assert.match(scripts, /retry\.addEventListener/);
  assert.match(scripts, /observer\?\.disconnect\(\)/);
  assert.match(scripts, /const LOCAL_TABLE_SIZE = 10/);
  assert.match(scripts, /spinner-border spinner-border-sm text-primary/);
  assert.match(scripts, /infiniteTable,/);
});

test("admin users and email logs use remote infinite pagination with ten rows", () => {
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  assert.match(admin, /const TABLE_PAGE_SIZE = 10/);
  assert.match(admin, /userInfinite = App\.ui\.remoteTable/);
  assert.match(admin, /emailInfinite = App\.ui\.remoteTable/);
  assert.match(admin, /mode: "page"/);
  assert.match(admin, /request\("\/api\/admin\/emails\?" \+ query, \{ signal \}\)/);
  assert.doesNotMatch(admin, /data-admin-more/);
  assert.doesNotMatch(admin, /data-email-more/);
});

test("audit log uses cursor infinite loading instead of a load-more button", () => {
  const audit = read("admin-assets/js/audit-log.js");
  assert.match(audit, /params\.set\("limit", String\(limit\)\)/);
  assert.match(audit, /window\.App\.ui\.remoteTable/);
  assert.match(audit, /fetchPage: \(\{ cursor, limit, query, signal \}\)/);
  assert.match(audit, /infinite\?\.destroy\(\)/);
  assert.doesNotMatch(audit, /window\.App\.infiniteTable/);
  assert.doesNotMatch(audit, /Load more/);
  assert.doesNotMatch(audit, /Xem thêm/);
});

test("table infinite-scroll convention is documented", () => {
  const docs = read("docs/UI_CONVENTIONS.md");
  assert.match(docs, /10 dòng/);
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
  assert.match(read("AGENTS.md"), /Table Infinite Scroll/);
});
