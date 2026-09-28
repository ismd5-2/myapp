const test = require("node:test");
const assert = require("node:assert/strict");
const view = require("../../services/view");

const req = { lang: "vi", t: key => key };
test("configured siteDescription reaches shared theme and page metadata", t => {
  const original = globalThis.configs;
  t.after(() => {
    globalThis.configs = original;
  });
  globalThis.configs = { siteDescription: "Mô tả do quản trị viên đặt", site_description: "Old fallback" };
  assert.equal(view.commonData(req).systemData.dynamicConfig.site_description, "Mô tả do quản trị viên đặt");
  globalThis.configs = { site_description: "Old fallback" };
  assert.equal(view.commonData(req).systemData.dynamicConfig.site_description, "Old fallback");
});
