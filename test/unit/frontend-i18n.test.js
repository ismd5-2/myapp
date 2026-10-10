const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const i18n = require("../../services/i18n");
const root = path.resolve(__dirname, "../..");
const source = fs.readFileSync(path.join(root, "public/js/i18n.js"), "utf8");
const files = fs
  .readdirSync(path.join(root, "public/js"))
  .filter(file => file.endsWith(".js") && !file.endsWith(".bundle.js"))
  .map(file => "public/js/" + file)
  .concat(
    fs
      .readdirSync(path.join(root, "public/js/admin"))
      .filter(file => file.endsWith(".js"))
      .map(file => "public/js/admin/" + file)
  );

function setup(bundle, fetch) {
  const window = {};
  const document = {
    title: "QuangIT",
    documentElement: { lang: bundle.lang },
    querySelector: () => ({ textContent: JSON.stringify(bundle) })
  };
  vm.runInNewContext(source, { window, document, fetch });
  return window.App;
}
test("all application JS translation references exist and preserve variables in both base languages", () => {
  let count = 0;
  for (const file of files) {
    const code = fs.readFileSync(path.join(root, file), "utf8");
    for (const [, key] of code.matchAll(/App\.t\("([^"]+)"/g)) {
      assert.ok(i18n.has("vi", key), file + ": " + key);
      assert.ok(i18n.has("en", key), file + ": " + key);
      const variables = lang =>
        [...new Set([...i18n.translate(lang, key).matchAll(/{{([^}]+)}}/g)].map(m => m[1]))].sort();
      assert.deepEqual(variables("vi"), variables("en"), file + ": " + key);
      count++;
    }
    const withoutComments = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const match of withoutComments.matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g)) {
      assert.doesNotMatch(
        match[0],
        /[\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f\u1e00-\u1eff]/,
        file + " still embeds language text"
      );
    }
  }
  assert.ok(count > 1500);
});
test("frontend uses managed text, interpolates data, supports a third language and escapes HTML", async () => {
  const app = setup(
    { lang: "fr", messages: { greeting: "Bonjour {{name}}", label: "<img onerror=attack()>" } },
    async () => ({ ok: true, json: async () => ({ data: { lang: "fr", messages: { greeting: "Modifié {{name}}" } } }) })
  );
  assert.equal(app.t("greeting", { name: "Quang" }), "Bonjour Quang");
  assert.equal(app.t("greeting"), "Bonjour {{name}}");
  assert.equal(app.t("missing"), "missing");
  assert.equal(app.escapeHtml(app.t("label")), "&lt;img onerror=attack()&gt;");
  await app.refreshTranslations();
  assert.equal(app.t("greeting", { name: "Quang" }), "Modifié Quang");
});
test("one translation refresh is shared; failure keeps the previous dictionary and allows retry", async () => {
  let calls = 0,
    release;
  const app = setup({ lang: "vi", messages: { label: "Original" } }, () => {
    calls++;
    return new Promise(resolve => {
      release = resolve;
    });
  });
  const first = app.refreshTranslations(),
    second = app.refreshTranslations();
  assert.equal(calls, 1);
  release({ ok: false, status: 503 });
  await assert.rejects(first, /HTTP 503/);
  await assert.rejects(second, /HTTP 503/);
  assert.equal(app.t("label"), "Original");
  const retry = app.refreshTranslations();
  assert.equal(calls, 2);
  release({ ok: true, json: async () => ({ data: { lang: "vi", messages: { label: "Updated" } } }) });
  await retry;
  assert.equal(app.t("label"), "Updated");
});
test("admin language save reaches frontend bundle and safely embeds script-like overrides", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "frontend-i18n-"));
  const previous = process.env.LOCALES_RUNTIME_DIR;
  process.env.LOCALES_RUNTIME_DIR = dir;
  try {
    const languages = require("../../services/languages");
    const key = "frontend.admin_updates.full_system_tests";
    assert.ok(i18n.has("vi", key));
    const malicious = "Changed </script><img onerror=attack()>";
    await languages.save({ code: "vi", name: "Vietnamese", translations: [{ key, value: malicious }] });
    const app = setup({ lang: "vi", messages: i18n.bundle("vi") });
    assert.equal(app.t(key), malicious);
    await languages.save(
      { code: "fr", name: "Français", translations: [{ key, value: "Tests complets" }], autoTranslate: false },
      true
    );
    assert.equal(setup({ lang: "fr", messages: i18n.bundle("fr") }).t(key), "Tests complets");
    const view = require("../../services/view");
    const ejs = require("ejs");
    const data = view.commonData({ lang: "vi", t: key => i18n.translate("vi", key), cookies: {}, get: () => "" });
    const html = ejs.render(fs.readFileSync(path.join(root, "views/themes/default/footer/config.ejs"), "utf8"), data);
    assert.doesNotMatch(html, /<\/script><img onerror=attack/);
    const json = html.match(/data-core-i18n>([\s\S]*?)<\/script>/)[1];
    assert.equal(JSON.parse(json).messages[key], malicious);
  } finally {
    if (previous === undefined) delete process.env.LOCALES_RUNTIME_DIR;
    else process.env.LOCALES_RUNTIME_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
