"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const ejs = require("ejs");
const service = require("../../services/errorPages");
const Model = require("../../models/ErrorPage");

const clone = value => JSON.parse(JSON.stringify(value));

test("EP3 validates status allowlist and limits user-entered text/colors", () => {
  assert.deepEqual(service.CODES, [400, 401, 403, "403-defense", 404, 429, 500, 502, 503, 504]);
  for (const code of [200, 418, 501, 599, "502extra", "../502"]) {
    assert.throws(() => service.codeOf(code));
  }
  const data = service.defaults(502, (lang, key) => lang + "-" + key);
  assert.equal(service.validate(data).accent, "#6554f1");
  assert.throws(() => service.validate({ ...data, accent: "red; background:url(javascript:...)" }));
  assert.throws(() => service.validate({ ...data, title: { ...data.title, vi: "\nOops" } }));
  assert.throws(() => service.validate({ ...data, description: { ...data.description, en: "x".repeat(1001) } }));
});

test("HTTP Studio distinguishes disallowed markup and oversized styles", () => {
  const defense = require("../../services/defenseBlockPage");
  const draft = {
    ...defense.defaults,
    mode: "full",
    css: "",
    html: { vi: defense.starterHtml("vi"), en: defense.starterHtml("en") }
  };
  assert.deepEqual(service.validate(draft).html, draft.html);
  assert.throws(
    () =>
      service.validate({
        ...draft,
        html: { ...draft.html, en: '<link rel="icon" href="/favicon.ico">' }
      }),
    { i18nKey: "layout.document_tag", vars: { tag: "link", language: "EN" } }
  );
  const { limits } = require("../../services/documentHtml");
  const css = " ".repeat(80 * 1024);
  assert.equal(service.validate({ ...draft, css }).css, css);
  assert.throws(() => service.validate({ ...draft, css: " ".repeat(limits.css + 1) }), {
    statusCode: 413,
    i18nKey: "layout.document_css_size"
  });
  assert.throws(
    () =>
      service.validate({
        ...draft,
        html: { ...draft.html, vi: "ế".repeat(Math.floor(limits.html / 3) + 1) }
      }),
    { i18nKey: "layout.document_html_size" }
  );
});

test("HTTP Studio saves multiline descriptions and support while rejecting multiline titles", () => {
  const draft = require("../../services/defenseBlockPage").defaults;
  const multiline = "Line one.\r\nLine two.";
  const saved = service.validate({
    ...draft,
    description: { ...draft.description, vi: multiline },
    support: { ...draft.support, en: multiline }
  });
  assert.equal(saved.description.vi, "Line one.\nLine two.");
  assert.equal(saved.support.en, "Line one.\nLine two.");
  assert.throws(() => service.validate({ ...draft, title: { ...draft.title, en: multiline } }));
});

test("EP3 gateway publisher escapes HTML and inline JS literals", () => {
  for (const code of [502, 503, 504]) {
    const defaults = service.defaults(code, (lang, key) => lang + key);
    const malicious = {
      ...defaults,
      title: { vi: "<img src=x onerror=alert(1)>", en: "</script><script>alert(1)</script>" },
      description: { vi: "X & <Y>", en: "<svg onload=alert(1)>" },
      accent: "#112233"
    };
    const html = service.staticDocument(code, service.validate(malicious));
    assert.match(html, /--accent:#112233;/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.match(html, /X &amp; &lt;Y&gt;/);
    assert.match(html, /\\u003c\/script\\u003e/);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.equal(
      service.staticDocument(code, { ...defaults, enabled: false }),
      fs.readFileSync(path.join(__dirname, "../../deploy/error-pages", code + ".html"), "utf8")
    );
  }
});

test("EP3 EJS escapes customized text on all six Express error pages", async () => {
  for (const code of [400, 401, 403, 404, 429, 500]) {
    const file = path.join(__dirname, "../../views/themes/default/error", code + ".ejs");
    const html = await ejs.renderFile(file, {
      lang: "vi",
      cspNonce: "nonce-test",
      statusCode: code,
      systemData: {
        dynamicConfig: { site_name: "QuangIT", site_shortcut_icon: "/favicon.ico", site_url: "", site_theme: "system" }
      },
      t: key => key,
      custom: {
        enabled: true,
        title: { vi: "<script>alert(1)</script>" },
        description: { vi: "Q & A <unsafe>" },
        accent: "#ff1155"
      }
    });
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.match(html, /Q &amp; A &lt;unsafe&gt;/);
    assert.match(html, /--ep-accent:#ff1155/);
  }
});

test("EP3 optimistic revision, bounded publication history and static mount gate", async () => {
  const originals = { findById: Model.findById, findOneAndUpdate: Model.findOneAndUpdate, updateOne: Model.updateOne };
  const Config = require("../../models/Config"),
    locks = require("../../services/operationLock");
  const configFind = Config.findOne,
    lockRun = locks.run;
  Config.findOne = () => ({ lean: async () => null, select: () => ({ lean: async () => null }) });
  locks.run = async (kind, work) => work();
  const env = process.env.ERROR_PAGES_STATIC_DIR;
  const docs = new Map();
  const fetchDoc = code => clone(docs.get(Number(code)) || null);
  Model.findById = code => ({
    lean: async () => fetchDoc(code),
    select: () => ({ lean: async () => fetchDoc(code) })
  });
  Model.findOneAndUpdate = (filter, update, opts) => ({
    lean: async () => {
      const old = docs.get(filter._id);
      if (old ? old.revision !== filter.revision : !opts.upsert) return null;
      const next = { _id: filter._id, ...clone(update.$set) };
      docs.set(filter._id, next);
      return clone(next);
    }
  });
  Model.updateOne = async (filter, update) => {
    const doc = docs.get(filter._id);
    if (doc && doc.revision === filter.revision) {
      Object.assign(doc, clone(update.$set));
      return { matchedCount: 1 };
    }
    return { matchedCount: 0 };
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ep3-test-"));
  fs.mkdirSync(path.join(dir, "nginx-error-pages"));
  fs.writeFileSync(path.join(dir, "nginx-error-pages", ".error-pages-shared"), "ep3-shared-error-pages-v1\n");
  try {
    const actor = "507f1f77bcf86cd799439011";
    let draft = service.defaults(404, (lang, key) => lang + "-" + key);
    draft.title.vi = "Trang tùy chỉnh";
    let saved = await service.mutate(404, { revision: 0, draft }, actor, "save");
    assert.equal(saved.revision, 1);
    await assert.rejects(service.mutate(404, { revision: 0, draft }, actor, "save"), error => error.statusCode === 409);
    let published = await service.mutate(404, { revision: 1, note: "Review" }, actor, "publish");
    assert.equal(published.revision, 2);
    assert.equal(published.published.title.vi, "Trang tùy chỉnh");
    assert.equal(published.history.length, 1);
    let restored = await service.mutate(404, { revision: 2, id: published.history[0].id }, actor, "restore");
    assert.equal(restored.revision, 3);
    assert.notEqual(restored.draft.title.vi, "Trang tùy chỉnh");
    await assert.rejects(service.mutate(502, { revision: 0 }, actor, "publish"), error => error.statusCode === 503);
    assert.equal(docs.has(502), false);
    process.env.ERROR_PAGES_STATIC_DIR = path.join(dir, "nginx-error-pages");
    const result = await service.mutate(502, { revision: 0 }, actor, "publish");
    assert.equal(result.revision, 1);
    assert.equal(result.staticSyncPending, false);
    assert.match(fs.readFileSync(path.join(dir, "nginx-error-pages/502.html"), "utf8"), /data-error-code="502"/);
  } finally {
    Model.findById = originals.findById;
    Config.findOne = configFind;
    locks.run = lockRun;
    Model.findOneAndUpdate = originals.findOneAndUpdate;
    Model.updateOne = originals.updateOne;
    if (env === undefined) delete process.env.ERROR_PAGES_STATIC_DIR;
    else process.env.ERROR_PAGES_STATIC_DIR = env;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("EP3 Admin uses scoped Metronic module and correct permission routing", () => {
  const admin = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin.js"), "utf8");
  const website = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin/website.js"), "utf8");
  const ui = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin/error-pages.js"), "utf8");
  const permissionEngine = fs.readFileSync(path.join(__dirname, "../../services/permissionEngine.js"), "utf8");
  assert.match(admin, /errorPages: "website"/);
  assert.match(website, /renderErrorPageManager/);
  assert.match(ui, /table-responsive/);
  assert.match(ui, /form-check form-switch/);
  assert.match(ui, /aria-label|iframe.title/);
  assert.match(ui, /App\.confirm/);
  assert.match(ui, /sandbox", "allow-scripts"/);
  assert.doesNotMatch(ui, /\.innerHTML\s*=/);
  assert.ok(permissionEngine.includes("error-pages(?:"));
});
