"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../../public/js/scripts.js"), "utf8");
const refresh = source.slice(
  source.indexOf("  function reinitializePageComponents()"),
  source.indexOf("  async function hydratePage(")
);
test("Metronic refresh retains initial card delegate, initializes new elements and restores vendor API after failures", () => {
  const body = {},
    fragment = {},
    calls = [];
  const on = function (...args) {
    calls.push(args);
    return calls.length;
  };
  const util = { on };
  const window = {
    KTUtil: util,
    KTApp: {
      init() {
        util.on(body, '[data-kt-card-action="remove"]', "click", () => {});
        util.on(fragment, ".fixture", "change", () => {});
      }
    }
  };
  window.KTComponents = { init: () => window.KTApp.init() };
  // Vendor's normal document bootstrap installs its shared delegate before AJAX.
  window.KTApp.init();
  const context = { window, document: { body } };
  vm.createContext(context);
  vm.runInContext(refresh + "; this.refresh = reinitializePageComponents;", context);
  for (let i = 0; i < 8; i++) context.refresh();
  assert.equal(calls.filter(args => args[0] === body).length, 1);
  assert.equal(calls.filter(args => args[0] === fragment).length, 9);
  assert.equal(util.on, on);
  window.KTComponents.init = () => {
    throw new Error("fixture component failure");
  };
  context.refresh();
  assert.equal(util.on, on);
});

test("published Metronic form and modal scripts remain available at their original paths", () => {
  const path = require("node:path");
  const root = path.resolve(__dirname, "../..");
  const { files } = JSON.parse(fs.readFileSync(path.join(root, "docs/RELEASE_MANIFEST.json"), "utf8"));
  for (const prefix of ["public/default/js/custom/documentation/forms/", "public/js/custom/utilities/modals/"]) {
    const entries = files.filter(item => item.path.startsWith(prefix) && item.path.endsWith(".js"));
    assert.ok(entries.length, prefix);
    for (const item of entries) {
      const script = fs.readFileSync(path.join(root, item.path), "utf8");
      assert.ok(script.trim(), item.path);
      new vm.Script(script, { filename: item.path });
    }
  }
});
