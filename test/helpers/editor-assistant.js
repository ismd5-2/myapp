"use strict";
const assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path");
module.exports = async function editorAssistant({ directory, owner, pageFor, api }) {
  const editor = require("../../services/codeEditor");
  const provider = require("../../services/adminAssistantProvider");
  const Profile = require("../../models/AdminAssistantProfile");
  const Settings = require("../../models/AdminAssistantSettings");
  const Usage = require("../../models/AdminAssistantUsage");
  const text = "// local only\nconst x = 1;\nconst y = 2;\nconst z = 3;\n// other private text\n";
  const name = "services/helper.js";
  await editor.create(owner, { path: "services", directory: true });
  await editor.create(owner, { path: name });
  await editor.save(owner, { ...(await editor.read(owner, name)), content: text });
  const profile = await Profile.create({
    name: "Local test",
    authMode: "none",
    model: "sample",
    baseUrl: "https://example.invalid/v1",
    network: "trusted",
    protocol: "ollama",
    capabilities: { json: true },
    inputPrice: 1,
    outputPrice: 2
  });
  const settings = await Settings.create({ _id: "openai", defaultProfile: String(profile._id) });
  const original = provider.complete;
  const inputs = [];
  provider.complete = async (_profile, request) => {
    inputs.push(request.messages);
    return {
      content: JSON.stringify({ summary: "Review <i>only</i>", code: "const x = 10;\nconst y = 2;\nconst z = 30;" }),
      usage: { known: true, inputTokens: 18, outputTokens: 28 }
    };
  };
  const { context, page } = await pageFor(0);
  try {
    page.setDefaultTimeout(8500);
    const idle = () => page.waitForSelector('[data-editor-action="refresh"]:enabled');
    const click = async selector => {
      await page.waitForSelector(selector);
      await page.$eval(selector, el => el.click());
    };
    await idle();
    const review = {
      enabled: true,
      task: "optimize",
      path: name,
      revision: (await editor.read(owner, name)).revision,
      start: 0,
      end: 10
    };
    assert.equal((await api(page, "/assistant/review", review)).status, 409);
    await Profile.updateOne({ _id: profile._id }, { $set: { editorAllowed: true } });
    await click('[data-editor-expand="services"]');
    await click('[data-editor-path="services/helper.js"]');
    await page.waitForFunction(() => monaco.editor.getEditors()[0].getModel()?.uri.path === "/services/helper.js");
    await idle();
    await click("[data-editor-assistant] summary");
    await page.select("[data-editor-assistant] select", "optimize");
    const ask = async () => {
      await page.evaluate(() => monaco.editor.getEditors()[0].setSelection(new monaco.Range(2, 1, 4, 13)));
      await click('[data-editor-ai="review"]');
      await page.waitForSelector("[data-editor-ai-review]", { visible: true });
      const description = await page.$eval("[data-editor-ai-review]", node => node.textContent);
      assert.match(description, /example\.invalid/);
      assert.match(description, /USD/);
      assert.doesNotMatch(description, /local only|other private/);
    };
    await ask();
    assert.equal(inputs.length, 0);
    await click(".swal2-cancel");
    await page.waitForSelector(".swal2-container", { hidden: true });
    await idle();
    assert.equal(inputs.length, 0);
    await ask();
    await click(".swal2-confirm");
    await page.waitForSelector("[data-editor-ai-response]");
    assert.equal(inputs.length, 1);
    assert.deepEqual(inputs[0], [{ role: "user", content: "const x = 1;\nconst y = 2;\nconst z = 3;" }]);
    assert.equal(await page.$("[data-editor-ai-response] i"), null);
    await click('[data-editor-ai-hunk="1"]');
    await click(".swal2-confirm");
    await page.waitForSelector(".swal2-html-container details summary");
    assert.equal((await editor.read(owner, name)).content, text);
    await click(".swal2-confirm");
    await page.waitForSelector(".swal2-container", { hidden: true });
    await idle();
    assert.equal((await editor.read(owner, name)).content, text.replace("z = 3", "z = 30"));
    assert.equal((await Usage.findOne({ owner }).lean()).chargedTokens, 46);
  } finally {
    await context.close();
    provider.complete = original;
    await Profile.deleteOne({ _id: profile._id });
    await Settings.deleteOne({ _id: settings._id });
    await Usage.deleteMany({ owner });
    await fs.rm(path.join(directory, owner), { recursive: true, force: true });
    await fs.rm(path.join(directory, ".workspace", owner), { recursive: true, force: true });
  }
};
