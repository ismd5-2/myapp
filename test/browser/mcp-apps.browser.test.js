"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const apps = require("../../services/mcp/apps");
test(
  "MCP Apps negotiate with a sandboxed host, reject sibling messages and filter locally on mobile and desktop",
  { timeout: 90000, skip: !process.env.PASSKEY_BROWSER_BIN && "set PASSKEY_BROWSER_BIN" },
  async () => {
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      const page = await browser.newPage();
      const errors = [],
        network = [];
      page.on("pageerror", e => errors.push(e.message));
      page.on("request", r => {
        if (/^https?:/.test(r.url())) network.push(r.url());
      });
      await page.setContent(
        '<style>body{margin:0}iframe{border:0;width:100%;height:660px}</style><iframe sandbox="allow-scripts"></iframe><iframe hidden></iframe>'
      );
      await page.evaluate(() => {
        window.ready = 0;
        window.addEventListener("message", e => {
          if (e.source !== frames[0]) return;
          if (e.data.method === "ui/initialize")
            e.source.postMessage(
              {
                jsonrpc: "2.0",
                id: e.data.id,
                result: {
                  protocolVersion: e.data.params.protocolVersion,
                  hostContext: { locale: "en-US", theme: "dark" }
                }
              },
              "*"
            );
          if (e.data.method === "ui/notifications/initialized") window.ready++;
        });
      });
      let expected = 0;
      for (const [name, keys] of Object.entries(apps.views)) {
        await page.evaluate(html => {
          document.querySelector("iframe").srcdoc = html;
        }, apps.html(name));
        await page.waitForFunction(n => window.ready === n, {}, ++expected);
        const frame = await (await page.$("iframe")).contentFrame();
        await frame.waitForSelector('html[lang="en"]');
        const row = { [keys[0]]: "<img src=x onerror=alert(1)>", [keys[1]]: 42 };
        const structuredContent = name === "system_metrics" ? { items: [row] } : row;
        const packet = { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent } };
        await page.evaluate(p => frames[0].postMessage(p, "*"), packet);
        await frame.waitForFunction(() => document.querySelectorAll("article").length === 2);
        assert.equal(await frame.$("img"), null);
        const sibling = await (await page.$("iframe[hidden]")).contentFrame();
        await sibling.evaluate(() =>
          parent.frames[0].postMessage(
            { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { isError: true } },
            "*"
          )
        );
        for (const width of [390, 1280]) {
          await page.setViewport({ width, height: 800 });
          assert.equal(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        }
        await frame.type("input", "42");
        await frame.waitForFunction(() => document.querySelectorAll("article").length === 1);
        assert.equal(await frame.$eval("strong", node => node.textContent), "42");
        await page.evaluate(() =>
          frames[0].postMessage(
            {
              jsonrpc: "2.0",
              method: "ui/notifications/host-context-changed",
              params: { locale: "vi-VN", theme: "light" }
            },
            "*"
          )
        );
        await frame.waitForSelector('html[lang="vi"]');
        await page.evaluate(() =>
          frames[0].postMessage({ jsonrpc: "2.0", id: 9, method: "ui/resource-teardown" }, "*")
        );
        await frame.waitForFunction(() => !document.querySelector("article"));
      }
      assert.deepEqual(network, []);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);
