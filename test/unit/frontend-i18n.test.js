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
      .readdirSync(path.join(root, "admin-assets/js"), { recursive: true })
      .filter(file => file.endsWith(".js"))
      .map(file => "admin-assets/js/" + file)
  );

function setup(bundle, fetch, storage) {
  const window = { localStorage: storage, __appI18nBootstrap: bundle };
  const document = {
    title: "QuangIT",
    documentElement: { lang: bundle?.lang || "vi" }
  };
  vm.runInNewContext(source, { window, document, fetch });
  assert.equal(Object.hasOwn(window, "__appI18nBootstrap"), false);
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
test("externally loaded translations stay in memory and clear older persisted scopes", async () => {
  const data = new Map([
    ["app:i18n:v1:vi", "old"],
    ["app:i18n:v2:en", "old"],
    ["other", "keep"]
  ]);
  const storage = {
    get length() {
      return data.size;
    },
    key: index => [...data.keys()][index],
    removeItem: key => data.delete(key),
    setItem: (key, value) => data.set(key, value)
  };
  let requests = 0;
  const load = async () => {
    requests++;
    return { ok: true, json: async () => ({ data: { lang: "vi", messages: { heading: "Updated" } } }) };
  };
  const initial = setup({ lang: "vi", messages: { heading: "Xin chào" } }, load, storage);
  assert.equal(initial.t("heading"), "Xin chào");
  const reuse = setup(null, load, storage);
  assert.equal(reuse.t("heading"), "heading");
  assert.equal(requests, 0);
  assert.equal(setup({ lang: "en", messages: { heading: "Hello" } }, load, storage).t("heading"), "Hello");
  await initial.refreshTranslations();
  assert.equal(initial.t("heading"), "Updated");
  assert.equal(requests, 1);
  assert.deepEqual([...data.keys()], ["other"]);
});

test("AJAX hydration awaits the scoped translation response before executing page scripts", () => {
  const scripts = fs.readFileSync(path.join(root, "public/js/scripts.js"), "utf8");
  const start = scripts.indexOf("  async function hydratePage(");
  const end = scripts.indexOf("  let styleRecoveryPromise", start);
  assert.ok(start >= 0 && end > start);
  const hydrate = scripts.slice(start, end);
  assert.match(hydrate, /await App\.i18n\?\.loadPage[\s\S]+await executePageScripts/);
});
test("admin language save reaches frontend bundle and safely serves script-like overrides", async () => {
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
    const raw = ejs.render(fs.readFileSync(path.join(root, "views/themes/default/footer/config.ejs"), "utf8"), data);
    const scoped = require("../../services/frontendI18n");
    const req = { lang: "vi", originalUrl: "/admin", user: { _id: "admin", role: "admin" } };
    const html = scoped.finalize(raw + '<script src="/api/admin/assets/js/admin-updates.js"></script>', req);
    assert.ok(!html.includes(key));
    assert.ok(!html.includes(malicious));
    const scope = html.match(/translations\.js\?scope=([^"]+)/)[1];
    const bundle = await scoped.refresh({ ...req, query: { scope } });
    assert.ok(bundle.cacheKey);
    await languages.save({ code: "en", name: "English", translations: [{ key, value: "Full tests" }] });
    const oldScope = await scoped.refresh({ ...req, query: { scope } });
    assert.equal(oldScope.cacheKey, undefined);
    const nextScope = scoped.finalize(html, req).match(/translations\.js\?scope=([^"]+)/)[1];
    const nextBundle = await scoped.refresh({ ...req, query: { scope: nextScope } });
    assert.ok(nextBundle.cacheKey);
    assert.notEqual(nextBundle.cacheKey, bundle.cacheKey);
    const javascript = scoped.bootstrap(bundle);
    assert.doesNotMatch(javascript, /<\/(?:script)>/i);
    const window = {};
    vm.runInNewContext(javascript, { window });
    assert.equal(window.__appI18nBootstrap.messages[key], malicious);
  } finally {
    if (previous === undefined) delete process.env.LOCALES_RUNTIME_DIR;
    else process.env.LOCALES_RUNTIME_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("translation injection preserves full-document doctype and fragment hydration", () => {
  const { finalize } = require("../../services/frontendI18n");
  const req = { lang: "vi", originalUrl: "/", user: null };
  const script = '<script src="/js/home.js"></script>';
  for (const html of [
    "<!doctype html><html><head><title>Home</title></head><body>" + script + "</body></html>",
    '\n<!DOCTYPE HTML><html><HEAD data-test="head"></HEAD><body>' + script + "</body></html>",
    "<!doctype html><html><body>" + script + "</body></html>"
  ]) {
    const rendered = finalize(html, req);
    assert.match(rendered, /^\s*<!doctype html>/i);
    assert.ok(rendered.indexOf("data-app-i18n-boot") > rendered.toLowerCase().indexOf("<!doctype html>"));
    assert.equal((rendered.match(/data-app-i18n-boot/g) || []).length, 1);
    assert.match(rendered, /src="\/api\/system\/translations\.js\?scope=[\w.-]+"/);
  }
  const marked =
    '<!doctype html><html><head><script type="application/json" data-core-i18n>{"legacy":"CORE"}</script></head><body>' +
    '<script type="application/json" data-addon-i18n-json>{"legacy":"ADDON"}</script>' +
    '<script src="/js/i18n.js?v=2"></script>' +
    script +
    "</body></html>";
  const result = finalize(marked, req);
  assert.doesNotMatch(result, /data-core-i18n|data-addon-i18n-json|"legacy"/);
  assert.match(result, /data-app-i18n-boot[^>]+><\/script><script src="\/js\/i18n\.js\?v=3">/);
  const fragment = finalize("<main>Home</main>" + script, req, { partial: true });
  assert.match(
    fragment,
    /^<span hidden data-app-i18n-scope="[\w.-]+" data-app-i18n-revision="[\w-]+"><\/span><main>Home<\/main>/
  );
  assert.doesNotMatch(fragment, /data-app-i18n-boot|"messages"/);
});

test("standalone translation bootstrap precedes executable head scripts and is idempotent", async () => {
  const { finalize, refresh } = require("../../services/frontendI18n");
  const html =
    '<!doctype html><html lang="vi"><head><meta charset="utf-8"><script src="/js/standalone-navigation.js"></script></head><body><script src="/js/home.js"></script></body></html>';
  const result = finalize(html, { lang: "vi", originalUrl: "/" });
  assert.ok(result.startsWith('<!doctype html><html lang="vi"><head><script data-app-i18n-boot'));
  assert.ok(result.indexOf("data-app-i18n-boot") < result.indexOf("/js/standalone-navigation.js"));
  assert.ok(result.endsWith("</body></html>"));
  const repeated = finalize(result, { lang: "en", originalUrl: "/" });
  assert.ok(repeated.startsWith("<!doctype html>"));
  assert.equal((repeated.match(/data-app-i18n-boot/g) || []).length, 1);
  const scope = repeated.match(/translations\.js\?scope=([^"]+)/)[1];
  assert.equal((await refresh({ lang: "vi", query: { scope } })).lang, "en");
});
