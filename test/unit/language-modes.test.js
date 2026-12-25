"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const cache = require("../../services/cache");
const config = require("../../services/config");
const queue = require("../../services/jobQueue");
const store = require("../../services/localeStore");
const languages = require("../../services/languages");
const catalog = require("../../services/languageCatalog");
const translation = require("../../services/languageTranslation");
const i18n = require("../../services/i18n");
const { Translator } = require("@translated/lara");

function fixture(t) {
  let state = { version: 1, languages: {}, keys: [] };
  t.mock.method(store, "read", () => state);
  t.mock.method(store, "update", fn => {
    const next = structuredClone(state);
    const result = fn(next);
    state = next;
    return result;
  });
  const jobs = [];
  t.mock.method(queue, "enqueue", async (name, payload, options) => {
    jobs.push({ name, payload, options });
    return { _id: jobs.length };
  });
  const old = globalThis.configs;
  globalThis.configs = {};
  for (const key of ["languages.translations", "languages.quotas"]) cache.clear(key);
  t.after(() => {
    globalThis.configs = old;
  });
  const create = (code, translationMode) => languages.save({ code, name: code, messages: {}, translationMode }, true);
  const change = (code, mode) => {
    const ctx = catalog.context(store.read(), code);
    return translation.changeMode(code, { mode, generation: ctx.generation, revision: ctx.revision });
  };
  const add = (key, autoTranslate = true) =>
    languages.addKey({
      key,
      autoTranslate,
      translations: i18n
        .languages()
        .map(({ code }) => ({ code, value: code === "vi" ? "Xin chào" : code === "en" ? "Hello" : "" }))
    });
  return { jobs, create, change, add };
}
test("mode per locale, key fan-out and machine publication share the catalog and history", async t => {
  const { jobs, create, add } = fixture(t);
  await create("fr", "auto");
  await create("de", "auto");
  await create("ja", "manual");
  await create("it");
  assert.deepEqual(
    jobs.map(x => x.payload.mode),
    ["auto", "auto", "review"]
  );
  assert.equal(await translation.retry("ja"), null);
  assert.equal(await translation.enqueue("ja", ["login"]), null);
  await assert.rejects(create("zh", "invalid"), { statusCode: 400 });
  jobs.length = 0;
  await add("site.new_key");
  assert.deepEqual(
    jobs.map(x => x.payload.code),
    ["fr", "de", "it"]
  );
  const provider = t.mock.method(translation, "translate", async (text, source, code) => code + " translated");
  for (const { payload } of jobs.slice()) await translation.run(payload);
  assert.equal(i18n.translate("fr", "site.new_key"), "fr translated");
  assert.equal(i18n.bundle("de", ["site.new_key"])["site.new_key"], "de translated");
  assert.equal(i18n.translate("it", "site.new_key"), "Xin chào");
  assert.equal(i18n.translate("ja", "site.new_key"), "Xin chào");
  assert.equal(catalog.page("it", { filter: "review" }).rows[0].suggestion, "it translated");
  assert.equal(catalog.page("fr", { filter: "review" }).total, 0);
  const item = catalog.history("fr")[0];
  assert.equal(item.origin, "machine");
  assert.equal(item.actor, "system");
  assert.equal(item.reviewed, false);
  await translation.run(jobs[0].payload);
  assert.equal(provider.mock.callCount(), 3);
  jobs.length = 0;
  await add("site.newer_key", false);
  assert.deepEqual(
    jobs.map(x => x.payload.code),
    ["fr", "de"]
  );
});
test("startup finds new built-in keys, skips paused locales and respects drafts and manual overrides", async t => {
  const { jobs, create } = fixture(t);
  await create("fr", "auto");
  await create("es", "auto");
  await create("de", "manual");
  await create("it", "review");
  translation.pause("es", true);
  jobs.length = 0;
  await translation.reconcile();
  assert.deepEqual(
    jobs.map(x => x.payload.code),
    ["fr"]
  );
  const payload = { ...jobs[0].payload, keys: ["login", "password", "email"] };
  catalog.saveDraft("fr", "admin", {
    generation: payload.generation,
    revision: 0,
    draftId: "",
    changes: [{ key: "email", base: "", value: "Mon adresse" }]
  });
  const mock = t.mock.method(translation, "translate", async () => {
    store.update(state => {
      state.languages.fr.messages.password = "Saisi";
    });
    return "Automatique";
  });
  await translation.run(payload);
  assert.equal(i18n.translate("fr", "login"), "Automatique");
  assert.equal(i18n.translate("fr", "password"), "Saisi");
  assert.equal(store.read().languages.fr.messages.email, undefined);
  assert.equal(mock.mock.callCount(), 2);
  assert.equal(store.read().languages.fr.translation.revision, 1);
  const draft = catalog.saveDraft("fr", "other", {
    generation: payload.generation,
    revision: 1,
    draftId: "",
    changes: [{ key: "login", base: "Automatique", value: "" }]
  });
  catalog.publish("fr", "other", draft);
  assert.equal(translation.entries("fr", payload.keys).length, 0);
  assert.equal(i18n.translate("fr", "login"), i18n.translate("vi", "login"));
});
test("an in-flight response and a delayed job cannot cross a mode change", async t => {
  const { jobs, create, change } = fixture(t);
  await create("fr", "auto");
  const payload = { ...jobs[0].payload, keys: ["login"] };
  t.mock.method(translation, "translate", async () => {
    await change("fr", "manual");
    return "Late";
  });
  assert.deepEqual(await translation.run(payload), { obsolete: true });
  assert.equal(store.read().languages.fr.messages.login, undefined);
  assert.equal(store.read().languages.fr.suggestions, undefined);
  await change("fr", "auto");
  assert.deepEqual(await translation.run(payload), { obsolete: true });
  await assert.rejects(translation.changeMode("fr", { generation: payload.generation, revision: 0, mode: "manual" }), {
    statusCode: 409
  });
  assert.equal(catalog.summary().languages.find(x => x.code === "fr").translation.mode, "auto");
});
test("quota fallback skips exhausted accounts, respects Retry-After and reuses verified cached output", async t => {
  fixture(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 1) });
  globalThis.configs = {
    translation_google_api_key: "google-test",
    translation_lara_api_key: "lara-test",
    translation_lara_secret: "secret-test"
  };
  const lara = t.mock.method(Translator.prototype, "translate", async (text, from, to, options) => {
    assert.equal(options.noTrace, true);
    assert.equal(from, "vi");
    assert.equal(to, "fr");
    return { translation: "Bonjour " + text };
  });
  const fetch = t.mock.method(global, "fetch", async () => ({
    ok: false,
    status: 429,
    headers: { get: () => "60" },
    json: async () => ({})
  }));
  const call = () => translation.translate("Chào {{name}}", "vi", "fr");
  assert.deepEqual(await Promise.all([call(), call()]), ["Bonjour Chào {{name}}", "Bonjour Chào {{name}}"]);
  await call();
  assert.equal(lara.mock.callCount(), 1);
  await translation.translate("Mới", "vi", "fr");
  assert.equal(fetch.mock.callCount(), 1);
  t.mock.timers.tick(61000);
  await translation.translate("Khác", "vi", "fr");
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(lara.mock.callCount(), 3);
  await translation.translate("Mới", "vi", "fr", undefined, [{ source: "Mới", value: "Nouveau" }]);
  assert.equal(lara.mock.callCount(), 4);
});
test("Google 403 and Lara account limits fall through to MyMemory, then wait for the first available service", async t => {
  fixture(t);
  globalThis.configs = {
    translation_google_api_key: "google-test",
    translation_lara_api_key: "lara-test",
    translation_lara_secret: "secret-test"
  };
  const lara = t.mock.method(Translator.prototype, "translate", async () => {
    throw Object.assign(new Error("test"), { statusCode: 402 });
  });
  const fetch = t.mock.method(global, "fetch", async url =>
    String(url).includes("googleapis")
      ? { ok: false, status: 403, json: async () => ({ error: { message: "User Rate Limit Exceeded" } }) }
      : {
          ok: true,
          status: 200,
          json: async () => ({ responseStatus: 200, responseData: { translatedText: "Bonjour" } })
        }
  );
  assert.equal(await translation.translate("Chào", "vi", "fr"), "Bonjour");
  fetch.mock.mockImplementation(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      responseStatus: 200,
      responseData: { translatedText: "MYMEMORY WARNING: USED ALL AVAILABLE FREE" }
    })
  }));
  await assert.rejects(translation.translate("Mới", "vi", "fr"), e => e.quota && e.delayMs <= 60000 && e.delayMs > 0);
  assert.equal(lara.mock.callCount(), 1);
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(await translation.translate("Chào", "vi", "fr"), "Bonjour");
  await assert.rejects(translation.translate("Khác", "vi", "fr"), { quota: true });
  assert.equal(fetch.mock.callCount(), 3);
});
test("a pinned provider never falls back or caches corrupted variables or markup", async t => {
  fixture(t);
  globalThis.configs = {
    translation_provider: "lara",
    translation_lara_api_key: "lara-test",
    translation_lara_secret: "secret-test"
  };
  const fetch = t.mock.method(global, "fetch", async () => {
    throw Error("unexpected call");
  });
  const lara = t.mock.method(Translator.prototype, "translate", async () => ({
    translation: "<script>Hello</script>"
  }));
  const call = () => translation.translate("Chào {{user}}", "vi", "en");
  await assert.rejects(call(), /variables/);
  lara.mock.mockImplementation(async () => ({ translation: "QITVAR0END QITVAR0END" }));
  await assert.rejects(call(), /variables/);
  lara.mock.mockImplementation(async () => ({ translation: "Hi QITVAR0END" }));
  assert.equal(await call(), "Hi {{user}}");
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(lara.mock.callCount(), 3);
});
test("Lara credentials are paired, handled as secrets and absent from API settings", async t => {
  fixture(t);
  const save = t.mock.method(config, "setMany", async rows => {
    globalThis.configs = Object.fromEntries(rows.map(x => [x.key, x.value]));
  });
  await assert.rejects(translation.configure({ provider: "lara", email: "", laraId: "id" }), { statusCode: 400 });
  const result = await translation.configure({
    provider: "auto",
    email: "",
    laraId: "test-id",
    laraSecret: "test-secret"
  });
  assert.equal(result.hasLaraKey, true);
  assert.doesNotMatch(JSON.stringify(result), /test-id|test-secret/);
  const creds = require("../../services/credentialProviders");
  for (const key of ["translation_lara_api_key", "translation_lara_secret"]) assert.ok(creds.keys.has(key));
  assert.equal(save.mock.callCount(), 1);
});
test("corrupt output cannot block later keys or become visible to visitors", async t => {
  const { create, jobs } = fixture(t);
  await create("fr", "auto");
  const payload = { ...jobs[0].payload, keys: ["auth.password_min", "login"] };
  t.mock.method(translation, "translate", async () => "Connexion");
  const result = await translation.run(payload);
  assert.equal(result.translated, 1);
  assert.equal(i18n.translate("fr", "login"), "Connexion");
  assert.equal(store.read().languages.fr.messages.auth, undefined);
  assert.equal(store.read().languages.fr.translation.error, "variables");
  assert.equal(jobs.length, 1);
});
