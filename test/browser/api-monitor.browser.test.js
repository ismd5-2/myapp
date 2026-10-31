"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const path = require("node:path");

test(
  "Admin API monitor Metronic view: realtime, responsive layout and endpoint controls",
  {
    timeout: 90000
  },
  async () => {
    const browser = await puppeteer.launch({
      executablePath: "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      const page = await browser.newPage();
      await page.goto("about:blank");
      const translations = require("../../locales/vi.json").api_monitor_ui;
      await page.evaluate(translations => {
        document.body.innerHTML = '<main id="panel"></main>';
        const handlers = {};
        window.__events = handlers;
        window.__writes = [];
        window.__watches = [];
        window.App = {
          t: key => translations[key.replace(/^api_monitor_ui\./, "")] || key,
          formatDateTime: value => String(value),
          toast: () => {},
          socket: {
            connected: true,
            emit(name, value) {
              window.__watches.push({ name, value });
            },
            on(name, fn) {
              handlers[name] = fn;
            },
            off(name) {
              delete handlers[name];
            }
          },
          async request(url, options) {
            if (url.endsWith("/overview"))
              return {
                data: {
                  settings: { record: false },
                  stats: { active: 0 },
                  routes: Array.from({ length: 70 }, (_, i) => ({
                    id: "GET /api/example/" + i,
                    method: "GET",
                    path: "/api/example/" + i,
                    source: "core",
                    protected: i === 0,
                    enabled: true
                  }))
                }
              };
            if (options?.method === "PATCH") {
              window.__writes.push({ url, body: options.body });
              return { data: options.body };
            }
            if (url.includes("/history")) return { data: { items: [], nextCursor: null } };
            throw new Error("unexpected request " + url);
          }
        };
        window.Swal = {
          async fire() {
            return { isConfirmed: true };
          }
        };
      }, translations);
      await page.addScriptTag({ path: path.resolve(__dirname, "../../public/js/api-monitor.js") });
      for (const width of [320, 390, 1280]) {
        await page.setViewport({ width, height: 760 });
        const info = await page.evaluate(async () => {
          const panel = document.getElementById("panel");
          const cleanup = await window.renderApiMonitor(panel, true, true, () => true);
          window.__cleanup = cleanup;
          return {
            stats: panel.textContent.includes("API đang bật"),
            nav: panel.querySelectorAll(".nav-link").length,
            switches: panel.querySelectorAll(".form-check-input").length
          };
        });
        assert.equal(info.stats, true);
        assert.equal(info.nav, 3);
        assert.equal(info.switches, 1);
        await page.evaluate(() => window.__cleanup());
        assert.equal(await page.evaluate(() => Object.keys(window.__events).length), 0, "socket cleanup");
        assert.deepEqual(await page.evaluate(() => window.__watches.slice(-2).map(e => e.value)), [true, false]);
      }
      await page.evaluate(async () => {
        const panel = document.getElementById("panel");
        window.__cleanup = await renderApiMonitor(panel, true, true, () => true);
        window.__events["api-monitor:start"]({ requestId: "abc", method: "GET", route: "/api/demo" });
        window.__events["api-monitor:finish"]({
          requestId: "abc",
          at: "2026-10-31T00:00:00Z",
          method: "GET",
          route: "/api/demo",
          url: "https://example.invalid/api/demo",
          statusCode: 200,
          success: true,
          durationMs: 22,
          source: { origin: "https://example.invalid" },
          actor: { id: "user001", name: "Test" },
          ip: "192.0.2.1",
          response: { data: { token: "[redacted]" } }
        });
      });
      assert.match(await page.$eval("#panel", el => el.textContent), /192\.0\.2\.1/);
      await page.evaluate(() => {
        const tabs = [...document.querySelectorAll("#panel .nav-link")];
        tabs.find(el => el.textContent.includes("Danh mục API")).click();
      });
      assert.equal(
        await page.$$eval("#panel tbody tr", rows => rows.length),
        50,
        "render only first 50 catalog routes"
      );
      await page.evaluate(() => {
        const buttons = [...document.querySelectorAll("#panel button")];
        buttons.find(button => button.textContent.includes("Tải thêm API")).click();
      });
      assert.equal(await page.$$eval("#panel tbody tr", rows => rows.length), 70);
      await page.evaluate(() => {
        const inputs = [...document.querySelectorAll("#panel tbody input[type=checkbox]")];
        inputs[1].click();
      });
      await page.waitForFunction(() => window.__writes.length > 0);
      const writes = await page.evaluate(() => window.__writes);
      assert.equal(writes[0].body.enabled, false);
      assert.match(writes[0].body.id, /^GET \/api\/example\//);
      await page.evaluate(() => window.__cleanup());
    } finally {
      await browser.close();
    }
  }
);
