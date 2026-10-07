const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("shared table helper loads ten rows at about seventy percent scroll", () => {
  const scripts = read("public/js/scripts.js");
  assert.match(scripts, /function infiniteTable\(/);
  assert.match(scripts, /pageScrollProgress\(\) < threshold/);
  assert.match(scripts, /Number\(options\.threshold\) \|\| 0\.7/);
  assert.match(scripts, /const LOCAL_TABLE_SIZE = 10/);
  assert.match(scripts, /spinner-border spinner-border-sm text-primary/);
  assert.match(scripts, /infiniteTable,/);
});

test("admin users and email logs use remote infinite pagination with ten rows", () => {
  const admin =
    read("public/js/admin.js") +
    read("public/js/admin/analytics.js") +
    read("public/js/admin/users.js") +
    read("public/js/admin/website.js") +
    read("public/js/admin/system.js") +
    read("public/js/admin/addons.js") +
    read("public/js/admin/security.js");
  assert.match(admin, /const TABLE_PAGE_SIZE = 10/);
  assert.match(admin, /userInfinite = App\.infiniteTable/);
  assert.match(admin, /emailInfinite = App\.infiniteTable/);
  assert.match(admin, /page \* TABLE_PAGE_SIZE < result\.total/);
  assert.match(admin, /\/api\/admin\/emails\?limit=" \+/);
  assert.doesNotMatch(admin, /data-admin-more/);
  assert.doesNotMatch(admin, /data-email-more/);
});

test("audit log uses cursor infinite loading instead of a load-more button", () => {
  const audit = read("public/js/audit-log.js");
  assert.match(audit, /query\.set\("limit", "10"\)/);
  assert.match(audit, /window\.App\.infiniteTable/);
  assert.match(audit, /hasMore: \(\) => active\(\) && Boolean\(cursor\)/);
  assert.doesNotMatch(audit, /Load more/);
  assert.doesNotMatch(audit, /Xem thêm/);
});

test("table infinite-scroll convention is documented", () => {
  const docs = read("docs/UI_CONVENTIONS.md");
  assert.match(docs, /10 dòng/);
  assert.match(docs, /70%/);
  assert.match(docs, /App\.infiniteTable/);
});
