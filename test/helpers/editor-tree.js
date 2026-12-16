"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
module.exports = async function editorTree({ directory, owner, pageFor, api }) {
  const editor = require("../../services/codeEditor");
  const name = "src/tree.txt";
  await editor.create(owner, { path: "src", directory: true });
  await editor.create(owner, { path: "src/deeper", directory: true });
  await editor.create(owner, { path: name });
  await editor.save(owner, { ...(await editor.read(owner, name)), content: "cây thư mục" });
  const { page, context } = await pageFor(0);
  try {
    const idle = () => page.waitForSelector('[data-editor-action="refresh"]:enabled');
    const expanded = '[data-editor-expand="src"]',
      file = '[data-editor-path="src/tree.txt"]';
    await page.waitForSelector(expanded);
    await idle();
    assert.equal(await page.$(file), null);
    const reads = [];
    page.on("request", req => {
      const url = new URL(req.url());
      if (url.pathname.endsWith("/code-editor") && url.searchParams.has("path"))
        reads.push(url.searchParams.get("path"));
    });
    for (let i = 0; i < 3; i++) {
      await page.$eval(expanded, e => e.click());
      await page.waitForSelector(file, { visible: i !== 1, hidden: i === 1 });
      await idle();
    }
    assert.deepEqual(reads, ["src"]);
    await page.$eval(file, e => e.click());
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getValue() === "cây thư mục");
    await idle();
    const action = async label => {
      await page.$eval(file, e => e.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
      await page.waitForSelector(file + " + .dropdown .dropdown-menu.show");
      await page.$eval(
        file,
        (e, s) =>
          [...e.parentElement.querySelectorAll(".dropdown-item")].find(el => el.textContent.trim() === s).click(),
        label
      );
    };
    await action("Pin file");
    await page.waitForFunction(() => document.querySelectorAll('[data-editor-shortcut="src/tree.txt"]').length === 2);
    await idle();
    assert.deepEqual((await api(page, "/library", null, "GET")).json.data.pinned, [name]);
    await action("Delete");
    await page.waitForSelector(".swal2-confirm", { visible: true });
    await page.click(".swal2-confirm");
    const bin = '[data-editor-trash="src/tree.txt"]';
    await page.waitForSelector(bin);
    await idle();
    await page.waitForSelector(".swal2-container", { hidden: true });
    await page.$eval(bin, e => e.click());
    await page.waitForSelector(".swal2-input", { visible: true });
    await page.$eval(".swal2-input", e => {
      e.value = "src/restored.txt";
      e.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.click(".swal2-confirm");
    await page.waitForSelector(bin, { hidden: true });
    await idle();
    assert.equal((await editor.read(owner, "src/restored.txt")).content, "cây thư mục");
  } finally {
    await context.close();
    await fs.rm(path.join(directory, owner), { recursive: true, force: true });
    await fs.rm(path.join(directory, ".workspace", owner), { recursive: true, force: true });
  }
};
