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
      mode.dispatchEvent(new Event("change"));
      query.value = "Alpha";
    });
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
    assert.equal(await page.$eval(".swal2-confirm", el => el.getBoundingClientRect().width), 0);
    await page.$eval(".swal2-cancel", e => e.click());
    await page.waitForFunction(() => monaco.editor.getDiffEditors().length === 0);
    await page.$eval("[data-editor-match-case]", e => e.click());
    await search(1, 1);
    assert.equal(await preview(""), "Logo alpha ALPHA ");
    await page.$eval(".swal2-confirm", e => e.click());
    await page.waitForSelector('[data-editor-action="search"]:enabled');
    assert.equal((await service.read(owner, "a.txt")).content, "Logo alpha ALPHA ");
    assert.equal((await service.read(owner, "b.txt")).content, files["b.txt"]);
    assert.equal((await service.read(owner, "guard.txt")).content, files["guard.txt"]);
  } finally {
    await context.close();
    await fs.rm(path.join(directory, owner), { recursive: true, force: true });
  }
};
