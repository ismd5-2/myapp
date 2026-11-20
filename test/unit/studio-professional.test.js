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
test("Scoped Admin dictionaries include the Studio and operations namespaces", () => {
  const service = require("../../services/frontendI18n");
  const keys = service.select(["/api/admin/assets/js/admin.js"]);
  for (const key of ["studio_pro.mode_rich", "studio_pro.help", "admin_ops.title", "admin_ops.browser_title"])
    assert.ok(keys.includes(key), key);
});
