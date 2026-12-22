"use strict";
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  puppeteer = require("puppeteer-core");
test("client addons ignore detached roots and late file reads", { timeout: 30000 }, async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    const page = modalEditorInteractions(await browser.newPage());
    await page.setContent("<!doctype html><main></main>");
    await page.evaluate(() => {
      window.notices = [];
      window.App = {
        actionNotice: (...args) => notices.push(args[1]),
        clearActionNotice: () => {},
        actionMenu: () => document.createElement("div")
      };
    });
    for (const name of ["security-client-tools", "client-internet-tools"]) {
      await page.addScriptTag({
        content: fs.readFileSync(path.join(__dirname, "../../examples/addons/_shared/assets/" + name + ".js"), "utf8")
      });
    }
    const result = await page.evaluate(async () => {
      const makeRoot = () => {
        const root = document.createElement("section");
        root.dataset.lang = "en";
        root.innerHTML = "<div data-addon-mount></div>";
        return root;
      };
      const detached = makeRoot();
      SecurityClientTools.init(detached, "hash-generator");
      ClientInternetTools.init(detached, "base64-tools");
      const ignored = detached.querySelector("[data-addon-mount]").childNodes.length === 0;
      const root = makeRoot();
      document.querySelector("main").append(root);
      ClientInternetTools.init(root, "base64-tools");
      const input = root.querySelector('input[type="file"]');
      const read = Promise.withResolvers();
      let started = false;
      const file = {
        size: 3,
        arrayBuffer() {
          started = true;
          return read.promise;
        }
      };
      Object.defineProperty(input, "files", { configurable: true, value: [file] });
      input.dispatchEvent(new Event("change"));
      root.remove();
      if (!started) throw new Error("late read fixture was never consumed");
      read.resolve(new Uint8Array([1, 2, 3]).buffer);
      await read.promise;
      // Observe the next frame after the read continuation has run.
      await new Promise(resolve => requestAnimationFrame(resolve));
      return { ignored, notices: notices.length, output: root.querySelector("textarea[readonly]").value };
    });
    assert.deepEqual(result, { ignored: true, notices: 0, output: "" });
  } finally {
    await browser.close();
  }
});
