"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
module.exports = async function editorBranches({ directory, owner, pageFor }) {
  const service = require("../../services/codeEditor");
  const name = "sample.txt";
  const value = ["Hello", ...Array.from({ length: 12 }, (_, i) => String(i)), "World"].join("\n");
  await service.create(owner, { path: name });
  await service.save(owner, { ...(await service.read(owner, name)), content: value });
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
    await click("[data-editor-branches] summary");
    await click("[data-editor-branch-create]");
    await page.waitForSelector(".swal2-input", { visible: true });
    await page.$eval(".swal2-input", e => {
      e.value = "feature/isolated";
      e.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await confirm();
    const selector = '[data-editor-switch]:not([data-editor-switch="main"])';
    await page.waitForSelector(selector);
    const branch = await page.$eval(selector, e => e.dataset.editorSwitch);
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), click(selector)]);
    await page.waitForSelector('[data-editor-switch="' + branch + '"][aria-current="page"]');
    await idle();
    await click('[data-editor-path="sample.txt"]');
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getValue().startsWith("Hello"));
    await idle();
    await page.evaluate(() => monaco.editor.getEditors()[0].setValue("private branch"));
    await click('[data-editor-action="save"]:enabled');
    await idle();
    assert.equal((await service.read(owner, name)).content, value);
    const policy = require("../../services/adminEditorPolicy");
    const privateFile = await policy.run({ role: "admin" }, () =>
      service.withBranch(owner, branch, () => service.read(owner, name))
    );
    assert.equal(privateFile.content, "private branch");
    await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded" }),
      click('[data-editor-switch="main"]')
    ]);
    await idle();
    await click('[data-editor-path="sample.txt"]');
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getValue().startsWith("Hello"));
    await idle();
    const file = await service.read(owner, name);
    await page.evaluate(file => {
      const original = window.fetch.bind(window);
      const reply = data =>
        Promise.resolve(
          new Response(JSON.stringify({ success: true, data }), { headers: { "Content-Type": "application/json" } })
        );
      const files = ["sample.txt", "other.txt", "old.txt", "new.txt"].map(path => ({ path, action: "modified" }));
      const shared = {
        files,
        revision: "d".repeat(64),
        baseSha: "c".repeat(40),
        runtimeSha: "e".repeat(40),
        renames: [["old.txt", "new.txt"]],
        canSelect: true
      };
      window.testPush = [];
      window.fetch = (url, options = {}) => {
        const path = new URL(url, location.href).pathname;
        if (path.endsWith("/code-editor/changes")) return reply(shared);
        if (path.endsWith("/code-editor/changes/selection")) {
          const { selected } = JSON.parse(options.body);
          return reply({
            ...shared,
            revision: "f".repeat(64),
            files: files.filter(f => selected.includes(f.path)),
            selected
          });
        }
        if (path.endsWith("/code-editor/publication/target"))
          return reply({ repository: "test-owner/example", branch: "main" });
        if (path.endsWith("/code-editor/publish")) {
          window.testPush.push(JSON.parse(options.body));
          return reply({ id: "b".repeat(24), status: "review_required", mode: "push" });
        }
        if (path.endsWith("/code-editor/git/blame"))
          return reply({
            sha: shared.baseSha,
            revision: file.revision,
            lines: [{ author: "Tester", date: "2025-01-01", number: 3, sha: "e".repeat(40) }]
          });
        if (path.endsWith("/operations/source"))
          return reply({ branches: { data: { items: [] } }, local: { config: {} } });
        if (path.endsWith("/operations/hosts")) return reply({ items: [] });
        if (path.endsWith("/source/compare"))
          return reply({
            path: file.path,
            ours: file,
            base: file.content,
            merged: file.content,
            theirs: file.content.replace("Hello", "First").replace("World", "Last"),
            comparisonSha: shared.baseSha
          });
        return original(url, options);
      };
    }, file);
    await click('[data-editor-action="changes"]:enabled');
    await idle();
    await click('[data-editor-publish-file="other.txt"]');
    await click('[data-editor-publish-file="new.txt"]');
    assert.equal(await page.$eval('[data-editor-publish-file="old.txt"]', el => el.checked), false);
    await click('[data-editor-action="publish"]:enabled');
    await page.waitForSelector("#code-editor-commit-message");
    assert.equal((await page.$$(".swal2-html-container details")).length, 1);
    await page.type("#code-editor-commit-message", "One file only");
    await confirm();
    assert.deepEqual(await page.evaluate(() => window.testPush.map(body => body.selected)), [[name]]);
    await click('[data-editor-action="blame"]:enabled');
    await click('[data-editor-blame="3"]');
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getPosition().lineNumber === 3);
    await idle();
    await click("[data-editor-source] summary");
    await page.waitForSelector("[data-editor-compare-path]");
    await page.$eval("[data-editor-compare-path]", el => {
      el.value = "sample.txt";
      el.parentElement.parentElement.querySelector("button").click();
    });
    await page.waitForFunction(() => document.querySelectorAll("[data-editor-hunk]").length === 2);
    await click("[data-editor-hunk]");
    await page.waitForFunction(() =>
      monaco.editor.getDiffEditors()[0].getModel().modified.getValue().startsWith("First")
    );
    assert.equal(
      await page.evaluate(() => monaco.editor.getDiffEditors()[0].getModel().modified.getValue()),
      value.replace("Hello", "First")
    );
    assert.equal((await service.read(owner, name)).content, value);
  } finally {
    await context.close();
    for (const root of ["", ".workspace", ".branches"])
      await fs.rm(path.join(directory, root, owner), { force: true, recursive: true });
  }
};
