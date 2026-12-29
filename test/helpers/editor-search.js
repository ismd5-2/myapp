"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
module.exports = async function editorSearch({ directory, owner, pageFor }) {
  const service = require("../../services/codeEditor");
  const files = { "a.txt": "Logo alpha ALPHA Alpha", "b.txt": "Other ALPHA", "guard.txt": "other" };
  for (const [name, content] of Object.entries(files)) {
    await service.create(owner, { path: name });
    await service.save(owner, { ...(await service.read(owner, name)), content });
  }
  const { context, page } = await pageFor(0);
  try {
    const action = async key => {
      const selector = '[data-editor-action="' + key + '"]:enabled';
      await page.waitForSelector(selector);
      await page.$eval(selector, e => e.click());
    };
    await page.waitForFunction(() => window.monaco?.editor.getEditors().length === 1);
    await page.$eval("[data-editor-file-search]", query => {
      const mode = query.form.querySelector("select");
      mode.value = "content";
      mode.dispatchEvent(new Event("change", { bubbles: true }));
      query.value = "Alpha";
    });
    await page.waitForSelector('[data-editor-action="replace_workspace"]', { visible: true });
    const search = async (count, files) => {
      await action("search");
      await page.waitForFunction(
        count => document.querySelectorAll("[data-editor-search-result]").length === count,
        {},
        count
      );
      assert.equal(
        await page.$eval("[data-editor-match-count]", el => el.textContent),
        "Matches (" + count + ") · Files (" + files + ")"
      );
    };
    const preview = async text => {
      await action("replace_workspace");
      await page.waitForSelector(".swal2-input", { visible: true });
      await page.$eval(
        ".swal2-input",
        (el, text) => {
          el.value = text;
          el.dispatchEvent(new Event("input", { bubbles: true }));
        },
        text
      );
      await page.$eval(".swal2-confirm", e => e.click());
      await page.waitForSelector(".swal2-html-container details");
      await page.$eval(".swal2-html-container summary", e => e.click());
      await page.waitForFunction(() => monaco.editor.getDiffEditors().length === 1);
      return page.evaluate(() => monaco.editor.getDiffEditors()[0].getModel().modified.getValue());
    };
    await search(4, 2);
    assert.equal(await preview("$&"), "Logo $& $& $&");
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      window.batchRequests = { apply: 0, receipt: 0 };
      window.fetch = async (...args) => {
        const url = String(args[0]?.url || args[0]);
        const response = await original(...args);
        if (url.includes("/batch/apply") && !window.batchRequests.apply++) {
          throw new TypeError("lost response");
        }
        if (url.includes("/batch?id=")) window.batchRequests.receipt++;
        return response;
      };
    });
    const confirm = async () => {
      await page.$eval(".swal2-confirm", e => e.click());
      await page.waitForSelector('[data-editor-action="search"]:enabled');
      await page.waitForFunction(() => monaco.editor.getDiffEditors().length === 0);
      await page.waitForSelector(".swal2-html-container details", { hidden: true });
    };
    await confirm();
    assert.deepEqual(await page.evaluate(() => window.batchRequests), { apply: 1, receipt: 1 });
    assert.equal((await service.read(owner, "a.txt")).content, "Logo $& $& $&");
    assert.equal((await service.read(owner, "b.txt")).content, "Other $&");
    await action("batch_undo");
    await page.waitForFunction(
      () =>
        window.Swal?.isVisible() &&
        window.Swal.getTitle()?.textContent === "Undo last batch" &&
        document.querySelector(".swal2-html-container details") &&
        !window.Swal.getConfirmButton()?.disabled
    );
    await confirm();
    for (const [name, content] of Object.entries(files))
      assert.equal((await service.read(owner, name)).content, content);
    assert.equal(await preview("change"), "Logo change change change");
    await service.save(owner, { ...(await service.read(owner, "b.txt")), content: "changed independently ALPHA" });
    await page.$eval(".swal2-confirm", e => e.click());
    await page.waitForSelector("[data-editor-conflicts]");
    assert.equal((await service.read(owner, "a.txt")).content, files["a.txt"]);
    assert.equal((await service.read(owner, "b.txt")).content, "changed independently ALPHA");
    await page.$eval(".swal2-cancel", e => e.click());
    await page.waitForSelector('[data-editor-action="search"]:enabled');
    await service.save(owner, { ...(await service.read(owner, "b.txt")), content: files["b.txt"] });
    await page.$eval("[data-editor-match-case]", e => e.click());
    await search(1, 1);
    assert.equal(await preview(""), "Logo alpha ALPHA ");
    await page.$eval(".swal2-confirm", e => e.click());
    await page.waitForSelector('[data-editor-action="search"]:enabled');
    assert.equal((await service.read(owner, "a.txt")).content, "Logo alpha ALPHA ");
    assert.equal((await service.read(owner, "b.txt")).content, files["b.txt"]);
    assert.equal((await service.read(owner, "guard.txt")).content, files["guard.txt"]);
    await page.waitForSelector(".swal2-container", { hidden: true });
    await page.evaluate(() => {
      document.querySelector("[data-editor-match-case]").click();
      document.querySelector("[data-editor-word]").click();
      document.querySelector("[data-editor-regex]").click();
      document.querySelector("[data-editor-file-search]").value = "Alph[aA]";
      const exclude = document.querySelector("[data-editor-exclude]");
      exclude.value = "b.txt";
      exclude.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await action("search");
    await page.waitForFunction(() => document.querySelectorAll("[data-editor-hit]").length === 2);
    await page.$eval("[data-editor-hit]", el => el.click());
    assert.equal(await page.$eval("[data-editor-search-all]", el => el.indeterminate), true);
    assert.equal(await preview("selected"), "Logo alpha selected ");
    await confirm();
    assert.equal((await service.read(owner, "a.txt")).content, "Logo alpha selected ");
    assert.equal((await service.read(owner, "b.txt")).content, files["b.txt"]);
    await page.evaluate(() => {
      const fetch = window.fetch;
      window.fetch = (...args) => {
        if (!String(args[0]?.url || args[0]).includes("/code-editor/search?")) return fetch(...args);
        return new Promise((resolve, reject) =>
          args[1].signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), {
            once: true
          })
        );
      };
    });
    await action("search");
    await page.waitForSelector("[data-editor-cancel-search]", { visible: true });
    await page.$eval("[data-editor-cancel-search]", el => el.click());
    await page.waitForSelector('[data-editor-action="search"]:enabled');
    assert.equal(await page.$("[data-editor-hit]"), null);
    await page.focus("[data-editor-file-search]");
    await page.keyboard.down("Control");
    await page.keyboard.press("p");
    await page.keyboard.up("Control");
    await page.waitForSelector('[data-editor-action="replace_workspace"]', { hidden: true });
    assert.equal(await page.$eval("[data-editor-file-search]", el => el.form.querySelector("select").value), "path");
  } finally {
    await context.close();
    await fs.rm(path.join(directory, owner), { recursive: true, force: true });
    await fs.rm(path.join(directory, ".workspace", owner), { recursive: true, force: true });
  }
};
