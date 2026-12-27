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
        dynamicConfig: { site_name: "ISMD5", site_shortcut_icon: "/favicon.ico", site_url: "", site_theme: "system" }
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

async function sharedDirectory(t, mode = "rw") {
  const fsp = require("node:fs/promises");
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "error-page-boot-"));
  const folder = path.join(root, "nginx-error-pages");
  const previous = process.env.ERROR_PAGES_STATIC_DIR;
  t.after(async () => {
    if (previous === undefined) delete process.env.ERROR_PAGES_STATIC_DIR;
    else process.env.ERROR_PAGES_STATIC_DIR = previous;
    await fsp.rm(root, { recursive: true, force: true });
  });
  await fsp.mkdir(folder);
  process.env.ERROR_PAGES_STATIC_DIR = folder;
  const read = fsp.readFile;
  t.mock.method(fsp, "readFile", async (file, ...args) =>
    file === "/proc/self/mountinfo"
      ? mode && "16 12 0:1 / " + folder + " " + mode + ",relatime - ext4 /dev/vda rw\n"
      : read(file, ...args)
  );
  return folder;
}

test("gateway boot restores only missing pages, including published text but never a draft", async t => {
  const folder = await sharedDirectory(t);
  const custom = path.join(folder, "503.html");
  fs.writeFileSync(custom, "operator page");
  const before = fs.statSync(custom);
  const published = service.defaults(502);
  published.title.vi = "Published on the last release";
  const lookup = t.mock.method(Model, "findById", code => ({
    select(field) {
      assert.equal(field, "published");
      return { lean: async () => (code === 502 ? { published, draft: { title: { vi: "PRIVATE" } } } : null) };
    }
  }));
  assert.deepEqual(await service.initializeStatic(), { created: [502, 504], errors: [] });
  assert.equal(fs.readFileSync(path.join(folder, ".error-pages-shared"), "utf8").trim(), "ep3-shared-error-pages-v1");
  const page = fs.readFileSync(path.join(folder, "502.html"), "utf8");
  assert.match(page, /Published on the last release/);
  assert.doesNotMatch(page, /PRIVATE/);
  assert.equal(fs.readFileSync(path.join(folder, "504.html"), "utf8"), service.staticDocument(504));
  assert.deepEqual(await service.initializeStatic(), { created: [], errors: [] });
  assert.equal(lookup.mock.callCount(), 2);
  assert.equal(fs.readFileSync(custom, "utf8"), "operator page");
  assert.equal(fs.statSync(custom).ino, before.ino);
  assert.equal(fs.statSync(custom).mtimeMs, before.mtimeMs);
});

test("parallel gateway boots cannot replace a concurrent publication or leave temporary files", async t => {
  const folder = await sharedDirectory(t);
  const storage = require("../../services/errorPageStorage");
  const render = code => {
    if (code === 502 && !fs.existsSync(path.join(folder, "502.html")))
      fs.writeFileSync(path.join(folder, "502.html"), "newer");
    return String(code);
  };
  const attempts = await Promise.all([storage.initialize(render), storage.initialize(render)]);
  assert.deepEqual(
    attempts.flatMap(a => a.errors),
    []
  );
  assert.deepEqual(attempts.flatMap(a => a.created).sort(), [503, 504]);
  assert.equal(fs.readFileSync(path.join(folder, "502.html"), "utf8"), "newer");
  assert.deepEqual(fs.readdirSync(folder).sort(), [".error-pages-shared", "502.html", "503.html", "504.html"]);
});

test("read-only gateway mount is distinct from an absent directory in both admin APIs", async t => {
  const folder = await sharedDirectory(t, "ro");
  t.mock.method(Model, "aggregate", async () => []);
  t.mock.method(Model, "findById", () => ({ lean: async () => null }));
  const rows = await service.list({ summaries: true });
  const detail = await service.get(502);
  for (const row of [...rows.filter(row => row.static), detail]) {
    assert.equal(row.staticStorageIssue, "read_only");
    assert.equal(row.staticPublishConfigured, false);
    assert.equal(JSON.stringify(row).includes(folder), false);
  }
  assert.equal(rows.find(row => row.code === 404).staticStorageIssue, undefined);
  await assert.rejects(service.mutate(502, { revision: 0 }, null, "publish"), {
    i18nKey: "website_admin.static_read_only"
  });
  assert.deepEqual(fs.readdirSync(folder), []);
});

test("gateway boot rejects private paths, bad markers and symlinks without overwriting files", async t => {
  const storage = require("../../services/errorPageStorage");
  const folder = await sharedDirectory(t, "");
  const marker = path.join(folder, ".error-pages-shared");
  const run = () => storage.initialize(code => String(code));
  assert.equal((await run()).errors[0].reason, "marker");
  assert.deepEqual(fs.readdirSync(folder), []);
  fs.writeFileSync(marker, "another volume");
  assert.equal((await run()).errors[0].reason, "marker");
  assert.equal(fs.readFileSync(marker, "utf8"), "another volume");
  fs.unlinkSync(marker);
  const outside = path.join(folder, "..", "other");
  fs.writeFileSync(outside, "ep3-shared-error-pages-v1");
  fs.symlinkSync(outside, marker);
  assert.equal((await run()).errors[0].reason, "marker");
  fs.unlinkSync(marker);
  fs.copyFileSync(outside, marker);
  fs.symlinkSync(outside, path.join(folder, "502.html"));
  assert.deepEqual(await run(), { created: [503, 504], errors: [{ code: 502, reason: "path" }] });
  assert.equal(fs.readFileSync(outside, "utf8"), "ep3-shared-error-pages-v1");
  process.env.ERROR_PAGES_STATIC_DIR = "../nginx-error-pages";
  assert.equal((await storage.inspect()).reason, "path");
  delete process.env.ERROR_PAGES_STATIC_DIR;
  assert.equal((await storage.inspect()).reason, "unmounted");
});

test("permission failure is reported and a failed file can be restored on a later start", async t => {
  const fsp = require("node:fs/promises");
  const storage = require("../../services/errorPageStorage");
  const folder = await sharedDirectory(t);
  const deny = t.mock.method(fsp, "access", async () => {
    throw Object.assign(new Error(), { code: "EACCES" });
  });
  assert.equal((await storage.inspect()).reason, "permission");
  deny.mock.restore();
  const first = await storage.initialize(code => {
    if (code === 503) throw Object.assign(new Error(), { code: "ENOSPC" });
    return String(code);
  });
  assert.deepEqual(first, { created: [502, 504], errors: [{ code: 503, reason: "full" }] });
  assert.deepEqual(await storage.initialize(code => String(code)), { created: [503], errors: [] });
  assert.equal(fs.readFileSync(path.join(folder, "503.html"), "utf8"), "503");
});
