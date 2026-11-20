const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Admin addons contains central OSINT navigation and uses same existing admin-only API", () => {
  const admin = read("admin-assets/js/admin.js");
  const module = read("admin-assets/js/admin/addons.js");
  const page = read("admin-assets/js/admin/osint.js");
  assert.match(admin, /osint: "addons"/);
  assert.match(admin, /osint: "addons.manage"/);
  assert.match(admin, /\["osint", App\.t\("osint\.adminTitle"\)\]/);
  assert.match(module, /renderAdminOsint\(ctx\.panel\)/);
  assert.match(page, /\/api\/addons\/osint\/tools\//);
  assert.match(page, /request\(tool, "\/settings"/);
  assert.match(page, /hasToken/);
  assert.match(page, /token\.value = ""/);
  assert.match(page, /await App\.confirm/);
  assert.doesNotMatch(page, /\/api\/admin\/site-settings|localStorage/);
});

test("one key may be applied to all four workers without disclosing existing secrets", () => {
  const page = read("admin-assets/js/admin/osint.js");
  for (const tool of ["sherlock", "spiderfoot", "theharvester", "amass"])
    assert.match(page, new RegExp('"' + tool + '"'));
  assert.match(page, /name !== "epieos"/);
  assert.match(page, /endpoint: "http:\/\/osint-" \+ id \+ ":8765\/"/);
  assert.match(page, /header: "Authorization", bearer: true/);
  assert.match(page, /sharedInput\.type = "password"/);
  assert.match(page, /sharedInput\.value = ""/);
});

test("the lookup page keeps search/history but no longer shows admin connection forms", () => {
  const css = read("public/css/custom.css");
  const ui = read("examples/addons/_shared/osint-ui.js");
  const backend = read("examples/addons/_shared/osint.js");
  assert.match(css, /\[data-addon-page="osint"\] \[data-osint\] > details/);
  assert.match(ui, /id === "osint" \? \[\] : \[settings\(\)\]/);
  assert.match(backend, /api\.get\(\s*"\/settings",\s*admin,/);
  assert.match(backend, /api\.put\(\s*"\/settings",\s*admin,/);
  assert.match(backend, /secrets\.encrypt\(body\.token\)/);
  assert.match(backend, /if \(body\.token\) data\.token/);
});
