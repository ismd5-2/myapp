"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  vm = require("node:vm");
const sandbox = { window: {}, URL, location: { origin: "https://example.invalid" } };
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
  for (const key of ["studio_pro.mode_rich", "studio_pro.help", "admin_ops.title", "admin_ops.browser_title"])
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
