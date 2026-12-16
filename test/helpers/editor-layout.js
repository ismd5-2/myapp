"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
module.exports = async function editorLayout({ directory, owner, pageFor }) {
  const service = require("../../services/codeEditor");
  const first = "split.txt",
    second = "beside.txt";
  const content = Array.from({ length: 240 }, (_, i) => "text " + i).join("\n");
  for (const file of [first, second]) {
    await service.create(owner, { path: file });
    await service.save(owner, { ...(await service.read(owner, file)), content });
  }
  const { page, context } = await pageFor(0);
  try {
    const count = n => page.waitForFunction(n => window.monaco?.editor.getEditors().length === n, {}, n);
    const control = async key => page.$eval('[data-editor-layout="' + key + '"]', el => el.click());
    const idle = () => page.waitForSelector('[data-editor-action="refresh"]:enabled');
    await count(1);
    await idle();
    await page.waitForSelector('[data-editor-path="split.txt"]');
    await page.$eval('[data-editor-path="split.txt"]', el => el.click());
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getModel()?.uri.path === "/split.txt");
    await idle();
    await control("vertical");
    await count(2);
    await page.waitForFunction(() =>
      document.querySelector('[data-editor-pane="secondary"][data-editor-focused="true"]')
    );
    await page.evaluate(() => {
      const [a, b] = monaco.editor.getEditors();
      b.pushUndoStop();
      b.executeEdits("typed", [{ range: new monaco.Range(1, 1, 1, 1), text: "Only once " }]);
      b.pushUndoStop();
      a.setScrollTop(0);
      b.setScrollTop(1680);
    });
    await page.waitForFunction(() => monaco.editor.getEditors()[1].getScrollTop() > 1000);
    assert.deepEqual(
      await page.evaluate(() => {
        const [a, b] = monaco.editor.getEditors();
        return [a.getModel() === b.getModel(), a.getValue() === b.getValue(), a.getScrollTop() !== b.getScrollTop()];
      }),
      [true, true, true]
    );
    const history = (await service.history(owner, first)).length;
    const saved = page.waitForResponse(r => r.url().endsWith("/code-editor/save") && r.status() === 200);
    await page.keyboard.down("Control");
    await page.keyboard.press("s");
    await page.keyboard.up("Control");
    await saved;
    await idle();
    assert.equal((await service.history(owner, first)).length, history + 1);
    assert.equal((await service.read(owner, first)).content, "Only once " + content);
    await page.evaluate(() => monaco.editor.getEditors()[0].getModel().undo());
    assert.equal(await page.evaluate(() => monaco.editor.getEditors()[1].getValue()), content);
    await page.evaluate(() => monaco.editor.getEditors()[1].getModel().redo());
    await page.$eval('[data-editor-path="beside.txt"]', e => e.click());
    await page.waitForFunction(() => monaco.editor.getEditors()[1].getModel()?.uri.path === "/beside.txt");
    assert.equal(await page.evaluate(() => monaco.editor.getEditors()[0].getModel().uri.path), "/split.txt");
    await page.$eval('[data-editor-file-tabs] [role="tab"][aria-selected="true"]', el => {
      el.focus();
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, shiftKey: true, bubbles: true }));
    });
    const order = () => page.$$eval('[data-editor-file-tabs] [role="tab"]', links => links.map(link => link.title));
    assert.deepEqual(await order(), [second, first]);
    await page.evaluate(() => {
      const [a, b] = document.querySelectorAll('[data-editor-file-tabs] [role="tab"]');
      const dataTransfer = new DataTransfer();
      a.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
      b.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
    });
    assert.deepEqual(await order(), [first, second]);
    await control("horizontal");
    await page.focus('[data-editor-resize="split"]');
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.$eval('[data-editor-resize="split"]', e => e.getAttribute("aria-valuenow")), "55");
    await control("fullscreen");
    await page.waitForSelector('[data-editor-fullscreen="true"]');
    await page.keyboard.press("Escape");
    await page.waitForSelector('[data-editor-fullscreen="false"]');
    await count(2);
    await page.setViewport({ width: 390, height: 780 });
    await count(1);
    assert.equal(await page.evaluate(() => monaco.editor.getEditors()[0].getModel()?.uri.path), "/beside.txt");
    await page.setViewport({ width: 1280, height: 900 });
    await count(2);
    await page.waitForSelector('[data-editor-split="horizontal"]');
    const files = () => page.evaluate(() => monaco.editor.getEditors().map(p => p.getModel()?.uri.path));
    assert.deepEqual(await files(), ["/split.txt", "/beside.txt"]);
    await control("single");
    await count(1);
    await control("vertical");
    await count(2);
    await page.$eval('[data-editor-path="split.txt"]', el => el.click());
    await page.waitForFunction(() => monaco.editor.getEditors()[1].getModel()?.uri.path === "/split.txt");
    await page.waitForSelector('[data-editor-session="protected"]');
    await page.reload({ waitUntil: "domcontentloaded" });
    await count(2);
    await page.waitForSelector('[data-editor-split="vertical"]');
    await page.waitForSelector('[data-editor-session="pending"]');
    await page.$eval('[data-editor-action="session_restore"]', el => el.click());
    await page.waitForSelector(".swal2-confirm", { visible: true });
    await page.click(".swal2-confirm");
    await page.waitForFunction(() => monaco.editor.getEditors()[1].getModel()?.uri.path === "/split.txt");
    await page.waitForSelector('[data-editor-session="protected"]');
    assert.deepEqual(await files(), ["/beside.txt", "/split.txt"]);
  } finally {
    await context.close();
    await fs.rm(path.join(directory, owner), { recursive: true, force: true });
    await fs.rm(path.join(directory, ".workspace", owner), { recursive: true, force: true });
  }
};
