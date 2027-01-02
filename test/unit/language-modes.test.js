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
test("pause works before the first job and turning translation off keeps the language visible", async t => {
  const { jobs, change, create } = fixture(t);
  assert.throws(() => translation.pause("en", true, "outdated"), { statusCode: 409 });
  translation.pause("en", true, "builtin");
  assert.equal(translation.status("en").manualPause, true);
  assert.equal(i18n.translate("en", "login"), i18n.baseDictionary("en").login);
  await translation.retry("en", "builtin");
  assert.equal(translation.status("en").manualPause, false);
  await create("fr", "review");
  translation.pause("fr", true);
  assert.equal(await translation.enqueue("fr", ["login"]), null);
  await assert.rejects(translation.retry("fr", "old"), { statusCode: 409 });
  assert.equal(translation.status("fr").manualPause, true);
  await change("fr", "manual");
  assert.throws(() => translation.pause("fr", true), { statusCode: 409 });
  assert.deepEqual(await translation.run(jobs[0].payload), { obsolete: true });
  assert.equal(i18n.normalize("fr"), "fr");
  assert.equal(await translation.retry("fr"), null);
  assert.equal(jobs.length, 1);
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

function laraFixture(t, provider = "lara") {
  const jobs = fixture(t);
  const credentials = require("../../services/credentialProviders");
  globalThis.configs = {
    translation_provider: provider,
    translation_lara_api_key: "original-id",
    translation_lara_secret: "original-secret"
  };
  const save = t.mock.method(config, "setMany", async rows => {
    for (const { key, value } of rows)
      globalThis.configs[key] = credentials.keys.has(key) ? credentials.encode(value) : value;
  });
  const update = input => translation.configure({ provider, email: "", ...input });
  const second = { id: "second-id", secret: "second-secret" };
  const third = { id: "third-id", secret: "third-secret" };
  return { ...jobs, save, update, second, third };
}

test("Lara import merges encrypted pairs in order, replaces secrets and removes only selected keys", async t => {
  const { update, second, third } = laraFixture(t);
  const original = translation.settings();
  const result = await update({ laraKeys: [second, third] });
  assert.equal(result.laraKeyRefs.length, 3);
  assert.equal(result.laraKeyRefs[0], original.laraKeyRefs[0]);
  assert.doesNotMatch(
    JSON.stringify([globalThis.configs, result, catalog.summary()]),
    /(?:original|second|third)-(?:id|secret)/
  );
  assert.ok(config.maskConfig({ key: "translation_lara_api_keys", value: "hidden" }).masked);
  assert.deepEqual(await update({ laraKeys: [] }), result);
  assert.deepEqual(await update({ laraKeys: [{ ...second, secret: "new-secret" }] }), result);
  const next = await update({ removeLaraKeys: [result.laraKeyRefs[0]] });
  assert.deepEqual(next.laraKeyRefs, result.laraKeyRefs.slice(1));
  assert.equal(config.get("translation_lara_api_key"), second.id);
  assert.equal(config.get("translation_lara_secret"), "new-secret");
  assert.deepEqual(JSON.parse(config.get("translation_lara_api_keys")), [third]);
  await assert.rejects(update({ removeLaraKeys: original.laraKeyRefs }), { statusCode: 409 });
  assert.equal((await update({ clearLaraKey: true })).hasLaraKey, false);
  assert.equal(config.get("translation_lara_api_keys"), "");
});

test("Lara rejects malformed, duplicate and oversized imports before writing any credentials", async t => {
  const { update, second, save } = laraFixture(t);
  for (const laraKeys of [
    [second, null],
    [second, { id: "other" }],
    [second, { ...second, id: " second-id " }],
    [{ id: 1, secret: "x" }],
    [{ ...second, secret: " " }],
    [{ ...second, secret: "a\nb" }],
    [{ ...second, secret: "x".repeat(501) }],
    "not a list",
    null
  ]) {
    await assert.rejects(update({ laraKeys, googleKey: "different" }), { statusCode: 400 });
  }
  assert.equal(config.get("translation_lara_api_key"), "original-id");
  assert.equal(save.mock.callCount(), 0);
});

test("Lara files round-trip over 50 pairs without leaking credentials, including removal and calibration", async t => {
  const { update, save } = laraFixture(t);
  const keys = require("../../services/laraKeys");
  const pairs = Array.from({ length: 128 }, (_, i) => ({ id: "fixture-" + i, secret: "value-" + i }));
  const password = "backup passphrase for fixtures";
  const summary = await update({ laraKeys: pairs });
  assert.equal(summary.laraKeyRefs.length, 129);
  assert.equal(summary.laraKeyLimit, undefined);
  const expected = keys.read();
  const { file, count } = await keys.exportFile(password);
  assert.equal(count, expected.length);
  assert.doesNotMatch(JSON.stringify([file, summary]), /fixture-|original-secret|passphrase|value-/);
  const { adjust } = require("../../services/laraUsage");
  const writes = t.mock.method(require("../../models/LaraUsage"), "updateOne", async () => ({}));
  await adjust(
    summary.laraKeyRefs.map(ref => ({ ref, limit: 100, resetDay: 1 })),
    summary.laraKeyRefs
  );
  assert.equal(writes.mock.callCount(), 129);
  await update({ removeLaraKeys: summary.laraKeyRefs.slice(1) });
  assert.deepEqual(keys.read(), expected.slice(0, 1));
  const before = save.mock.callCount();
  for (const laraBackup of [
    { file, password: "a different password" },
    { file: { ...file, content: file.content.slice(1) }, password },
    { file: { ...file, format: "unknown" }, password }
  ])
    await assert.rejects(update({ laraBackup }), { statusCode: 400 });
  await assert.rejects(update({ laraKeys: [pairs[0]], laraBackup: { file, password } }), { statusCode: 400 });
  assert.equal(save.mock.callCount(), before);
  await update({ laraBackup: { file, password } });
  assert.deepEqual(keys.read(), expected);
  await assert.rejects(keys.exportFile("short"), { statusCode: 400 });
});

test("disabled locales retain drafts and offline files, suppress old jobs and stay available in Admin", async t => {
  const { jobs, create } = fixture(t);
  await create("fr", "auto");
  const ctx = catalog.context(store.read(), "fr");
  const saved = catalog.saveDraft("fr", "user", {
    draftId: "",
    generation: ctx.generation,
    revision: ctx.revision,
    changes: [{ key: "login", value: "Connexion", base: "" }]
  });
  const file = catalog.exportRows("fr", "json");
  const toggle = enabled => languages.setEnabled("fr", { enabled, generation: ctx.generation });
  assert.throws(() => toggle(0), { statusCode: 400 });
  assert.throws(() => languages.setEnabled("fr", { enabled: false, generation: "old" }), { statusCode: 409 });
  assert.throws(() => languages.setEnabled("vi", { enabled: false, generation: "builtin" }), { statusCode: 409 });
  toggle(false);
  assert.equal(i18n.normalize("fr", null), null);
  assert.equal(i18n.detect({ cookies: { lang: "fr" } }), "vi");
  assert.equal(catalog.summary().languages.find(item => item.code === "fr").enabled, false);
  assert.equal(languages.schema().languages.find(item => item.code === "fr").enabled, false);
  assert.equal(catalog.draft("fr", "user").id, saved.id);
  assert.deepEqual(catalog.importRows("fr", { format: "json", content: file, revision: ctx.revision }), []);
  await assert.rejects(create("fr", "review"), { statusCode: 409 });
  assert.equal(await translation.enqueue("fr", ["login"]), null);
  await translation.reconcile();
  assert.equal(jobs.length, 1);
  assert.deepEqual(await translation.run(jobs[0].payload), { obsolete: true });
  catalog.publish("fr", "user", saved);
  assert.equal(catalog.history("fr")[0].after, "Connexion");
  assert.equal(i18n.translate("fr", "login"), i18n.translate("vi", "login"));
  toggle(true);
  assert.equal(i18n.translate("fr", "login"), "Connexion");
  assert.deepEqual(await translation.run(jobs[0].payload), { obsolete: true });
  assert.equal(translation.status("fr").mode, "auto");
});

test("the configured language remains available when a built-in is switched off", async t => {
  fixture(t);
  globalThis.configs.site_language = "en";
  languages.setEnabled("vi", { enabled: false, generation: "builtin" });
  assert.deepEqual(
    i18n.languages().map(item => item.code),
    ["en"]
  );
  assert.equal(i18n.normalize("vi"), "en");
  assert.equal(i18n.translate("vi", "login"), i18n.translate("en", "login"));
  await assert.rejects(languages.remove("en"), { statusCode: 409 });
  await languages.remove("vi");
  assert.equal(i18n.managedLanguages().length, 1);
});

test("disabled parents do not override enabled fallback translations in regional catalogs", async t => {
  const { create } = fixture(t);
  await create("fr", "manual");
  await create("fr-CA", "manual");
  await languages.addKey({
    key: "transfer.greeting",
    translations: [
      { code: "vi", value: "Xin chào" },
      { code: "en", value: "Hello" },
      { code: "fr", value: "Bonjour" },
      { code: "fr-CA", value: "" }
    ],
    autoTranslate: false
  });
  assert.equal(i18n.translate("fr-CA", "transfer.greeting"), "Bonjour");
  languages.setEnabled("fr", { enabled: false, generation: store.read().languages.fr.translationGeneration });
  assert.equal(i18n.translate("fr-CA", "transfer.greeting"), "Xin chào");
  globalThis.configs.site_language = "en";
  languages.setEnabled("vi", { enabled: false, generation: "builtin" });
  assert.equal(i18n.translate("fr-CA", "transfer.greeting"), "Hello");
  assert.equal(i18n.translate("fr-CA", "login"), i18n.translate("en", "login"));
});

test("pinned Lara retries the same masked text, skips exhausted IDs across batches and reuses them after expiry", async t => {
  const { update, second, third } = laraFixture(t);
  await update({ laraKeys: [second, third] });
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 1) });
  const attempts = [];
  const fetch = t.mock.method(global, "fetch", async () => {
    throw new Error("unexpected provider");
  });
  t.mock.method(Translator.prototype, "translate", async function (text, from, to, options) {
    const { id, secret } = this.client.accessKey;
    attempts.push([id, secret, text]);
    assert.equal(options.noTrace, true);
    if (id === "original-id") throw Object.assign(new Error(), { statusCode: 402 });
    if (id === second.id && attempts.length === 2) throw Object.assign(new Error(), { statusCode: 429 });
    return { translation: "OK " + text };
  });
  const call = text => translation.translate(text, "vi", "fr");
  assert.equal(await call("Chào {{user}}"), "OK Chào {{user}}");
  assert.equal(await call("Tiếp"), "OK Tiếp");
  t.mock.timers.tick(60001);
  assert.equal(await call("Khác"), "OK Khác");
  assert.deepEqual(attempts, [
    ["original-id", "original-secret", "Chào QITVAR0END"],
    [second.id, second.secret, "Chào QITVAR0END"],
    [third.id, third.secret, "Chào QITVAR0END"],
    [third.id, third.secret, "Tiếp"],
    [second.id, second.secret, "Khác"]
  ]);
  assert.equal(fetch.mock.callCount(), 0);
});

test("Lara job preserves progress, waits for the earliest key and resumes only untranslated items", async t => {
  const { update, second, create, jobs } = laraFixture(t);
  await update({ laraKeys: [second] });
  await create("fr", "auto");
  const payload = { ...jobs[0].payload, keys: ["login", "password"] };
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 1) });
  const calls = [];
  t.mock.method(Translator.prototype, "translate", async function (text) {
    calls.push([this.client.accessKey.id, text]);
    if (calls.length === 1) return { translation: "Connexion" };
    if (calls.length === 2) throw Object.assign(new Error(), { type: "QuotaExceeded" });
    if (calls.length === 3) throw Object.assign(new Error(), { statusCode: 429 });
    return { translation: "Mot de passe" };
  });
  assert.equal((await translation.run(payload)).paused, true);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[1].options.delayMs, 60000);
  assert.equal(i18n.translate("fr", "login"), "Connexion");
  assert.equal(store.read().languages.fr.translation.error, "quota");
  await assert.rejects(translation.translate("Autre", "vi", "fr"), { quota: true, delayMs: 60000 });
  assert.equal(calls.length, 3);
  t.mock.timers.tick(60001);
  assert.equal((await translation.run(jobs[1].payload)).translated, 1);
  assert.deepEqual(calls[3], calls[2]);
  assert.equal(i18n.translate("fr", "password"), "Mot de passe");
  assert.equal(store.read().languages.fr.translation.status, "completed");
});

test("auto tries every available Lara ID before MyMemory, while authentication errors and cancellation never rotate", async t => {
  const { update, second } = laraFixture(t, "auto");
  await update({ laraKeys: [second] });
  const seen = [];
  const mock = t.mock.method(Translator.prototype, "translate", async function () {
    seen.push(this.client.accessKey.id);
    throw Object.assign(new Error(), { statusCode: 402 });
  });
  t.mock.method(global, "fetch", async url => {
    seen.push(url.hostname);
    return {
      ok: true,
      status: 200,
      json: async () => ({ responseStatus: 200, responseData: { translatedText: "Bonjour" } })
    };
  });
  assert.equal(await translation.translate("Chào", "vi", "fr"), "Bonjour");
  assert.deepEqual(seen, ["original-id", second.id, "api.mymemory.translated.net"]);
  cache.clear("languages.quotas");
  await update({ provider: "lara" });
  mock.mock.mockImplementation(async () => {
    throw Object.assign(new Error("sensitive"), { statusCode: 401 });
  });
  await assert.rejects(translation.translate("Autre", "vi", "fr"), { message: "translation_provider_unavailable" });
  assert.equal(mock.mock.callCount(), 3);
  const controller = new AbortController();
  mock.mock.mockImplementation(async () => {
    controller.abort();
    throw Object.assign(new Error(), { statusCode: 429 });
  });
  await assert.rejects(translation.translate("Annuler", "vi", "fr", controller.signal), { name: "AbortError" });
  assert.equal(mock.mock.callCount(), 4);
});

test("Lara estimates use UTC cycles, clamp short months and keep separate balances", () => {
  const { snapshot } = require("../../services/laraUsage");
  const now = Date.UTC(2028, 1, 29);
  const doc = {
    _id: "opaque",
    resetDay: 31,
    days: { "2028-01-30": 999, "2028-01-31": 60, "2028-02-28": 40 }
  };
  const prior = snapshot(doc, now - 1);
  assert.equal(prior.remaining, 9900);
  assert.equal(prior.resetAt, now);
  const next = snapshot(doc, now);
  assert.equal(next.remaining, 10000);
  assert.equal(next.resetAt, Date.UTC(2028, 2, 31));
  assert.equal(snapshot({ limit: 1, days: doc.days }, now).remaining, 0);
  assert.equal(snapshot({}, Date.UTC(2027, 11, 31)).resetAt, Date.UTC(2028, 0, 1));
});

test("Lara separates active leases, legacy cooldown, throttling, exhaustion and unconfirmed refill", () => {
  const { snapshot } = require("../../services/laraUsage");
  const now = Date.UTC(2027, 0, 2);
  const doc = { _id: "opaque", active: [{ token: "private", until: now + 1000 }, { until: now - 1 }] };
  const active = snapshot(doc, now);
  assert.equal(active.activeUntil, now + 1000);
  assert.doesNotMatch(JSON.stringify(active), /private/);
  assert.equal(snapshot(doc, now, now + 10).reason, "waiting");
  doc.rateUntil = now + 60000;
  assert.equal(snapshot(doc, now).reason, "rate");
  assert.equal(snapshot(doc, now).remaining, 10000);
  doc.quotaUntil = now + 86400000;
  const exhausted = snapshot(doc, now);
  assert.equal(exhausted.reason, "quota");
  assert.equal(exhausted.retryAt, doc.quotaUntil);
  assert.equal(exhausted.remaining, 0);
  const after = snapshot(doc, doc.quotaUntil);
  assert.equal(after.activeUntil, null);
  assert.equal(after.reason, null);
  assert.equal(after.retryAt, null);
  assert.equal(after.remaining, null);
  assert.equal(snapshot({ ...doc, lastUsedAt: doc.quotaUntil + 1 }, doc.quotaUntil + 2).remaining, 10000);
});

test("Lara rejects invalid calibration and unconfigured references", async () => {
  const { adjust } = require("../../services/laraUsage");
  const valid = { ref: "opaque", limit: 100, resetDay: 1 };
  for (const values of [
    { limit: 0 },
    { limit: 1.2 },
    { resetDay: 32 },
    { remaining: 101 },
    { remaining: -1 },
    { remaining: "1" }
  ]) {
    await assert.rejects(adjust([{ ...valid, ...values }], ["opaque"]), { statusCode: 400 });
  }
  await assert.rejects(adjust([valid], ["other"]), { statusCode: 409 });
});
