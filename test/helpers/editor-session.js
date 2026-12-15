"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");

module.exports = async function editorSession({ directory, owner, pageFor, api }) {
  const service = require("../../services/codeEditor");
  const file = "recovery.txt",
    second = "other.txt";
  const initial = Array.from({ length: 250 }, (_, i) => "line " + (i + 1)).join("\n");
  const unsaved = "Nội dung chưa lưu riêng tư\n" + initial;
  for (const name of [file, second]) {
    await service.create(owner, { path: name });
    await service.save(owner, { ...(await service.read(owner, name)), content: initial });
  }
  const { page, context } = await pageFor(0);
  try {
    const ready = state => page.waitForSelector('[data-editor-session="' + state + '"]', { timeout: 18000 });
    await ready("ready");
    for (const name of [second, file]) {
      await page.waitForSelector('[data-editor-action="refresh"]:enabled');
      await page.$eval('[data-editor-path="' + name + '"]', e => e.click());
      await page.waitForFunction(name => monaco.editor.getEditors()[0].getModel()?.uri.path === "/" + name, {}, name);
    }
    const edit = value =>
      page.evaluate(value => {
        const ed = monaco.editor.getEditors()[0];
        ed.setValue(value);
        ed.setPosition({ lineNumber: 102, column: 5 });
        ed.setScrollTop(1580);
      }, value);
    await edit(unsaved);
    await ready("protected");
    const before = await api(page, "/session", null, "GET");
    assert.equal(before.json.data.count, 2);
    assert.equal(before.json.data.dirty, 1);
    assert.equal(JSON.stringify(before.json).includes("chưa lưu"), false);
    await page.setOfflineMode(true);
    await ready("offline");
    await edit(unsaved + " offline");
    assert.equal((await service.read(owner, file)).content, initial);
    // Connectivity can return before the first request can reach the server.
    await page.evaluate(() => {
      const fetch = window.fetch;
      window.fetch = (...args) => {
        if (String(args[0]?.url || args[0]).endsWith("/code-editor/session")) {
          window.fetch = fetch;
          return Promise.reject(new TypeError("temporary network outage"));
        }
        return fetch(...args);
      };
    });
    await page.setOfflineMode(false);
    await ready("protected");
    const online = await api(page, "/session", null, "GET");
    assert.notEqual(online.json.data.revision, before.json.data.revision);
    const savedView = await page.evaluate(() => monaco.editor.getEditors()[0].getScrollTop());
    assert.equal(
      await page.evaluate(() =>
        [...Object.values(localStorage), ...Object.values(sessionStorage)].some(value =>
          String(value).includes("Nội dung chưa lưu riêng tư")
        )
      ),
      false
    );
    await service.save(owner, { ...(await service.read(owner, file)), content: "newer draft" });
    page.once("dialog", dialog => dialog.accept());
    await page.reload({ waitUntil: "domcontentloaded" });
    await ready("pending");
    assert.equal(await page.evaluate(() => monaco.editor.getEditors()[0].getModel()), null);
    await page.$eval('[data-editor-action="session_restore"]', el => el.click());
    await page.waitForSelector(".swal2-html-container details");
    await page.$eval(".swal2-html-container summary", el => el.click());
    await page.waitForFunction(() => monaco.editor.getDiffEditors().length === 1);
    const diff = await page.evaluate(() => {
      const view = monaco.editor.getDiffEditors()[0].getModel();
      return [view.original.getValue(), view.modified.getValue()];
    });
    assert.deepEqual(diff, ["newer draft", unsaved + " offline"]);
    await page.$eval(".swal2-confirm", el => el.click());
    await page.waitForFunction(value => monaco.editor.getEditors()[0].getValue() === value, {}, unsaved + " offline");
    const restored = await page.evaluate(() => {
      const ed = monaco.editor.getEditors()[0];
      return {
        position: ed.getPosition(),
        scroll: ed.getScrollTop(),
        tabs: document.querySelectorAll("[data-editor-file-tabs] [role=tab]").length
      };
    });
    assert.equal(restored.tabs, 2);
    assert.equal(restored.position.lineNumber, 102);
    assert.equal(restored.position.column, 5);
    assert.equal(restored.scroll, savedView);
    assert.equal((await service.read(owner, file)).content, "newer draft");
    await ready("protected");
  } finally {
    await context.close();
    await fs.rm(path.join(directory, owner), { recursive: true, force: true });
    await fs.rm(path.join(directory, ".workspace", owner), { recursive: true, force: true });
  }
};
