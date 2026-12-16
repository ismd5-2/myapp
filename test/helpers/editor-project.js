"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
module.exports = async function editorProject({ directory, owner, pageFor }) {
  const service = require("../../services/codeEditor");
  const text = 'import { first } from "./calc";\nfirst(4);\n';
  for (const file of ["calc.ts", "use.ts", "other.js", "third.tsx"]) {
    await service.create(owner, { path: file });
    await service.save(owner, {
      ...(await service.read(owner, file)),
      content: file === "calc.ts" ? "export function first(n: number) { return n; }\n" : text
    });
  }
  const { context, page } = await pageFor(0);
  try {
    page.setDefaultTimeout(12000);
    const idle = () => page.waitForSelector('[data-editor-action="refresh"]:enabled');
    const click = async selector => {
      await page.waitForSelector(selector);
      await page.$eval(selector, e => e.click());
    };
    const go = action => click('[data-project-action="' + action + '"]');
    await idle();
    await click('[data-editor-path="use.ts"]');
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getModel()?.uri.path === "/use.ts");
    await idle();
    await page.evaluate(() => monaco.editor.getEditors()[0].setPosition({ lineNumber: 2, column: 3 }));
    await click("[data-editor-project] summary");
    await go("suggest");
    await page.waitForSelector('[data-project-result="first"]');
    await idle();
    await go("references");
    await page.waitForFunction(() => document.querySelectorAll("[data-project-result]").length === 7);
    await idle();
    await go("definition");
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getModel()?.uri.path === "/calc.ts");
    assert.equal(await page.evaluate(() => monaco.editor.getEditors()[0].getPosition().column), 17);
    await idle();
    await go("rename");
    await page.waitForSelector(".swal2-input", { visible: true });
    await page.$eval(".swal2-input", el => {
      el.value = "multiply";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(".swal2-confirm");
    await page.waitForFunction(() => document.querySelectorAll(".swal2-html-container details").length === 4);
    assert.equal((await service.read(owner, "other.js")).content, text);
    await click(".swal2-confirm");
    await page.waitForSelector(".swal2-container", { hidden: true });
    await idle();
    assert.equal((await service.read(owner, "other.js")).content, text.replaceAll("first", "multiply"));
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getValue().includes("multiply"));
  } finally {
    await context.close();
    await fs.rm(path.join(directory, owner), { recursive: true, force: true });
    await fs.rm(path.join(directory, ".workspace", owner), { recursive: true, force: true });
  }
};
