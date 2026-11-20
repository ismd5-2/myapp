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
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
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
        window.__copied = [];
        window.__pagers = [];
        window.__scrollProgress = 0;
        window.__overviewFetches = 0;
        window.__routes = Array.from({ length: 70 }, (_, i) => ({
          id: "GET /api/example/" + i,
          method: "GET",
          path: "/api/example/" + i,
          source: "core",
          protected: i === 0,
          enabled: true
        }));
        window.App = {
          t: key => translations[key.replace(/^api_monitor_ui\./, "")] || key,
          formatDateTime: value => String(value),
          toast: () => {},
          async copyText(value, options) {
            if (!options.isActive()) return false;
            window.__copied.push(typeof value === "function" ? value() : value);
            return true;
          },
          infiniteTable(options) {
            const pager = {
              threshold: options.threshold,
              destroyed: false,
              check() {
                if (!this.destroyed && window.__scrollProgress >= options.threshold && options.hasMore())
                  options.loadMore();
              },
              destroy() {
                this.destroyed = true;
              }
            };
            window.__pagers.push(pager);
            return pager;
          },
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
            if (url.endsWith("/overview")) {
              window.__overviewFetches++;
              return {
                data: {
                  settings: { record: false },
                  stats: { active: 0 },
                  routes: window.__routes.map(r => ({ ...r }))
                }
              };
            }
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
      await page.addScriptTag({ path: path.resolve(__dirname, "../../admin-assets/js/api-monitor.js") });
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
        assert.equal(info.nav, 4);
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
          response: { data: { token: "visible-token" } }
        });
      });
      assert.match(await page.$eval("#panel", el => el.textContent), /192\.0\.2\.1/);
      await page.evaluate(() => {
        const opened = document.querySelector('#panel tr[data-api-monitor-event="abc"] details');
        if (opened.open) throw Error("details should start collapsed");
        opened.querySelector("[data-api-monitor-copy]").click();
        if (opened.open) throw Error("copy must not toggle details");
        opened.open = true;
        window.__expandedDetails = opened;
      });
      const copied = await page.evaluate(() => window.__copied[0]);
      assert.deepEqual(
        JSON.parse(copied).response,
        { data: { token: "visible-token" } },
        "copy actual authorized JSON values"
      );
      // Do not rebuild existing rows when a new request arrives.
      await page.evaluate(() => {
        for (let i = 0; i < 25; i++)
          window.__events["api-monitor:finish"]({
            requestId: "new-" + i,
            method: "GET",
            route: "/api/new/" + i,
            statusCode: 200,
            success: true,
            at: "2026-10-31T00:00:01Z",
            response: { data: {} }
          });
      });
      assert.deepEqual(
        await page.evaluate(() => ({
          sameNode:
            window.__expandedDetails === document.querySelector('#panel tr[data-api-monitor-event="abc"] details'),
          open: window.__expandedDetails.open,
          first: document.querySelector("#panel tbody tr")?.dataset.apiMonitorEvent,
          rows: document.querySelectorAll("#panel tbody tr").length
        })),
        { sameNode: true, open: true, first: "new-24", rows: 26 }
      );

      await page.evaluate(() => {
        const tabs = [...document.querySelectorAll("#panel .nav-link")];
        tabs.find(el => el.textContent.includes("Danh mục API")).click();
      });
      assert.equal(await page.$$eval("#panel tbody tr", rows => rows.length), 10, "first batch: 10");
      assert.equal(await page.evaluate(() => window.__pagers.at(-1).threshold), 0.8);
      await page.evaluate(() => {
        window.__scrollProgress = 0.79;
        window.__pagers.at(-1).check();
      });
      assert.equal(await page.$$eval("#panel tbody tr", rows => rows.length), 10, "before 80%: no load");
      await page.evaluate(() => {
        window.__scrollProgress = 0.8;
        window.__pagers.at(-1).check();
      });
      assert.equal(await page.$$eval("#panel tbody tr", rows => rows.length), 20, "at 80%: append 10");
      await page.evaluate(() => {
        const inputs = [...document.querySelectorAll("#panel tbody input[type=checkbox]")];
        inputs[1].click();
      });
      await page.waitForFunction(() => window.__writes.length > 0);
      const writes = await page.evaluate(() => window.__writes);
      assert.equal(writes[0].body.enabled, false);
      assert.match(writes[0].body.id, /^GET \/api\/example\//);
      assert.equal(await page.$$eval("#panel tbody tr", rows => rows.length), 20, "toggle must not rebuild list");
      // Socket.IO updates from newly installed Addons must append without a table reset.
      await page.evaluate(() => {
        window.__firstRow = document.querySelector("#panel tbody tr");
        window.__searchBefore = document.querySelector('#panel input[aria-label="Tìm theo method hoặc URL"]');
        window.__routes.push({
          id: "POST /api/addons/new-addon/run",
          method: "POST",
          path: "/api/addons/new-addon/run",
          source: "addon",
          version: "1.2.3",
          enabled: true,
          protected: false
        });
        window.__events["api-monitor:catalog"]({ reason: "addons" });
      });
      await page.waitForFunction(() => document.querySelectorAll("#panel tbody tr").length === 21);
      assert.deepEqual(
        await page.evaluate(() => ({
          rowKept: window.__firstRow === document.querySelector("#panel tbody tr"),
          searchKept:
            window.__searchBefore === document.querySelector('#panel input[aria-label="Tìm theo method hoặc URL"]'),
          addon: [...document.querySelectorAll("#panel tbody tr")]
            .find(el => el.dataset.apiRouteId === "POST /api/addons/new-addon/run")
            ?.textContent.includes("v1.2.3")
        })),
        { rowKept: true, searchKept: true, addon: true }
      );
      // Changes to a switch on another Admin client update the existing DOM state.
      await page.evaluate(() => {
        window.__routes[1].enabled = false;
        window.__events["api-monitor:config"]({ disabled: [window.__routes[1].id] });
      });
      await page.waitForFunction(() => {
        const row = [...document.querySelectorAll("#panel tbody tr")].find(
          el => el.dataset.apiRouteId === "GET /api/example/1"
        );
        return row && row.querySelector("input").checked === false;
      });
      assert.equal(await page.evaluate(() => window.__firstRow === document.querySelector("#panel tbody tr")), true);
      // Search all routes, including those not rendered by infinite scrolling.
      await page.evaluate(() => {
        const search = document.querySelector('#panel input[aria-label="Tìm theo method hoặc URL"]');
        window.__scrollProgress = 0;
        search.value = "EXAMPLE/69";
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      assert.equal(await page.$$eval("#panel tbody tr", rows => rows.length), 1);
      assert.match(await page.$eval("#panel tbody tr", el => el.textContent), /example\/69/);
      await page.evaluate(() => {
        window.__routes.push({
          id: "GET /api/example/690",
          method: "GET",
          path: "/api/example/690",
          source: "core",
          enabled: true,
          protected: false
        });
        window.__events["api-monitor:catalog"]({ reason: "routes" });
      });
      await page.waitForFunction(() => document.querySelectorAll("#panel tbody tr").length === 2);
      assert.equal(await page.$eval('#panel input[aria-label="Tìm theo method hoặc URL"]', e => e.value), "EXAMPLE/69");
      await page.evaluate(() => {
        window.__routes = window.__routes.filter(r => r.id !== "GET /api/example/69");
        window.__events["api-monitor:catalog"]({ reason: "addon_removed" });
      });
      await page.waitForFunction(() => document.querySelectorAll("#panel tbody tr").length === 1);
      assert.match(await page.$eval("#panel tbody tr", e => e.textContent), /example\/690/);
      // First-party routes from deployment are discovered on reconnect.
      await page.evaluate(() => {
        window.__fetchesBeforeReconnect = window.__overviewFetches;
        window.__routes.push({
          id: "GET /api/example/691",
          method: "GET",
          path: "/api/example/691",
          source: "core",
          enabled: true,
          protected: false
        });
        window.__events.connect();
      });
      await page.waitForFunction(() => document.querySelectorAll("#panel tbody tr").length === 2);
      assert.equal(await page.evaluate(() => window.__overviewFetches > window.__fetchesBeforeReconnect), true);
      assert.equal(await page.$eval('#panel input[aria-label="Tìm theo method hoặc URL"]', e => e.value), "EXAMPLE/69");
      await page.evaluate(() => {
        const search = document.querySelector('#panel input[aria-label="Tìm theo method hoặc URL"]');
        search.value = "no-matching-endpoint";
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      assert.equal(await page.$$eval("#panel tbody tr", rows => rows.length), 0);
      await page.evaluate(() => {
        const search = document.querySelector('#panel input[aria-label="Tìm theo method hoặc URL"]');
        search.value = "";
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      assert.equal(await page.$$eval("#panel tbody tr", rows => rows.length), 10, "reset after filter");
      await page.evaluate(() => window.__cleanup());
      assert.equal(await page.evaluate(() => window.__pagers.every(p => p.destroyed)), true);
    } finally {
      await browser.close();
    }
  }
);
