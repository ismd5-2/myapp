"use strict";
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  http = require("node:http"),
  puppeteer = require("puppeteer-core");
test("composite tabs honor keyboard navigation and ignore stale loads", { timeout: 30000 }, async () => {
  const server = http.createServer((req, res) => {
    if (req.url.endsWith("slow.js")) {
      res.setHeader("Content-Type", "text/javascript");
      return setTimeout(
        () => res.end('window.Slow = { init: root => root.querySelector("[data-addon-mount]").textContent = "slow" };'),
        500
      );
    }
    if (req.url.endsWith("fast.js")) {
      res.setHeader("Content-Type", "text/javascript");
      return res.end('window.Fast = { init: root => root.querySelector("[data-addon-mount]").textContent = "fast" };');
    }
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><section data-addon-page="test" data-lang="en"><div data-addon-mount></div></section>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    const page = modalEditorInteractions(await browser.newPage()),
      errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("http://127.0.0.1:" + server.address().port);
    await page.evaluate(() => {
      window.App = { unmountAddon: () => {}, ui: { unmount: () => {} } };
    });
    await page.addScriptTag({
      content: fs.readFileSync(path.join(__dirname, "../../examples/addons/_shared/assets/composite-ui.js"), "utf8")
    });
    await page.evaluate(() =>
      CompositeUtility.init(document.querySelector('[data-addon-page="test"]'), {
        id: "test",
        tools: [
          { id: "slow", name: ["Slow", "Slow"], assets: ["slow.js"], global: "Slow" },
          { id: "fast", name: ["Fast", "Fast"], assets: ["fast.js"], global: "Fast" }
        ]
      })
    );
    await page.$eval('[role="tab"]', tab => tab.focus());
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Fast");
    await page.keyboard.press("Space");
    await page.waitForFunction(() => document.querySelector("[data-composite-host]")?.textContent === "fast");
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 650)));
    assert.equal(await page.$eval("[data-composite-host]", host => host.textContent), "fast");
    assert.deepEqual(await page.$$eval('[role="tab"]', tabs => tabs.map(tab => tab.getAttribute("aria-selected"))), [
      "false",
      "true"
    ]);
    assert.equal(
      await page.$eval('[role="tab"][aria-selected="true"]', tab =>
        document.getElementById(tab.getAttribute("aria-controls")).getAttribute("role")
      ),
      "tabpanel"
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
