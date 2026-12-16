"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
module.exports = async function editorCheckpoints({ directory, owner, pageFor }) {
  const service = require("../../services/codeEditor");
  const name = "baseline.txt";
  const save = async content => service.save(owner, { ...(await service.read(owner, name)), content });
  await service.create(owner, { path: name });
  await save("base");
  const { context, page } = await pageFor(0);
  try {
    const idle = () => page.waitForSelector('[data-editor-action="refresh"]:enabled');
    const click = async selector => {
      await page.waitForSelector(selector);
      await page.$eval(selector, e => e.click());
    };
    const confirm = async () => {
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await page.$eval(".swal2-confirm", e => e.click());
      await page.waitForSelector(".swal2-container", { hidden: true });
      await idle();
    };
    await idle();
    await click("[data-editor-checkpoints] summary");
    await click('[data-editor-checkpoint="create"]');
    await page.waitForSelector(".swal2-input", { visible: true });
    await page.$eval(".swal2-input", e => {
      e.value = "early";
      e.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await confirm();
    await page.waitForSelector('[data-editor-checkpoint="preview"]');
    await save("later");
    await service.create(owner, { path: "later.txt" });
    await click('[data-editor-path="baseline.txt"]');
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getValue() === "later");
    await idle();
    await click('[data-editor-checkpoint="preview"]');
    await page.waitForFunction(() => document.querySelectorAll(".swal2-html-container details").length === 2);
    assert.match(await page.$eval(".swal2-html-container", el => el.textContent), /later\.txt/);
    await click(".swal2-html-container summary");
    await page.waitForFunction(() => monaco.editor.getDiffEditors().length === 1);
    assert.equal(await page.evaluate(() => monaco.editor.getDiffEditors()[0].getModel().modified.getValue()), "base");
    await confirm();
    assert.equal((await service.read(owner, name)).content, "base");
    await assert.rejects(service.read(owner, "later.txt"), /missing/);
    await click('[data-editor-action="batch_undo"]');
    await page.waitForSelector(".swal2-html-container details");
    await confirm();
    assert.equal((await service.read(owner, name)).content, "later");
    assert.equal((await service.read(owner, "later.txt")).content, "");
    await click('[data-editor-action="history"]');
    await idle();
    await click("[data-editor-history-compare]");
    await page.waitForFunction(() => monaco.editor.getDiffEditors().length === 1);
    assert.deepEqual(
      await page.evaluate(() => {
        const { original, modified } = monaco.editor.getDiffEditors()[0].getModel();
        return [original.getValue(), modified.getValue()];
      }),
      ["later", "base"]
    );
  } finally {
    await context.close();
    await fs.rm(path.join(directory, owner), { force: true, recursive: true });
    await fs.rm(path.join(directory, ".workspace", owner), { force: true, recursive: true });
  }
};
