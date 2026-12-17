"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  vm = require("node:vm");
const sandbox = { window: {}, URL, structuredClone, location: { origin: "https://example.invalid" } };
vm.runInNewContext(fs.readFileSync("admin-assets/js/layout-studio-pro.js", "utf8"), sandbox);
const studio = sandbox.window.LayoutStudioProfessional;
test("Studio undo/redo groups distinct drafts, truncates redo after editing and preserves the newest draft", () => {
  const history = studio.createHistory({ html: "base" });
  assert.equal(history.record({ html: "base" }), false);
  history.record({ html: "one" });
  history.record({ html: "two" });
  assert.equal(history.undo().html, "one");
  assert.equal(history.redo().html, "two");
  history.undo();
  history.record({ html: "other" });
  assert.equal(history.redo(), null);
  assert.equal(history.undo().html, "one");
  assert.equal(history.undo().html, "base");
  assert.equal(history.undo(), null);
});
test("Studio memory budget releases older undo steps without imposing an editor input limit", () => {
  const history = studio.createHistory({ html: "base" }, { maxSteps: 2, maxBytes: 100 });
  history.record({ html: "one" });
  history.record({ html: "two" });
  history.record({ html: "three" });
  assert.equal(history.state().undo, 2);
  assert.equal(history.state().limited, true);
  const large = "x".repeat(2000);
  history.record({ html: large });
  assert.equal(history.state().undo, 0);
  assert.equal(history.state().limited, true);
  history.record({ html: "small" });
  assert.equal(history.undo(), null);
});
test("Visual URL properties accept intended links and reject executable or embedded payloads", () => {
  for (const url of [
    "/p/about",
    "#contact",
    "https://example.invalid/image.png",
    "mailto:owner@example.invalid",
    "tel:+84000000000"
  ])
    assert.equal(studio.validUrl(url), true);
  for (const url of ["javascript:alert(1)", "data:text/html,private", "vbscript:bad"])
    assert.equal(studio.validUrl(url), false);
  assert.equal(studio.validUrl("mailto:owner@example.invalid", true), false);
});
test("Email and HTTP layout save validate the actual field and required placeholder", () => {
  const templates = require("../../services/documentTemplates");
  const id = "http:layout";
  const draft = { ...templates.defaults(id), mode: "full", css: " ".repeat(80 * 1024) };
  assert.equal(templates.validate(id, draft).css, draft.css);
  assert.throws(() => templates.validate(id, { ...draft, html: { ...draft.html, en: "<main></main>" } }), {
    i18nKey: "layout.document_required_variable",
    vars: { language: "EN", variable: "{{body}}" }
  });
  assert.throws(() => templates.validate(id, { ...draft, html: { ...draft.html, en: '<link rel="icon">' } }), {
    i18nKey: "layout.document_tag",
    vars: { language: "EN", tag: "link" }
  });
});

test("Large revisions keep the newest Studio history within BSON capacity", () => {
  const keep = require("../../services/studioDocumentHistory");
  const rows = Array.from({ length: 20 }, (_, id) => ({ id, published: "x".repeat(1024 * 1024) }));
  assert.deepEqual(
    keep(rows).map(x => x.id),
    [12, 13, 14, 15, 16, 17, 18, 19]
  );
  assert.throws(() => keep.assertFits({ draft: "x".repeat(16 * 1024 * 1024) }), {
    statusCode: 413,
    i18nKey: "layout.project_too_large"
  });
});

test("Website Studio reports delegated fragment size and rejects malformed page rows", () => {
  const layout = require("../../services/siteLayout");
  const editorPolicy = require("../../services/adminEditorPolicy");
  editorPolicy.run({ role: "user" }, () => {
    assert.equal(layout.cleanHtml("a".repeat(80 * 1024)).length, 80 * 1024);
    assert.throws(() => layout.cleanHtml("a".repeat(16 * 1024 * 1024 + 1)), {
      statusCode: 413,
      i18nKey: "layout.fragment_too_large",
      vars: { limit: 16 }
    });
  });
  assert.throws(() => layout.normalize({ ...layout.defaults(), pages: [null] }), { i18nKey: "layout.invalid" });
  assert.throws(() => layout.normalize({ ...layout.defaults(), navigation: [null] }), { i18nKey: "layout.invalid" });
});

test("Asset reference scans cover packed Studio revisions and fail closed on a missing bundle", async t => {
  const snapshots = require("../../services/studioSnapshots");
  const { collectSnapshotUrls } = require("../../services/repairTools");
  const bundle = { format: "studio-snapshot-v1", bundle: "6f3f7581-8881-466f-84a2-83e941ff23df", bytes: 200 };
  const html = '<img src="/uploads/site/studio/history-fixture.png">';
  const open = t.mock.method(snapshots, "open", async () => ({ html: { vi: html } }));
  const urls = new Set();
  await collectSnapshotUrls({ draft: bundle, history: [{ published: bundle }] }, urls);
  assert.equal(open.mock.callCount(), 1);
  assert.ok(urls.has("/uploads/site/studio/history-fixture.png"));
  open.mock.mockImplementation(async () => {
    throw new Error("fixture source missing");
  });
  await assert.rejects(() => collectSnapshotUrls({ published: bundle }, new Set()), /fixture source missing/);
});

test("Scoped Admin dictionaries include the Studio and operations namespaces", () => {
  const service = require("../../services/frontendI18n");
  const keys = service.select(["/api/admin/assets/js/admin.js"]);
  for (const key of [
    "studio_pro.mode_rich",
    "studio_pro.help",
    "studio_pro.theme_title",
    "admin_ops.title",
    "admin_ops.browser_title"
  ])
    assert.ok(keys.includes(key), key);
});

test("Studio autosave coalesces edits and waits for the current operation", () => {
  let job,
    busy = false,
    writes = 0;
  const clock = {
    setTimeout(fn, delay) {
      assert.equal(delay, 1200);
      assert.equal(job, undefined);
      job = fn;
      return fn;
    },
    clearTimeout(id) {
      if (job === id) job = undefined;
    }
  };
  const tick = () => {
    const fn = job;
    job = undefined;
    fn?.();
  };
  const queue = studio.createAutosave(
    () => !busy,
    () => writes++,
    clock
  );
  queue.schedule();
  queue.schedule();
  queue.schedule();
  assert.equal(writes, 0);
  tick();
  assert.equal(writes, 1);
  busy = true;
  queue.schedule();
  tick();
  assert.equal(writes, 1);
  busy = false;
  queue.flush();
  queue.flush();
  assert.equal(writes, 2);
  busy = true;
  queue.schedule();
  tick();
  queue.cancel();
  busy = false;
  queue.flush();
  assert.equal(writes, 2);
  queue.schedule();
  queue.cancel();
  tick();
  assert.equal(writes, 2);
});

test("website comparison separates locale, page, code and menu changes from document fields", () => {
  const initial = {
    systemPages: { login: { title: { vi: "Đăng nhập", en: "Login" }, css: "" } },
    legalPages: { terms: { vi: "Điều khoản", en: "Terms" } },
    pages: [{ slug: "old", title: "Old" }],
    design: { color: "#fff", font: "Inter" },
    navigation: [{ label: "first" }, { label: "second" }],
    css: "",
    head: "",
    js: ""
  };
  const draft = structuredClone(initial);
  draft.design = { font: "Inter", color: "#fff" };
  const diff = keys => Array.from(studio.compareDrafts(initial, draft, keys), item => item.path + ":" + item.kind);
  assert.deepEqual(diff(), []);
  draft.legalPages.terms.en = "New terms";
  assert.deepEqual(diff(), ["legalPages.terms.en:modified"]);
  draft.systemPages.login.title.vi = "Mới";
  draft.systemPages.login.css = "p{}";
  draft.pages = [{ slug: "new", title: "New" }];
  draft.navigation.reverse();
  draft.js = "void 0";
  draft.css = "body{}";
  draft.head = "<meta>";
  assert.deepEqual(diff().sort(), [
    "css:modified",
    "head:modified",
    "js:modified",
    "legalPages.terms.en:modified",
    "navigation:modified",
    "pages.new:added",
    "pages.old:deleted",
    "systemPages.login.css:modified",
    "systemPages.login.title.vi:modified"
  ]);
  assert.deepEqual(diff(["css", "subject"]), ["css:modified"]);
  const changes = studio.compareDrafts(initial, draft);
  draft.systemPages.login.title.vi = "Later";
  assert.equal(changes.find(item => item.path === "systemPages.login.title.vi").after, "Mới");
  const pages = [{ slug: "a" }, { slug: "b" }];
  assert.equal(studio.compareDrafts({ pages }, { pages: [...pages].reverse() })[0].path, "pages[]");
  assert.equal(studio.compareDrafts(initial, { ...initial, css: "x".repeat(2000000) }).length, 1);
});

test("Website preview tracks the loaded request and rejects late or stale results", () => {
  const state = { edits: 1, revision: 7, slot: "homepage", language: "vi", mode: "code", theme: "light" };
  const tracker = studio.createPreviewTracker(() => state);
  assert.equal(tracker.ready(), false);
  const a = tracker.begin();
  state.slot = "all";
  const b = tracker.begin();
  assert.equal(tracker.current(a), false);
  assert.equal(tracker.ready(), false);
  assert.equal(tracker.loaded(b), true);
  assert.equal(tracker.loaded(a), false);
  assert.equal(tracker.ready(), true);
  for (const [key, value] of Object.entries({
    edits: 2,
    revision: 8,
    slot: "legal:terms:en",
    language: "en",
    mode: "canvas",
    theme: "dark"
  })) {
    state[key] = value;
    assert.equal(tracker.ready(), false, key);
    const fresh = tracker.begin();
    assert.equal(tracker.loaded(fresh), true);
    assert.equal(tracker.ready(), true);
  }
  const previous = tracker.begin();
  const latest = tracker.begin();
  assert.equal(tracker.loaded(previous), false);
  tracker.clear();
  assert.equal(tracker.loaded(latest), false);
  assert.equal(tracker.ready(), false);
});

test("Studio normalizes HEX including alpha and validates design units for old and new drafts", () => {
  const appearance = require("../../services/appearance");
  const layout = require("../../services/siteLayout");
  for (const [value, full, rgb] of [
    ["#1234", "#11223344", "17,34,51"],
    ["#aBc", "#aabbcc", "170,187,204"],
    ["#00ff00", "#00ff00", "0,255,0"],
    ["#A1B2C300", "#a1b2c300", "161,178,195"]
  ]) {
    const draft = layout.defaults();
    Object.assign(draft.design, { primary: value, background: value, color: value });
    const normalized = layout.normalize(draft);
    for (const key of ["primary", "background", "color"]) assert.equal(normalized.design[key], full);
    const css = appearance.css(draft);
    assert.ok(css.includes("--bs-primary:" + full + ";--bs-primary-rgb:" + rgb + ";"));
    assert.equal(appearance.css(normalized), css);
    assert.doesNotMatch(css, /NaN/);
    assert.equal(draft.design.primary, value);
  }
  const draft = layout.defaults();
  draft.design.primary = "";
  assert.doesNotMatch(appearance.css(layout.normalize(draft)), /--bs-primary/);
  for (const invalid of ["#", "#ab", "#abcdefg", "red", "#12345", "#zzzz", "#0011223344"]) {
    draft.design.primary = invalid;
    assert.throws(() => layout.normalize(draft));
    assert.doesNotMatch(appearance.css(draft), /NaN/);
  }
  draft.design.primary = "#1234";
  for (const key of ["radius", "width"]) {
    for (const value of ["", "0px", "10.5rem", "3em", "50%", "80vw"]) {
      draft.design[key] = value;
      assert.equal(layout.normalize(draft).design[key], value);
    }
    for (const value of ["1", "px", "-1px", "50vh", "1 px", "2.px", "calc(20%)"]) {
      draft.design[key] = value;
      assert.throws(() => layout.normalize(draft));
    }
    draft.design[key] = "";
  }
});

test("Theme tokens keep legacy CSS byte-for-byte and normalize only explicit v1 overrides", () => {
  const appearance = require("../../services/appearance");
  const layout = require("../../services/siteLayout");
  const draft = layout.defaults();
  assert.equal(appearance.css(draft), ":root{--bs-primary:#1b84ff;--bs-primary-rgb:27,132,255;}body{}\n");
  Object.assign(draft.design, { primary: "#123456", width: "80rem", color: "#eee", background: "#222", radius: "8px" });
  draft.css = "/* user */";
  const old =
    ":root{--bs-primary:#123456;--bs-primary-rgb:18,52,86;--bs-border-radius:8px;}body{background:#222222;color:#eeeeee;}.app-container{max-width:80rem;margin-inline:auto}\n/* user */";
  assert.equal(appearance.css(layout.normalize(draft)), old);
  draft.design.tokens = { light: {}, dark: { color: "" } };
  assert.equal(appearance.css(layout.normalize(draft)), old);
  assert.equal(Object.hasOwn(layout.normalize(draft).design, "tokens"), false);
  const before = layout.normalize(draft);
  draft.design.tokens = {
    light: { primary: "#afc", width: "60rem", spacing: "1.25rem", border: "#abc8" },
    dark: { primary: "#125", background: "#012", color: "#eee", radius: "4px", shadow: "soft" },
    system: { primary: "#f408", spacing: "2em" }
  };
  const src = JSON.stringify({ format: "app-appearance-v1", draft });
  const saved = layout.normalize(JSON.parse(src).draft);
  assert.equal(saved.design.tokens.system.primary, "#ff440088");
  assert.deepEqual(layout.normalize(saved), saved);
  assert.equal(appearance.codeChanged(saved, before), false);
  const css = appearance.css(saved);
  assert.equal(appearance.css(draft), css);
  assert.ok(css.startsWith(old.split("\n")[0]));
  assert.ok(css.includes("--bs-primary:#aaffcc;--bs-primary-rgb:170,255,204;"));
  assert.ok(css.includes("--bs-border-color:#aabbcc88;"));
  assert.ok(css.includes("--bs-box-shadow:"));
  assert.ok(css.includes("max-width:60rem"));
  assert.ok(css.indexOf('data-bs-theme-mode="system"') > css.indexOf('data-bs-theme="dark"'));
  assert.ok(css.endsWith("\n/* user */"));
  assert.equal(appearance.css(saved, { tokens: false }), old);
  delete saved.design.tokens.dark;
  assert.doesNotMatch(appearance.css(saved), /data-bs-theme="dark"/);
  assert.ok(appearance.css(saved).includes("#aaffcc"));
});

test("Theme tokens allow only known modes, fields, lengths and shadow names", () => {
  const layout = require("../../services/siteLayout"),
    appearance = require("../../services/appearance");
  for (const tokens of [
    null,
    [],
    { sepia: {} },
    { dark: null },
    { light: { shadow: "url(a)" } },
    { system: { other: "0" } },
    { dark: { primary: "#11" } },
    { light: { radius: "-3px" } },
    { light: { spacing: "0;position:fixed" } },
    { light: { width: "4vh" } },
    { light: { border: 1 } },
    { dark: { color: {} } }
  ]) {
    const draft = layout.defaults();
    draft.design.tokens = tokens;
    assert.throws(() => layout.normalize(draft), { i18nKey: "layout.invalid" });
    assert.equal(appearance.css(draft), appearance.css(layout.defaults()));
  }
});

test("Website blocks declare compatible HTML modes, retain Metronic classes and escape edits", () => {
  const layout = require("../../services/siteLayout");
  const scope = { window: {} };
  vm.runInNewContext(fs.readFileSync("admin-assets/js/studio-blocks.js", "utf8"), scope);
  const catalog = scope.window.StudioBlocks.catalog(key => key);
  assert.equal(new Set(catalog.map(item => item.key)).size, 13);
  for (const block of catalog) {
    assert.ok(block.modes.includes("safe") && block.modes.includes("full"));
    const html = block.render({ title: "<b>Title</b>", detail: "<b>Body</b>", columns: "4", tone: "primary" });
    assert.doesNotMatch(html, /<b>/);
    const safe = layout.cleanHtml(html);
    assert.equal(layout.cleanHtml(safe), safe, block.key);
    for (const [, names] of html.matchAll(/class="([^"]+)"/g))
      assert.ok(safe.includes('class="' + names + '"'), block.key + " " + names);
  }
  const grid = catalog.find(b => b.key === "grid").render({ columns: "4", tone: "primary" });
  assert.equal(grid.match(/col-md-3/g).length, 4);
  for (const name of ["card-bordered", "g-4", "h-100", "bg-light-primary"])
    assert.ok(layout.cleanHtml(grid).includes(name));
  assert.doesNotMatch(
    layout.cleanHtml('<div class="card other bg-light-unknown g-88 h-77">Title</div>'),
    /other|unknown|g-88|h-77/
  );
});

test("Studio only enhances bounded documents with the existing code grant", () => {
  const env = { window: {}, TextEncoder };
  vm.runInNewContext(fs.readFileSync("admin-assets/js/studio-monaco.js", "utf8"), env);
  const api = env.window.StudioMonaco;
  assert.deepEqual(require("../../services/adminBrowserAssets").lookup("js/studio-monaco.js").grants, ["layout.code"]);
  for (const [slot, language] of Object.entries({
    css: "css",
    js: "javascript",
    header: "html",
    homepage: "html",
    footer: "html",
    head: "html",
    "page:tin": "html"
  }))
    assert.equal(api.language(slot), language);
  assert.equal(api.language("assets"), null);
  assert.equal(api.supports("Tiếng Việt 🌐"), true);
  assert.equal(api.supports("ế".repeat(100000)), false);
  assert.equal(api.supports("x".repeat(16 * 1024 * 1024)), false);
  assert.equal(api.supports("x".repeat(160000), "y".repeat(160000)), false);
  assert.ok(api.suggestions("html", "<p>{{si").includes("{{siteName}}"));
  assert.ok(api.suggestions("html", '<div class="card-').includes("card-bordered"));
  assert.equal(api.suggestions("javascript", "{{si").length, 0);
  assert.doesNotMatch(fs.readFileSync("admin-assets/js/studio-monaco.js", "utf8"), /\/code-editor\/(?!vendor\/)/);
});

test("Studio review separates unsaved input, server draft, public scope and refuses stale or normalized input", () => {
  const published = { css: "a", header: { html: "old" } },
    saved = { ...published, css: "b" },
    local = { ...saved, header: { html: "<p onclick='bad'>Việt</p>" } };
  const diff = studio.reviewScope(published, saved, local);
  assert.deepEqual(Array.from(diff.unsaved), ["header"]);
  assert.deepEqual(Array.from(diff.saved), ["css"]);
  assert.deepEqual(Array.from(diff.total).sort(), ["css", "header"]);
  assert.equal(studio.sameReview(local, { ...local, header: { html: "<p>Việt</p>" } }, 7, 8), false);
  assert.equal(studio.sameReview(local, structuredClone(local), 7, 9), false);
  assert.equal(studio.sameReview(local, structuredClone(local), 7, 8), true);
  assert.equal(
    studio.sameReview({ pages: [{ slug: "a" }, { slug: "b" }] }, { pages: [{ slug: "b" }, { slug: "a" }] }, 7, 8),
    false
  );
});

test("Studio merges separate areas and pages by slug while requiring explicit overlapping choices", () => {
  const env = { window: {}, structuredClone };
  vm.runInNewContext(fs.readFileSync("admin-assets/js/studio-conflicts.js", "utf8"), env);
  const { plan, combine } = env.window.StudioConflicts;
  const a = { slug: "a", html: "old" },
    b = { slug: "b", html: "old" },
    fresh = { slug: "new", html: "new" };
  const base = {
    pages: [a, b],
    css: "old",
    js: "old",
    navigation: [{ label: "old" }],
    systemPages: { login: { title: "old" }, register: { title: "old" } }
  };
  const local = {
    ...base,
    pages: [{ ...a, html: "local" }, b, fresh],
    css: "local",
    navigation: [{ label: "local" }],
    systemPages: { ...base.systemPages, login: { title: "mine" } }
  };
  const remote = {
    ...base,
    pages: [b],
    js: "remote",
    navigation: [{ label: "remote" }],
    systemPages: { ...base.systemPages, register: { title: "theirs" } }
  };
  const rows = plan(base, local, remote);
  assert.deepEqual(
    Array.from(
      rows.filter(item => item.both),
      item => item.path
    ).sort(),
    ["navigation", "pages.a"]
  );
  assert.throws(() => combine(remote, rows, {}));
  const picks = Object.fromEntries(rows.map(item => [item.path, item.choice]));
  picks.navigation = "remote";
  picks["pages.a"] = "local";
  const result = combine(remote, rows, picks);
  assert.equal(result.css, "local");
  assert.equal(result.js, "remote");
  assert.deepEqual(result.systemPages, { login: { title: "mine" }, register: { title: "theirs" } });
  assert.deepEqual(result.navigation, remote.navigation);
  assert.deepEqual(Array.from(result.pages), local.pages);
  picks["pages.a"] = "remote";
  assert.deepEqual(Array.from(combine(remote, rows, picks).pages), [b, fresh]);
  assert.deepEqual(remote.pages, [b]);
  assert.equal(plan(base, local, local).length, 0);
  const updated = { ...base, pages: [{ ...a, html: "server" }, b] };
  assert.equal(plan(base, local, updated).find(item => item.path === "pages.a").both, true);
  const reordered = { ...base, pages: [b, a] };
  assert.deepEqual(Array.from(combine(base, plan(base, reordered, base), {}).pages), [b, a]);
  const start = { ...base, pages: [a, b, fresh] },
    end = { ...base, pages: [fresh, b, a] };
  assert.equal(plan(start, { ...base, pages: [b, a, fresh] }, end).find(item => item.path === "pages[]").both, true);
  assert.equal(
    plan(base, { ...base, css: "a".repeat(1024 * 1024) }, { ...base, css: "b".repeat(1024 * 1024) })[0].both,
    true
  );
});

test("Studio reversible edits match complete copies for nested, multilingual and normalized drafts", () => {
  const base = {
    homepage: { html: "<p>Chào 🌱</p>" },
    pages: [],
    navigation: [],
    css: "",
    html: { en: "One", vi: "Hai" },
    js: "base"
  };
  const history = studio.createHistory(base),
    copies = [structuredClone(base)];
  const edit = structuredClone(base);
  for (let i = 0; i < 65; i++) {
    switch (i % 7) {
      case 0:
        edit.pages.unshift({ slug: "id-" + i, html: "<b>" + i + "</b>" });
        break;
      case 1:
        edit.html.vi += "🇻🇳ế\n" + i;
        break;
      case 2:
        edit.homepage.html = edit.homepage.html.replace("🌱", "🌏") + i;
        break;
      case 3:
        edit.navigation.push({ label: "/\u0000" + i });
        break;
      case 4:
        edit.css = "a".repeat(i) + "💡" + i;
        break;
      case 5:
        edit.pages.reverse();
        edit.html.en = String(i);
        break;
      case 6:
        if (i % 2) delete edit.js;
        else edit.js = i;
        edit.pages[0].html = String(i);
        break;
    }
    assert.ok(history.record(edit));
    copies.push(structuredClone(edit));
    assert.equal(history.record(edit), false);
  }
  assert.ok(history.state().checkpoints >= 2);
  for (let i = copies.length - 2; i >= 0; i--) {
    const actual = history.undo();
    assert.deepEqual(JSON.parse(JSON.stringify(actual)), copies[i]);
    actual.html.vi = "outside";
  }
  assert.equal(history.undo(), null);
  for (const expected of copies.slice(1)) assert.deepEqual(JSON.parse(JSON.stringify(history.redo())), expected);
  assert.equal(history.redo(), null);
  history.undo();
  history.undo();
  history.record({ html: { en: "branch" }, css: "other" });
  assert.equal(history.redo(), null);
  assert.deepEqual(JSON.parse(JSON.stringify(history.undo())), copies.at(-3));
});
test("Studio keeps reversible character edits at 16 MiB without retaining a second full history or losing current input", () => {
  const large = "x".repeat(16 * 1024 * 1024 - 8);
  const state = { css: large + " Việt", pages: [] };
  const history = studio.createHistory(state);
  state.css = large + " Nhật";
  history.record(state);
  state.css = "a" + state.css.slice(1);
  history.record(state);
  assert.equal(history.state().undo, 2);
  assert.ok(history.state().bytes < 500);
  assert.equal(history.undo().css, large + " Nhật");
  assert.equal(history.undo().css, large + " Việt");
  assert.equal(history.redo().css, large + " Nhật");
  assert.equal(history.redo().css, state.css);
  const tiny = studio.createHistory({ css: "a" }, { maxBytes: 100 });
  tiny.record({ css: "x".repeat(1000) });
  assert.equal(tiny.state().undo, 0);
  tiny.record({ css: "x".repeat(1000) + "y" });
  assert.equal(tiny.undo().css, "x".repeat(1000));
});

test("Only selected pages opt in to a versioned tree. The v1 renderer still sees HTML after a round trip", () => {
  const layout = require("../../services/siteLayout"),
    { tree } = require("../../admin-assets/js/studio-blocks"),
    appearance = require("../../services/appearance");
  const arbitrary = '<aside data-a="1">{{pageTitle}} <img src="/media/sample.webp"></aside>\n<!-- untouched -->';
  const old = layout.normalize({
    ...layout.defaults(),
    pages: ["one", "two"].map(slug => ({ slug, enabled: true, title: "Chào", html: arbitrary, mode: "full" }))
  });
  const round = project =>
    layout.normalize(JSON.parse(JSON.stringify({ format: "app-appearance-v1", draft: project })).draft);
  assert.deepEqual(round(old), old);
  const next = structuredClone(old);
  const page = next.pages[0];
  page.builder = tree.fromHtml(page.html, "intro");
  assert.deepEqual(round(next), next);
  assert.deepEqual(round(next).pages[1], old.pages[1]);
  const legacy = ({ html, mode, enabled, slug, title }) => ({ html, mode, enabled, slug, title });
  assert.deepEqual(legacy(round(next).pages[0]), legacy(old.pages[0]));
  const render = p => appearance.variables(p.html, next, { title: p.title });
  assert.equal(render(round(next).pages[0]), render(old.pages[0]));
  const row = tree.node("grid", "row");
  row.responsive = { mobile: { columns: 1 }, tablet: { columns: 2 }, desktop: { columns: 4, hidden: true } };
  row.children.push(...page.builder.roots, tree.node("text", "body", { text: "<b>Xin chào</b>" }));
  page.builder.roots = [row];
  page.html = tree.render(page.builder);
  assert.match(page.html, /&lt;b&gt;Xin chào/);
  assert.match(page.html, /sb-md-2/);
  assert.deepEqual(round(next), next);
  assert.equal(round(next).pages[0].builder.original, arbitrary);
  assert.throws(
    () => round({ ...next, pages: [{ ...page, html: "manual" }] }),
    e => e.statusCode === 400
  );
  page.builder.state = "archived";
  page.html = "manual";
  assert.deepEqual(round(next), next);
  assert.equal(tree.render(round(next).pages[0].builder), tree.render(page.builder));
});

test("Block trees reject invalid versions, identifiers, resource exhaustion and conflicting safe HTML", () => {
  const layout = require("../../services/siteLayout"),
    { tree } = require("../../admin-assets/js/studio-blocks");
  const make = () => tree.fromHtml("<p>A</p>", "a");
  const read = (builder, html = "<p>A</p>") =>
    layout.normalize({
      ...layout.defaults(),
      pages: [{ slug: "test", title: "Test", enabled: true, mode: "safe", html, builder }]
    }).pages[0];
  for (const bad of [
    b => (b.version = 2),
    b => (b.state = "unknown"),
    b => b.roots.push(b.roots[0]),
    b => (b.roots[0].id = "bad id"),
    b => (b.roots[0].kind = "iframe"),
    b => (b.roots[0].props.unknown = "src"),
    b => (b.roots[0].responsive = { desktop: { columns: 100 } }),
    b => b.roots[0].children.push(tree.node("text", "leaf")),
    b => {
      let list = b.roots;
      for (let i = 0; i < 34; i++) {
        const row = tree.node("grid", "r" + i);
        list.push(row);
        list = row.children;
      }
    },
    b => {
      b.roots = Array.from({ length: 2001 }, (_, i) => tree.node("html", "a" + i));
    }
  ]) {
    const builder = make();
    bad(builder);
    assert.throws(
      () => read(builder),
      e => e.statusCode === 400
    );
  }
  const builder = tree.fromHtml('<img src="/media/p.webp" onerror="bad()"><script>bad()</script>', "hero");
  const safe = read(builder, tree.render(builder));
  assert.doesNotMatch(safe.html, /script|onerror/);
  assert.match(safe.html, /loading="lazy"/);
  assert.deepEqual(read(safe.builder, safe.html), safe);
  const row = tree.node("grid", "g");
  row.responsive = { mobile: { columns: 1 }, desktop: { columns: 2 } };
  row.children = [make().roots[0]];
  const grid = { ...make(), roots: [row] };
  assert.equal(read(grid, tree.render(grid)).html, tree.render(grid));
});

test("Nested block moves are atomic across siblings and parents, including locks and cycles", () => {
  const { tree } = require("../../admin-assets/js/studio-blocks");
  const { apply, inspect, ruleAt } = require("../../admin-assets/js/studio-builder");
  const initial = tree.fromHtml("<b>A</b>", "a"),
    grid = tree.node("grid", "b"),
    flex = tree.node("flex", "c");
  initial.roots.push(grid);
  grid.children.push(flex);
  const move = (input, id, target, where) => apply(input, { action: "move", id, target, where });
  const nested = move(initial, "a", "c", "inside");
  assert.equal(nested.roots[0].children[0].children[0].id, "a");
  assert.equal(initial.roots[0].id, "a");
  assert.throws(() => move(nested, "b", "c", "inside"));
  assert.throws(() => move(nested, "b", "a", "before"));
  assert.throws(() => move(nested, "a", "a", "after"));
  const locked = apply(nested, { action: "lock", id: "c" });
  assert.throws(() => move(locked, "a", "b", "after"));
  assert.throws(() => apply(locked, { action: "edit", id: "a", key: "name", value: "locked" }));
  const after = move(nested, "a", "b", "after");
  assert.deepEqual(
    after.roots.map(n => n.id),
    ["b", "a"]
  );
  const restored = move(after, "a", "b", "before");
  assert.deepEqual(restored, initial);
  let data = apply(restored, { action: "rule", id: "b", device: "mobile", key: "columns", value: 1 });
  data = apply(data, { action: "rule", id: "b", device: "tablet", key: "columns", value: 3 });
  data = apply(data, { action: "rule", id: "b", device: "desktop", key: "hidden", value: true });
  assert.deepEqual(ruleAt(data.roots[1], "desktop"), { columns: 3, hidden: true });
  assert.deepEqual(ruleAt(data.roots[1], "mobile"), { columns: 1 });
  assert.match(tree.render(data), /sb-grid sb-xs-1 sb-md-3 sb-lg-hide/);
  const history = studio.createHistory({ builder: initial });
  history.record({ builder: nested });
  history.record({ builder: data });
  // History runs in the browser VM. Compare the persisted fields in this realm.
  assert.deepEqual(structuredClone(history.undo().builder), nested);
  assert.deepEqual(structuredClone(history.redo().builder), data);
  let nodes = initial.roots;
  for (let i = 0; i < 24; i++) {
    const f = tree.node("grid", "d" + i);
    nodes.push(f);
    nodes = f.children;
  }
  for (let i = 0; i < 300; i++) initial.roots.push(tree.node("text", "x" + i, { text: "X" }));
  assert.equal(inspect(initial).size, 327);
  assert.throws(() => move(initial, "a", "d23", "inside"));
  assert.throws(() => apply(initial, { id: "d23", action: "add", item: tree.node("grid", "new") }));
  assert.equal(inspect(move(initial, "a", "d22", "inside")).get("a").depth, 24);
});

test("Page copies use local IDs, filter incompatible styles and require detach before editing pinned children", () => {
  const { tree, components } = require("../../admin-assets/js/studio-blocks"),
    { apply } = require("../../admin-assets/js/studio-builder");
  const grid = tree.node("grid", "g");
  grid.children.push(tree.node("html", "item", { html: "hi" }));
  grid.props.tone = "primary";
  grid.responsive.mobile = { columns: 3, gap: 2, hidden: false };
  const row = { block: grid, id: "1", version: 1, digest: "sha" };
  const linked = components.instantiate(row, true),
    plain = components.instantiate({ block: linked }, false);
  assert.notEqual(plain.id, linked.id);
  assert.notEqual(plain.children[0].id, linked.children[0].id);
  assert.equal(plain.link, undefined);
  const builder = { ...tree.fromHtml("", "unused"), roots: [linked] };
  const op = { action: "edit", key: "html", id: linked.children[0].id, value: "changed" };
  assert.throws(() => apply(builder, op));
  const detached = apply(builder, { action: "detach", id: linked.id });
  assert.equal(apply(detached, op).roots[0].children[0].props.html, "changed");
  assert.equal(builder.roots[0].children[0].props.html, "hi");
  const flex = tree.node("flex", "f");
  components.style(flex, grid);
  assert.deepEqual(flex.responsive.mobile, { gap: 2, hidden: false });
  assert.equal(flex.props.tone, "primary");
  const text = tree.node("text", "t", { text: "unchanged" });
  components.style(text, grid);
  assert.deepEqual(text.responsive.mobile, { hidden: false });
  assert.equal(text.props.text, "unchanged");
});

test("Inline component and site history keep empty properties in the digest across Mongoose serialization", () => {
  const { tree } = require("../../admin-assets/js/studio-blocks"),
    { digest } = require("../../services/studioBlocks");
  const value = tree.node("grid", "a");
  value.children.push(tree.node("text", "b", { text: "B" }));
  for (const [name, key] of [
    ["StudioComponent", "source"],
    ["SiteLayout", "draft"],
    ["SiteLayoutVersion", "layout"]
  ]) {
    const Model = require("../../models/" + name);
    const stored = new Model({ [key]: value }).toObject()[key];
    assert.equal(digest(stored), digest(value), name);
    assert.deepEqual(stored, value);
  }
});
