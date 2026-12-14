const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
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

test("legacy branding is consistent in the theme, install manifest and public settings without editing stored values", async t => {
  const Config = require("../../models/Config");
  const config = require("../../services/config");
  const app = require("express")();
  const original = globalThis.configs;
  t.after(() => {
    globalThis.configs = original;
  });
  const stored = [
    { key: "app_name", value: "QuangIT" },
    { key: "site_title", value: "Quang" },
    { key: "siteDescription", value: "Hệ Thống của QuangIT" },
    { key: "site_description", value: "hệ thống của qUaNgIt" },
    { key: "other", value: "QuangIT" },
    { key: "smtp_password", value: "private" }
  ].map(item => Object.freeze(item));
  t.mock.method(Config, "find", () => ({
    select() {
      return this;
    },
    sort() {
      return this;
    },
    async lean() {
      return stored;
    }
  }));
  await config.load();
  const theme = view.commonData(req).systemData.dynamicConfig;
  assert.equal(theme.site_name, "ISMD5");
  assert.equal(theme.site_title, "Quang");
  assert.equal(theme.site_description, "Hệ Thống của ISMD5");
  const published = Object.fromEntries((await config.getPublic()).map(({ key, value }) => [key, value]));
  assert.equal(published.app_name, theme.site_name);
  assert.equal(published.siteDescription, theme.site_description);
  assert.equal(published.site_description, "hệ thống của ISMD5");
  assert.equal(published.other, "QuangIT");
  assert.equal(Object.hasOwn(published, "smtp_password"), false);

  app.use(require("../../routers/pwa"));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const response = await fetch(`http://127.0.0.1:${server.address().port}/manifest.webmanifest`);
  assert.equal(response.status, 200);
  const manifest = await response.json();
  assert.equal(manifest.name, theme.site_name);
  assert.equal(manifest.short_name, theme.site_name);
  assert.equal(manifest.description, theme.site_description);
  assert.equal(stored[2].value, "Hệ Thống của QuangIT");
});

test("only the former default description changes, preserving custom text, addresses and other fields", () => {
  const { displaySetting } = require("../../services/brand");
  for (const key of ["siteDescription", "site_description"]) {
    assert.equal(displaySetting(key, "QUANGit"), "ISMD5");
    for (const value of [
      "Quang",
      "Hệ Thống của QuangIT Labs",
      "https://quangit.pro",
      "Hệ Thống của QuangIT.pro",
      "Mô tả riêng",
      "",
      null
    ]) {
      assert.equal(displaySetting(key, value), value);
    }
  }
  assert.equal(displaySetting("site_title", "Hệ Thống của QuangIT"), "Hệ Thống của QuangIT");
});
