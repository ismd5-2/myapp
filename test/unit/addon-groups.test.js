const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Internet utilities are presented as eight non-overlapping groups", () => {
  const groups = require("../../services/addons/groups").list();
  const members = groups.flatMap(group => group.members);

  assert.equal(groups.length, 8);
  assert.equal(members.length, 40);
  assert.equal(new Set(members).size, 40);

  const domain = groups.find(group => group.id === "domain-network");
  assert.ok(domain);
  for (const id of ["domain-dns", "ssl-checker", "ip-lookup", "http-headers", "port-checker"])
    assert.ok(domain.members.includes(id), "missing grouped domain tool " + id);
  assert.equal(domain.combined, "domain-scan");
});

test("Utility Library supports grouped install, search and direct enable switches", () => {
  const router = read("routers/addons.js");
  const view = read("views/themes/default/addons/examples.ejs");
  const library = read("public/js/addon-examples.js");

  assert.match(router, /addon\.group\.install/);
  assert.match(router, /post\("\/examples\/:id\/enabled"/);
  assert.match(router, /pages\.get\("\/groups\/:id"/);
  assert.match(view, /data-example-search/);
  assert.match(view, /d-flex flex-column gap-4/);
  assert.match(library, /form-check form-switch/);
  assert.match(library, /Tìm tiện ích|Search utilities/);
});

test("Grouped workspace runs related checks together and catalog controls quick menu", () => {
  const grouped = read("public/js/addon-group.js");
  const catalog = read("public/js/addon-catalog.js");
  const menu = read("public/js/addon-menu.js");

  for (const endpoint of [
    "internet-tools/domain-dns",
    "internet-tools/ssl-checker",
    "internet-tools/ip-lookup",
    "internet-tools/http-status",
    "internet-tools/redirect-tester"
  ])
    assert.ok(grouped.includes(endpoint), "missing combined endpoint " + endpoint);

  assert.match(grouped, /Kiểm tra tổng hợp/);
  assert.match(catalog, /Hiện ở menu nhanh/);
  assert.match(catalog, /form-check form-switch/);
  assert.match(catalog, /addons:changed/);
  assert.match(menu, /item\.href \|\|/);
});
