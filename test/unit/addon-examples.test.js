const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("sample addon catalog installs directly while manual ZIP upload remains available", () => {
  const router = read("routers/addons.js");
  const managerUi = read("admin-assets/js/addon-manager.js");
  const catalogUi = read("public/js/addon-examples.js");
  const page = read("views/themes/default/addons/examples.ejs");

  new vm.Script(catalogUi);
  assert.match(router, /post\("\/examples\/:id\/install"/);
  assert.match(router, /source: "library"/);
  assert.match(router, /view\.page\("addons\/examples"/);
  assert.match(page, /data-addon-examples/);
  assert.match(catalogUi, /"\/examples\/" \+ encodeURIComponent\(item\.id\) \+ "\/install"/);
  assert.match(catalogUi, /Cài đặt/);
  assert.match(catalogUi, /Cập nhật/);
  assert.match(catalogUi, /Tải ZIP/);
  assert.match(router, /example\.publicHas\(req\.params\.id\)/);
  assert.match(managerUi, /file\.type = "file"/);
  assert.match(managerUi, /file\.accept = "\.zip,application\/zip"/);
  assert.match(managerUi, /examples\.href = "\/addons\/examples"/);
});
