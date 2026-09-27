const test = require("node:test");
const assert = require("node:assert/strict");
const i18n = require("../../services/i18n");

test("normalizes regional locale and falls back safely", () => {
  assert.equal(i18n.normalize("vi-VN"), "vi");
  assert.equal(i18n.normalize("en_US"), "en");
  assert.equal(i18n.normalize("xx"), "vi");
});

test("all configured dictionaries have parity", () => assert.doesNotThrow(() => i18n.validateDictionaries()));

test("translation interpolates variables and missing variables remain visible", () => {
  const key = "auth.password_min";
  assert.ok(i18n.has("vi", key));
  assert.ok(!i18n.translate("en", key, { min: 8 }).includes("{{min}}"));
  assert.ok(i18n.translate("en", key).includes("{{min}}"));
});


test("site language is the default when no language cookie exists", () => {
  globalThis.configs = Object.freeze({ site_language: "en", app_name: "Configured App" });
  const req = { cookies: {}, get: () => "vi-VN,vi;q=0.9" };
  assert.equal(i18n.detect(req), "en");
  assert.equal(i18n.translate("en", "telegram.start").includes("Configured App"), true);
  delete globalThis.configs;
});
