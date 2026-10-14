"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../../public/js/scripts.js"), "utf8");
function fixture() {
  const cleanups = new Set();
  let answer = false,
    prompts = 0;
  const context = vm.createContext({
    onPageCleanup(fn) {
      cleanups.add(fn);
      return () => cleanups.delete(fn);
    },
    confirmProfileDraft: async () => true,
    App: {
      t: key => key,
      confirm: async () => {
        prompts++;
        return answer;
      }
    }
  });
  vm.runInContext(
    source.slice(source.indexOf("  const pageNavigationGuards"), source.indexOf("  function rememberPageScroll")) +
      "\nthis.api={watchFormDraft,markFormClean,formDraftSnapshot,confirmPageNavigation,addNavigationGuard};",
    context
  );
  const fields = [{ name: "name", type: "text", value: "initial" }];
  const listeners = new Map();
  const form = {
    isConnected: true,
    querySelectorAll: () => fields,
    addEventListener: (event, fn) => listeners.set(event, fn),
    removeEventListener: event => listeners.delete(event)
  };
  return {
    ...context.api,
    fields,
    form,
    listeners,
    cleanups,
    change(value) {
      fields[0].value = value;
      listeners.get("input")?.();
    },
    accept() {
      answer = true;
    },
    get prompts() {
      return prompts;
    }
  };
}
test("N4 draft guard blocks canceled navigation, allows undo and shares one tracker", async () => {
  const f = fixture(),
    draft = f.watchFormDraft(f.form);
  assert.equal(f.watchFormDraft(f.form), draft);
  assert.equal(await f.confirmPageNavigation("/wallet"), true);
  f.change("draft");
  assert.equal(await f.confirmPageNavigation("/wallet"), false);
  assert.equal(f.fields[0].value, "draft");
  assert.equal(draft.isDirty(), true);
  f.change("initial");
  assert.equal(await f.confirmPageNavigation("/wallet"), true);
  assert.equal(f.prompts, 1);
  f.change("new");
  f.accept();
  assert.equal(await f.confirmPageNavigation("/wallet"), true);
});
test("N4 a successful save acknowledges its checkpoint without erasing a newer edit", () => {
  const f = fixture(),
    draft = f.watchFormDraft(f.form);
  f.change("submitted");
  const saved = f.formDraftSnapshot(f.form);
  f.change("edited while saving");
  f.markFormClean(f.form, saved);
  assert.equal(draft.isDirty(), true);
  assert.equal(f.fields[0].value, "edited while saving");
  f.markFormClean(f.form);
  assert.equal(draft.isDirty(), false);
});
test("N4 draft snapshots track checkbox, multiple select and file metadata", () => {
  const f = fixture();
  f.fields.push(
    { name: "enabled", type: "checkbox", checked: false },
    { name: "tags", type: "select-multiple", multiple: true, selectedOptions: [] },
    { name: "upload", type: "file", files: [] }
  );
  const draft = f.watchFormDraft(f.form);
  f.fields[1].checked = true;
  f.listeners.get("change")();
  assert.equal(draft.isDirty(), true);
  draft.markClean();
  f.fields[2].selectedOptions = [{ value: "one" }];
  f.listeners.get("change")();
  assert.equal(draft.isDirty(), true);
  draft.markClean();
  f.fields[3].files = [{ name: "receipt.png", size: 12, lastModified: 3 }];
  f.listeners.get("change")();
  assert.equal(draft.isDirty(), true);
});
test("N4 page cleanup releases guards and listeners; repeated cleanup is harmless", async () => {
  const f = fixture(),
    draft = f.watchFormDraft(f.form);
  f.change("draft");
  for (const cleanup of [...f.cleanups]) cleanup();
  draft.destroy();
  assert.equal(f.listeners.size, 0);
  assert.equal(f.cleanups.size, 0);
  assert.equal(await f.confirmPageNavigation("/shop"), true);
  assert.equal(f.prompts, 0);
});
test("N4 custom guards cancel navigation and unregister on page cleanup", async () => {
  const f = fixture();
  const unregister = f.addNavigationGuard(() => false);
  assert.equal(await f.confirmPageNavigation("/app"), false);
  unregister();
  unregister();
  assert.equal(await f.confirmPageNavigation("/app"), true);
});
