const test = require("node:test");
const assert = require("node:assert/strict");
const i18n = require("../../services/i18n");
const languages = require("../../services/languages");
const config = require("../../services/config");
const view = require("../../services/view");

test("managed language CRUD, fallbacks, current auth footer and default protection", async () => {
  const before = globalThis.configs;
  const store = require("../../services/localeStore");
  const originalRead = store.read;
  const originalUpdate = store.update;
  let state = { version: 1, languages: {}, keys: [] };
  store.read = () => state;
  store.update = callback => callback(state);
  globalThis.configs = { site_language: "vi" };

  try {
    await languages.save({ code: "en", name: "English", messages: { login: "Log in" } });
    assert.equal(i18n.translate("en", "password"), i18n.baseDictionary("en").password);
    await languages.save(
      { code: "fr", name: "Français", messages: { login: "Connexion" }, autoTranslate: false },
      true
    );
    assert.equal(i18n.normalize("fr-FR"), "fr");
    assert.equal(i18n.translate("fr", "login"), "Connexion");
    assert.equal(i18n.translate("fr", "email"), i18n.translate("vi", "email"));
    await assert.rejects(languages.save({ code: "fr", name: "Duplicate", messages: {} }, true), { statusCode: 409 });
    await languages.save({ code: "fr", name: "Français", messages: { login: "Se connecter" } });
    const data = view.commonData({ lang: "fr", t: i18n.translator("fr"), cookies: {}, csrfToken: () => "test" });
    const html = await view.renderPageFull("login", data);
    assert.match(html, /Se connecter/);
    assert.match(html, /Français/);
    assert.match(html, /change-language\?lang=fr/);
    assert.doesNotMatch(html, /current-lang-name/);
    globalThis.configs = { ...globalThis.configs, site_language: "fr" };
    await assert.rejects(languages.remove("fr"), { statusCode: 409 });
    globalThis.configs = { ...globalThis.configs, site_language: "vi" };
    await languages.remove("fr");
    assert.equal(i18n.normalize("fr", null), null);
    assert.equal(i18n.detect({ cookies: { lang: "fr" }, get: () => "en" }), "vi");
    assert.throws(
      () => languages.validate({ code: "xx", name: "X", messages: JSON.parse('{"__proto__":{"login":"x"}}') }),
      { statusCode: 400 }
    );
    assert.throws(() => languages.validate({ code: "xx", name: "X", messages: { login: [] } }), { statusCode: 400 });
  } finally {
    store.read = originalRead;
    store.update = originalUpdate;
    globalThis.configs = before;
  }
});
