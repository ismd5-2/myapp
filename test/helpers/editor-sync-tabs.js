"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");

module.exports = async function editorSyncTabs({ directory, owner, pageFor }) {
  const service = require("../../services/codeEditor");
  const source = await fs.mkdtemp(path.join(directory, "sync-source-"));
  const names = ["alpha.js", "deleted.js", "late.js", "draft.js", "sibling.js"];
  for (const name of names) await fs.writeFile(path.join(source, name), "// old");
  await service.sync(owner, source);
  for (const name of names.slice(0, -1)) {
    await service.save(owner, { ...(await service.read(owner, name)), content: "// draft" });
    if (name === "deleted.js") await fs.unlink(path.join(source, name));
    else await fs.writeFile(path.join(source, name), "// deployed");
  }
  const sync = await service.sync(owner, source);
  assert.equal(sync.conflicts.length, 4);
  const original = service.resolveSync;
  const pending = Promise.withResolvers();
  const committed = Promise.withResolvers();
  const calls = [];
  service.resolveSync = async (id, input) => {
    calls.push(input.path);
    const reply = await original(id, input, source);
    if (input.path === "late.js") {
      committed.resolve();
      await pending.promise;
    }
    return reply;
  };
  const { page, context } = await pageFor(0);
  try {
    await page.waitForFunction(() => window.monaco?.editor.getEditors().length === 1);
    const idle = () => page.waitForSelector('[data-editor-action="refresh"]:enabled');
    const resolveFile = async (file, cancel = false) => {
      await page.evaluate(name => {
        const button = [...document.querySelectorAll("[data-code-editor] button")].find(
          b => b.textContent === "Use deployed" && b.parentElement.querySelector("span")?.textContent === name
        );
        if (!button) throw Error("Missing conflict action " + name);
        button.click();
      }, file);
      await page.waitForSelector(".swal2-popup.swal2-show", { visible: true });
      await page.$eval(cancel ? ".swal2-cancel" : ".swal2-confirm", e => e.click());
      if (file !== "late.js") await idle();
    };
    const open = async file => {
      await idle();
      await page.$eval('[data-editor-path="' + file + '"]', e => e.click());
      await page.waitForFunction(file => monaco.editor.getEditors()[0].getModel()?.uri.path === "/" + file, {}, file);
      await idle();
    };
    const state = () =>
      page.evaluate(() => {
        const editor = monaco.editor.getEditors()[0];
        return {
          active: editor.getModel()?.uri.path,
          value: editor.getValue(),
          column: editor.getPosition()?.column,
          tabs: [...document.querySelectorAll("[data-editor-file-tabs] a")].map(item => item.title)
        };
      });
    await page.waitForFunction(
      () => [...document.querySelectorAll("button")].filter(b => b.textContent === "Use deployed").length === 4
    );
    for (const name of names) await open(name);
    await page.evaluate(() => {
      const editor = monaco.editor.getEditors()[0];
      editor.setPosition({ lineNumber: 1, column: 7 });
      editor.trigger("keyboard", "type", { text: " changed" });
      editor.pushUndoStop();
    });
    const before = await state();
    assert.deepEqual(before.tabs, names);
    await resolveFile("alpha.js", true);
    assert.deepEqual(calls, []);
    await resolveFile("alpha.js");
    assert.deepEqual(await state(), before);
    assert.equal(
      await page.evaluate(() =>
        monaco.editor
          .getModels()
          .find(m => m.uri.path === "/alpha.js")
          .getValue()
      ),
      "// deployed"
    );
    await resolveFile("deleted.js");
    assert.deepEqual(await state(), { ...before, tabs: names.filter(n => n !== "deleted.js") });
    await page.evaluate(() => monaco.editor.getEditors()[0].trigger("keyboard", "undo"));
    assert.equal((await state()).value, "// old");
    await open("late.js");
    await resolveFile("late.js");
    await committed.promise;
    await page.evaluate(() => monaco.editor.getEditors()[0].setValue("// typed in flight"));
    pending.resolve();
    await idle();
    assert.equal((await state()).value, "// typed in flight");
    assert.equal((await service.read(owner, "late.js")).content, "// deployed");
    await page.waitForSelector("[data-editor-diff-close]", { visible: true });
    await page.$eval("[data-editor-diff-close]", e => e.click());
    await open("draft.js");
    await page.evaluate(() => monaco.editor.getEditors()[0].setValue("// local"));
    await page.evaluate(() =>
      [...document.querySelectorAll("button")].find(b => b.textContent === "Use deployed").click()
    );
    await page.waitForSelector("[data-editor-diff-close]", { visible: true });
    assert.equal((await state()).value, "// local");
    assert.deepEqual(calls, ["alpha.js", "deleted.js", "late.js"]);
  } finally {
    pending.resolve();
    service.resolveSync = original;
    await context.close();
    await fs.rm(source, { recursive: true, force: true });
    await fs.rm(path.join(directory, owner), { recursive: true, force: true });
  }
};
