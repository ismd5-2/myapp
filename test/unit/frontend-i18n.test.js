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
  const window = { localStorage: storage };
  const document = {
    title: "QuangIT",
    documentElement: { lang: bundle?.lang || "vi" },
    querySelector: () => (bundle ? { textContent: JSON.stringify(bundle) } : null)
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
test("embedded page translations persist by language, ignore unscoped cache and refresh explicitly", async () => {
  const data = new Map();
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value)
  };
  let requests = 0;
  const load = async () => {
    requests++;
    return { ok: true, json: async () => ({ data: { lang: "vi", messages: { heading: "Updated" } } }) };
  };
  const initial = setup({ lang: "vi", messages: { heading: "Xin chào" } }, load, storage);
  assert.equal(initial.t("heading"), "Xin chào");
  assert.equal(data.has("app:i18n:v2:vi"), true);
  const reuse = setup(null, load, storage);
  assert.equal(reuse.t("heading"), "heading");
  assert.equal(requests, 0, "reading cached dictionary must not refetch");
  const english = setup({ lang: "en", messages: { heading: "Hello" } }, load, storage);
  assert.equal(english.t("heading"), "Hello");
  assert.equal(reuse.t("heading"), "heading");
  const changed = setup({ lang: "vi", messages: { heading: "Mới từ server" } }, load, storage);
  assert.equal(changed.t("heading"), "Mới từ server", "SSR must invalidate stale browser cache");
  await changed.refreshTranslations();
  assert.equal(changed.t("heading"), "Updated");
  assert.equal(JSON.parse(data.get("app:i18n:v2:vi")).messages.heading, "Updated");
  assert.equal(requests, 1);
  assert.equal(JSON.parse(data.get("app:i18n:v2:en")).messages.heading, "Hello");
});

test("AJAX hydration applies embedded page scope without refetching translations", () => {
  const scripts = fs.readFileSync(path.join(root, "public/js/scripts.js"), "utf8");
  const start = scripts.indexOf("  async function hydratePage(");
  const end = scripts.indexOf("  let styleRecoveryPromise", start);
  assert.ok(start >= 0 && end > start);
  assert.doesNotMatch(scripts.slice(start, end), /App\.refreshTranslations\(/);
  assert.match(scripts.slice(start, end), /executePageScripts/);
  assert.ok(
    scripts.indexOf("App.i18n?.readEmbedded(target)", start) < scripts.indexOf("await executePageScripts", start)
  );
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
    const raw = ejs.render(fs.readFileSync(path.join(root, "views/themes/default/footer/config.ejs"), "utf8"), data);
    const html = require("../../services/frontendI18n").finalize(
      raw + '<script src="/api/admin/assets/js/admin-updates.js"></script>',
      {
        lang: "vi",
        originalUrl: "/admin",
        user: { _id: "admin", role: "admin" }
      }
    );
    assert.doesNotMatch(html, /<\/script><img onerror=attack/);
    const json = html.match(/data-core-i18n>([\s\S]*?)<\/script>/)[1];
    assert.equal(JSON.parse(json).messages[key], malicious);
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
    assert.ok(rendered.indexOf("data-core-i18n") > rendered.toLowerCase().indexOf("<!doctype html>"));
    assert.equal((rendered.match(/data-core-i18n/g) || []).length, 1);
    assert.ok(JSON.parse(rendered.match(/data-core-i18n>([\s\S]*?)<\/script>/)[1]).scope);
  }
  const marked =
    '<!doctype html><html><head><script type="application/json" data-core-i18n>{}</script></head><body>' +
    script +
    "</body></html>";
  assert.match(finalize(marked, req), /^<!doctype html><html><head><script type="application\/json" data-core-i18n>/);
  const fragment = finalize("<main>Home</main>" + script, req, { partial: true });
  assert.match(fragment, /^<script type="application\/json" data-core-i18n>/);
  assert.ok(fragment.includes("<main>Home</main>"));
});

test("standalone translation bundle precedes executable head scripts without changing document mode", () => {
  const { finalize } = require("../../services/frontendI18n");
  const html =
    '<!doctype html><html lang="vi"><head><meta charset="utf-8"><script src="/js/standalone-navigation.js"></script></head><body><script src="/js/home.js"></script></body></html>';
  const result = finalize(html, { lang: "vi", originalUrl: "/" });
  assert.ok(result.startsWith('<!doctype html><html lang="vi"><head><script type="application/json" data-core-i18n>'));
  assert.ok(result.indexOf("data-core-i18n") < result.indexOf("/js/standalone-navigation.js"));
  assert.ok(result.endsWith("</body></html>"));
  const repeated = finalize(result, { lang: "en", originalUrl: "/" });
  assert.ok(repeated.startsWith("<!doctype html>"));
  assert.equal((repeated.match(/data-core-i18n/g) || []).length, 1);
  assert.equal(JSON.parse(repeated.match(/data-core-i18n>([\s\S]*?)<\/script>/)[1]).lang, "en");
});
