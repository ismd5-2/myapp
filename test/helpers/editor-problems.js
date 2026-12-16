"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
module.exports = async function editorProblems({ directory, owner, pageFor }) {
  const editor = require("../../services/codeEditor");
  const name = "error.js",
    content = "const a = 1;\nconst b = ;";
  await editor.create(owner, { path: name });
  await editor.save(owner, { ...(await editor.read(owner, name)), content });
  const { context, page } = await pageFor(0);
  try {
    const click = async selector => {
      await page.waitForSelector(selector);
      await page.$eval(selector, e => e.click());
    };
    await page.waitForSelector('[data-editor-action="refresh"]:enabled');
    await click("[data-editor-problems] summary");
    await click('[data-editor-problems-action="problem_scan"]');
    const row = '[data-editor-problem="error.js"]';
    await page.waitForSelector(row);
    assert.equal(await page.evaluate(() => monaco.editor.getEditors()[0].getModel()), null);
    await page.$eval('[data-editor-problem-filter="path"]', el => {
      el.value = "missing";
      el.dispatchEvent(new Event("input"));
    });
    assert.equal(await page.$(row), null);
    await page.$eval('[data-editor-problem-filter="path"]', el => {
      el.value = "err";
      el.dispatchEvent(new Event("input"));
    });
    await page.$eval('[data-editor-problem-filter="source"]', el => {
      el.value = "syntax";
      el.dispatchEvent(new Event("change"));
    });
    await click(row);
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getPosition()?.lineNumber === 2);
    const positions = await page.evaluate(() => monaco.editor.getEditors()[0].getPosition());
    assert.ok(positions.column > 1);
    await page.waitForSelector('[data-editor-action="refresh"]:enabled');
    await page.evaluate(() => monaco.editor.getEditors()[0].setValue("const fixed = 1;"));
    await page.waitForSelector(row + '[data-editor-stale="1"]');
    await click(row);
    await page.waitForFunction(() => monaco.editor.getDiffEditors().length === 1);
    assert.deepEqual(
      await page.evaluate(() => {
        const { original, modified } = monaco.editor.getDiffEditors()[0].getModel();
        return [original.getValue(), modified.getValue()];
      }),
      [content, "const fixed = 1;"]
    );
    assert.equal((await editor.read(owner, name)).content, content);
  } finally {
    await context.close();
    await fs.rm(path.join(directory, owner), { force: true, recursive: true });
    await fs.rm(path.join(directory, ".workspace", owner), { force: true, recursive: true });
  }
};
