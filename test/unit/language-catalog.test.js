"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const catalog = require("../../services/languageCatalog");
const i18n = require("../../services/i18n");
const tags = require("../../services/languageTags");
const store = require("../../services/localeStore");
const translation = require("../../services/languageTranslation");
const frontend = require("../../services/frontendI18n");
const queue = require("../../services/jobQueue");
const conflict = { statusCode: 409 };
function fixture(t) {
  let state = {
    version: 1,
    keys: [{ key: "custom.title", values: { vi: "Bản tin", en: "News" } }],
    languages: {
      fr: { code: "fr", name: "Français", messages: { login: "Connexion" }, translationGeneration: "gen" },
      "fr-CA": { code: "fr-CA", name: "Canada", messages: {} },
      ar: { code: "ar", name: "Arabic", messages: {} },
      en: { code: "en", name: "English", messages: { login: "Sign in" } }
    }
  };
  t.mock.method(store, "read", () => state);
  t.mock.method(store, "update", callback => {
    const next = structuredClone(state);
    const result = callback(next);
    state = next;
    return result;
  });
  t.mock.method(translation, "notify", () => {});
  t.mock.method(queue, "enqueue", async () => ({ _id: "job" }));
  const save = (code, key, value, actor = "A", extra = {}) => {
    const ctx = catalog.context(state, code);
    return catalog.saveDraft(code, actor, {
      generation: ctx.generation,
      revision: ctx.revision,
      draftId: "",
      changes: [{ key, value, base: ctx.value(key), original: ctx.source(key) }],
      ...extra
    });
  };
  return {
    save,
    publish: (code, key, value, actor = "A") => catalog.publish(code, actor, save(code, key, value, actor))
  };
}
test("script and region normalization, direction, parent overrides and server/client fallback match", t => {
  fixture(t);
  assert.equal(tags.canonical("zh_hant_tw"), "zh-Hant-TW");
  assert.equal(tags.canonical("pt-br"), "pt-BR");
  assert.equal(tags.canonical("en-x-private"), null);
  assert.equal(i18n.normalize("FR_ca"), "fr-CA");
  assert.equal(i18n.normalize("fr-BE"), "fr");
  assert.equal(i18n.direction("ar"), "rtl");
  const prior = globalThis.configs;
  globalThis.configs = { app_name: "Demo" };
  t.after(() => {
    globalThis.configs = prior;
  });
  assert.equal(i18n.detect({ get: () => "fr;q=0.1,en-US;q=0.8,ar;q=0" }), "en");
  assert.equal(i18n.detect({ cookies: { lang: "FR_ca" }, get: () => "en" }), "fr-CA");
  assert.equal(i18n.translate("fr-CA", "login"), "Connexion");
  assert.equal(i18n.translate("en", "login"), "Sign in");
  assert.equal(i18n.translate("en", "admin_roadmap.selected_count", { count: 1 }), "1 record selected");
  assert.equal(i18n.translate("en", "admin_roadmap.selected_count", { count: 2 }), "2 records selected");
  assert.equal(i18n.translate("fr", "custom.title"), "Bản tin");
  const raw = i18n.bundle("en");
  const base = require("../../services/languages").flatten(i18n.baseDictionary("en"));
  for (const key of Object.keys(base)) assert.equal(raw[key], key === "login" ? "Sign in" : base[key], key);
  assert.deepEqual(i18n.variables(raw["auth.password_min"]), ["min"]);
  assert.doesNotThrow(() => i18n.validateDictionaries());
});
test("compact catalog paginates and returns only the requested module", t => {
  fixture(t);
  const data = catalog.summary();
  assert.ok(data.total > 13000);
  assert.ok(!data.keys && !data.languages.some(item => item.values || item.messages));
  const first = catalog.page("fr"),
    second = catalog.page("fr", { page: 1 });
  assert.equal(first.rows.length, 25);
  assert.equal(second.rows.length, 25);
  assert.ok(first.rows.at(-1).key < second.rows[0].key);
  assert.equal(catalog.page("fr", { module: "custom", q: "news" }).rows[0].key, "custom.title");
  assert.equal(catalog.missing("fr", {}).length, 500);
  assert.throws(() => catalog.page("zz"), { statusCode: 404 });
});
test("country presets use unique canonical tags, matching regions and local flag assets", t => {
  fixture(t);
  assert.equal(catalog.summary().countries, undefined);
  const { countries } = catalog.summary(true);
  assert.ok(Object.keys(countries).length >= 190);
  assert.deepEqual(countries.VN, ["vietnam", "vi"]);
  assert.ok(countries.CA.includes("fr-CA"));
  assert.ok(countries.BR.includes("pt-BR"));
  const seen = new Set();
  for (const [region, [icon, ...codes]] of Object.entries(countries)) {
    assert.match(region, /^[A-Z]{2}$/);
    assert.ok(codes.length);
    if (icon) {
      assert.match(icon, /^[a-z0-9-]+$/);
      assert.ok(fs.existsSync(path.join(__dirname, "../../public/media/flags", icon + ".svg")), icon);
    }
    for (const code of codes) {
      assert.equal(tags.canonical(code), code);
      assert.equal(new Intl.Locale(code).maximize().region, region, code);
      assert.ok(!seen.has(code), code);
      seen.add(code);
    }
  }
});

test("review selected keys or all filtered pages privately, rechecking sources and suggestions on publish", t => {
  fixture(t);
  const keys = Array.from({ length: 28 }, (_, i) => "extra.title_" + i);
  store.update(state => {
    const suggestions = (state.languages.fr.suggestions = {});
    for (const key of keys) {
      state.keys.push({ key, values: { vi: "Title" } });
      suggestions[key] = { value: "Titre " + key, sourceHash: translation.fingerprint("Title") };
    }
    suggestions["custom.title"] = { value: "Autre", sourceHash: translation.fingerprint("Bản tin") };
    suggestions[keys[0]].sourceHash = "old";
  });
  const draft = review =>
    catalog.saveDraft("fr", "A", {
      generation: "gen",
      revision: 0,
      draftId: "",
      review
    });
  const filtered = { all: true, module: "extra", q: "titre", count: 27 };
  assert.equal(catalog.page("fr", { filter: "review", module: "extra" }).rows.length, 25);
  assert.throws(() => draft({ ...filtered, count: 28 }), conflict);
  assert.throws(() => draft({ keys: [keys[0]], count: 1 }), conflict);
  assert.throws(() => draft({ keys: [keys[1], keys[1]], count: 2 }), { statusCode: 400 });
  assert.throws(() => draft({ keys: ["__proto__"], count: 1 }), { statusCode: 400 });
  const chosen = draft({ keys: [keys[1], keys[26]], count: 2 });
  assert.equal(chosen.changes.length, 2);
  assert.equal(catalog.draft("fr", "B"), null);
  assert.throws(() => draft(filtered), conflict);
  store.update(state => (state.languages.fr.suggestions[keys[1]].value = "Nouveau titre"));
  assert.throws(() => catalog.publish("fr", "A", chosen), conflict);
  assert.equal(i18n.translate("fr", keys[26]), "Title");
  catalog.saveDraft("fr", "A", { draftId: chosen.id, discard: true });
  const all = draft(filtered);
  assert.equal(all.changes.length, 27);
  assert.equal(i18n.translate("fr", keys[1]), "Title");
  assert.equal(catalog.publish("fr", "A", all).count, 27);
  assert.equal(i18n.translate("fr", keys[1]), "Nouveau titre");
  assert.equal(i18n.translate("fr", keys[0]), "Title");
  assert.deepEqual(
    catalog.page("fr", { filter: "review" }).rows.map(row => row.key),
    ["custom.title"]
  );
  assert.ok(catalog.history("fr").every(entry => entry.actor === "A" && entry.reviewed));
});

test("deleting a custom key is guarded across locales, preserves other drafts and rejects late job results", async t => {
  const { save, publish } = fixture(t);
  const key = "custom.title";
  const version = () => catalog.page("vi", { filter: "custom" }).rows[0].keyVersion;
  const initial = version();
  assert.throws(() => catalog.removeKey("login", initial), { i18nKey: "languages.custom_only" });
  assert.throws(() => catalog.removeKey(key, undefined), conflict);
  publish("fr", key, "Nouvelles");
  assert.throws(() => catalog.removeKey(key, initial), conflict);
  const saved = save("en", key, "Newsletter");
  const other = save("fr", "login", "Entrer", "B");
  assert.throws(() => catalog.removeKey(key, version()), { i18nKey: "languages.key_in_draft" });
  catalog.saveDraft("en", "A", { draftId: saved.id, discard: true });
  store.update(state => {
    state.languages["fr-CA"].suggestions = {
      [key]: { value: "Nouvelles", sourceHash: translation.fingerprint("Bản tin") }
    };
    state.languages["fr-CA"].enabled = false;
    state.languages.fr.inherit = { [key]: true };
  });
  await translation.enqueue("ar", [key]);
  const payload = queue.enqueue.mock.calls[0].arguments[1];
  t.mock.method(translation, "translate", async () => {
    catalog.removeKey(key, version());
    return "Too late";
  });
  assert.equal((await translation.run(payload)).translated, 0);
  assert.equal(i18n.has("fr", key), false);
  assert.equal(catalog.history("fr").length, 0);
  assert.equal(catalog.page("fr-CA", { filter: "review" }).total, 0);
  assert.ok(!JSON.stringify(store.read()).includes(key));
  assert.equal(catalog.publish("fr", "B", other).count, 1);
  assert.equal(i18n.translate("fr", "login"), "Entrer");
});
test("private drafts preserve other edits and reject concurrent changes on the same key, replay and invalid variables", t => {
  const { save, publish } = fixture(t);
  const first = save("fr", "login", "Entrer");
  assert.equal(i18n.translate("fr", "login"), "Connexion");
  assert.equal(catalog.draft("fr", "B"), null);
  assert.throws(() => save("fr", "login", "New"), conflict);
  assert.throws(() => catalog.publish("fr", "B", first), conflict);
  publish("fr", "custom.title", "Nouvelles", "B");
  assert.equal(catalog.publish("fr", "A", first).revision, 2);
  assert.equal(i18n.translate("fr", "login"), "Entrer");
  assert.equal(i18n.translate("fr", "custom.title"), "Nouvelles");
  assert.throws(() => catalog.publish("fr", "A", first), conflict);
  assert.throws(() => save("fr", "auth.password_min", "invalid"), { i18nKey: "languages.variables" });
  const later = save("fr", "login", "Nouvelle version");
  publish("fr", "login", "Accéder", "B");
  assert.throws(() => catalog.publish("fr", "A", later), conflict);
  const record = catalog.history("fr")[0];
  assert.deepEqual([record.actor, record.before, record.current], ["B", "Entrer", "Accéder"]);
  catalog.saveDraft("fr", "A", { discard: true, draftId: later.id });
  publish("fr", record.key, record.before);
  assert.equal(i18n.translate("fr", "login"), "Entrer");
  assert.throws(() => save("fr", "login", "Stale", "A", { generation: "old" }), conflict);
});
test("csv and json exports round-trip punctuation and spreadsheet prefixes, reject invalid revisions and duplicate rows", t => {
  const { publish } = fixture(t);
  publish("fr", "login", '=1+1,"a"\nB');
  for (const format of ["json", "csv"]) {
    const content = catalog.exportRows("fr", format);
    if (format === "csv") assert.match(content, /"'=1\+1,/);
    const input = { format, content, revision: 1 };
    assert.deepEqual(catalog.importRows("fr", input), []);
    assert.throws(() => catalog.importRows("fr", { ...input, revision: 0 }), conflict);
    const rows = catalog.importRows("fr", { ...input, content: content.replace("=1+1", "=2+2") });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].value, '=2+2,"a"\nB');
  }
  const load = (translations, code = "fr") =>
    catalog.importRows("fr", {
      format: "json",
      revision: 1,
      content: JSON.stringify({ code, translations, revision: 1 })
    });
  const row = { key: "login", value: "Bon" };
  assert.throws(() => load([row, row]), { statusCode: 400 });
  assert.throws(() => load([{ key: "__proto__", value: "" }]), { statusCode: 400 });
  assert.throws(() => load([row], "en"), conflict);
  assert.throws(() => load([{ key: "auth.password_min", value: "Wrong" }]), { i18nKey: "languages.variables" });
});
test("new jobs wait for review, support manual pause, stale-source detection and translation memory", async t => {
  const { save, publish } = fixture(t);
  const key = "create_an_account";
  const source = i18n.translate("vi", key);
  translation.glossary("fr", [{ source, value: "Créer un compte" }]);
  const external = t.mock.method(translation, "translate", async () => "Provider");
  await translation.enqueue("fr", [key]);
  const payload = queue.enqueue.mock.calls[0].arguments[1];
  assert.equal(payload.review, true);
  translation.pause("fr", true);
  assert.deepEqual(await translation.run(payload), { paused: true });
  await translation.retry("fr");
  assert.equal((await translation.run(payload)).translated, 1);
  assert.equal(i18n.translate("fr", key), source);
  const suggestion = catalog.page("fr", { filter: "review" }).rows[0];
  assert.equal(suggestion.suggestion, "Créer un compte");
  publish("fr", key, suggestion.suggestion);
  assert.equal(catalog.history("fr")[0].origin, "machine");
  assert.equal(catalog.page("fr", { filter: "review" }).total, 0);
  translation.glossary("fr", []);
  publish("fr", key, "");
  assert.equal((await translation.run(payload)).translated, 1);
  assert.equal(external.mock.callCount(), 0);
  const saved = save("fr", key, suggestion.suggestion);
  publish("vi", key, "Đăng ký mới");
  assert.throws(() => catalog.publish("fr", "A", saved), conflict);
  assert.equal(catalog.page("fr", { filter: "stale" }).rows[0].key, key);
  assert.ok(catalog.missing("fr", { q: key }).includes(key));
  assert.equal(catalog.page("vi", { filter: "stale" }).total, 0);
});
test("module bundles require an Admin scope bound to the same user, and exclude unrelated modules", async t => {
  const { save } = fixture(t);
  const user = { role: "admin", _id: "test" };
  const src = name => "/api/admin/assets/js/" + name + ".js";
  const sign = () =>
    frontend
      .finalize(
        '<script src="' + src("admin-access") + '"></script>',
        { user, originalUrl: "/admin", lang: "vi" },
        { partial: true }
      )
      .match(/data-app-i18n-scope="([^"]+)"/)[1];
  const req = { user, query: { scope: sign() } };
  const main = await frontend.refresh(req);
  assert.ok(main.modular);
  assert.ok(!main.messages["language_catalog.publish"]);
  const schema = await frontend.refresh(req, src("language-editor"));
  assert.ok(schema.messages["language_catalog.publish"]);
  assert.ok(!schema.messages["admin_ai.title"]);
  assert.ok((await frontend.refresh(req, src("log-formatter"))).messages["log_format.cache_initialized"]);
  await assert.rejects(frontend.refresh({ ...req, user: { ...user, _id: "other" } }, src("language-editor")), {
    statusCode: 403
  });
  await assert.rejects(frontend.refresh(req, "/js/scripts.js"), { statusCode: 403 });
  const modules = [
    "admin-access",
    "admin-navigation",
    "ui-admin",
    "task-center-live",
    "task-center-header",
    "admin/overview",
    "log-formatter"
  ];
  let bytes = 0;
  for (const name of modules)
    bytes += Buffer.byteLength(JSON.stringify((await frontend.refresh(req, src(name))).messages));
  assert.ok(bytes < 180000, String(bytes));
  const draft = save("vi", "login", "New");
  assert.equal((await frontend.refresh(req)).cacheKey, main.cacheKey);
  catalog.publish("vi", "A", draft);
  assert.equal((await frontend.refresh(req)).cacheKey, undefined);
});

test("localized email and SEO keep regional overrides with parent fallback", t => {
  fixture(t);
  const email = require("../../services/emailTemplates");
  const options = { subject: "Hello", body: "Welcome", subjects: { fr: "Bonjour" }, bodies: { fr: "Bienvenue" } };
  const message = email.render("welcome", { language: "fr-CA" }, options);
  assert.equal(message.subject, "Bonjour");
  assert.equal(message.text, "Bienvenue");
  assert.throws(() => email.validate("welcome", { ...options, subjects: { "fr/CA": "bad" } }), { statusCode: 400 });
  const seo = require("../../services/seoValidation");
  const config = seo.defaults();
  config.global.locales.fr = { title: "Bonjour", description: "Bienvenue" };
  config.global.locales["fr-CA"] = { title: "Allô", description: "" };
  const meta = require("../../services/seoRendering").resolve(seo.normalize(config), "/", "fr-CA");
  assert.ok(meta.title.includes("Allô"));
  assert.equal(meta.description, "Bienvenue");
  assert.equal(meta.locale, "fr_CA");
});

test("reset preview resolves parent text, including an existing count override", t => {
  const { publish, save } = fixture(t);
  publish("fr-CA", "login", "Ouvrir");
  assert.equal(save("fr-CA", "login", "").changes[0].next, "Connexion");
  publish("en", "admin_roadmap.selected_count", "Picked {{count}}");
  assert.equal(i18n.translate("en", "admin_roadmap.selected_count", { count: 1 }), "Picked 1");
  assert.equal(
    i18n.bundle("en", ["admin_roadmap.selected_count"])["admin_roadmap.selected_count_other"],
    "Picked {{count}}"
  );
});
