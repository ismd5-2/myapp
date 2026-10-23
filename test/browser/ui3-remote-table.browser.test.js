"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const puppeteer = require("puppeteer-core");

test(
  "UI3 shared remote pager: cursor retry, query generation, page mode, lifecycle and independent lists",
  { timeout: 50000 },
  async () => {
    const browser = await puppeteer.launch({
      executablePath: process.env.CHROME_PATH || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setContent(
        "<!doctype html><html><body><table><tbody id='a'></tbody></table><table><tbody id='b'></tbody></table></body></html>"
      );
      await page.evaluate(() => {
        window.App = {
          t: key => key,
          infiniteTable(options) {
            window.__scrolls.push(options.threshold);
            let dead = false;
            let loading = false;
            return {
              async check(force = false) {
                if (dead || loading || !options.hasMore()) return;
                loading = true;
                try {
                  await options.loadMore();
                } catch (error) {
                  options.onError?.(error);
                } finally {
                  loading = false;
                }
              },
              destroy() {
                dead = true;
                window.__destroyed++;
              }
            };
          }
        };
        window.__scrolls = [];
        window.__destroyed = 0;
      });
      await page.addScriptTag({ path: path.resolve(__dirname, "../../public/js/ui-components.js") });
      const result = await page.evaluate(async () => {
        const listA = document.querySelector("#a");
        const listB = document.querySelector("#b");
        const failures = [];
        const calls = [];
        let failOnce = true;
        const controller = App.ui.remoteTable({
          target: listA,
          fetchPage: async ({ cursor, limit, signal, page, query }) => {
            calls.push({ cursor, limit, page, signal: Boolean(signal), query });
            if (cursor === "10" && failOnce) {
              failOnce = false;
              throw new Error("offline");
            }
            const offset = Number(cursor) || 0;
            const items = Array.from({ length: Math.min(limit, 26 - offset) }, (_, i) => offset + i + 1);
            return { items, nextCursor: offset + items.length < 26 ? String(offset + items.length) : null };
          },
          append: items => {
            const fragment = document.createDocumentFragment();
            for (const id of items) {
              const tr = document.createElement("tr");
              tr.dataset.id = id;
              fragment.append(tr);
            }
            listA.append(fragment);
          },
          onError: error => failures.push(error.message)
        });
        await controller.ready;
        const duplicateOwnerRefused = (() => {
          try {
            App.ui.remoteTable({
              target: listA,
              fetchPage: async () => ({ items: [], nextCursor: null }),
              append: () => {}
            });
            return false;
          } catch {
            return true;
          }
        })();
        const first = { ...controller.state, count: listA.children.length };
        await controller.check(); // network error: page must not advance
        const failed = { ...controller.state, count: listA.children.length };
        await controller.check(true); // explicit Retry action after failed request
        const second = { ...controller.state, count: listA.children.length };
        await controller.check();
        await controller.check(); // hasMore false, no request
        const final = { ...controller.state, count: listA.children.length };
        const ids = [...listA.children].map(row => Number(row.dataset.id));
        controller.destroy();

        let resolveOld;
        const stale = new Promise(resolve => (resolveOld = resolve));
        let oldSignal;
        const pageCalls = [];
        const pageOwner = {
          cleanups: [],
          onCleanup(fn) {
            this.cleanups.push(fn);
          }
        };
        const pagePager = App.ui.remoteTable({
          target: listB,
          mode: "page",
          limit: 10,
          owner: pageOwner,
          query: { filter: "old" },
          async fetchPage({ page, query, signal }) {
            pageCalls.push({ page, filter: query.filter });
            if (query.filter === "old") {
              oldSignal = signal;
              return stale; // intentionally ignores abort
            }
            return { items: [query.filter + page], total: 11 };
          },
          append(items) {
            for (const id of items) {
              const tr = document.createElement("tr");
              tr.dataset.id = id;
              listB.append(tr);
            }
          }
        });
        const oldReady = pagePager.ready;
        await pagePager.reload({ filter: "new" });
        resolveOld({ items: ["stale"], total: 1 });
        await oldReady;
        const reloaded = {
          ...pagePager.state,
          ids: [...listB.children].map(row => row.dataset.id),
          aborted: oldSignal.aborted
        };
        await pagePager.check();
        const paged = { ...pagePager.state, ids: [...listB.children].map(row => row.dataset.id) };
        pageOwner.cleanups.forEach(fn => fn());
        return {
          duplicateOwnerRefused,
          first,
          failed,
          second,
          final,
          ids,
          failures,
          calls,
          reloaded,
          paged,
          pageCalls,
          disposed: pagePager.state.disposed,
          scrolls: window.__scrolls,
          destroyed: window.__destroyed,
          remoteOnTable: listA.closest("table").dataset.appInfiniteRemote
        };
      });
      assert.equal(result.duplicateOwnerRefused, true);
      assert.equal(result.first.count, 10);
      assert.equal(result.first.cursor, "10");
      assert.equal(result.failed.count, 10);
      assert.equal(result.failed.cursor, "10");
      assert.equal(result.failed.page, 1);
      assert.equal(result.second.count, 20);
      assert.equal(result.second.cursor, "20");
      assert.equal(result.final.count, 26);
      assert.equal(result.final.hasMore, false);
      assert.deepEqual(
        result.ids,
        Array.from({ length: 26 }, (_, i) => i + 1)
      );
      assert.deepEqual(result.failures, ["offline"]);
      assert.equal(result.calls.length, 4, "page after end must not refetch");
      assert.equal(result.calls[0].limit, 10);
      assert.equal(result.calls[0].signal, true);
      assert.equal(result.reloaded.aborted, true);
      assert.deepEqual(result.reloaded.ids, ["new1"], "old generation must never append");
      assert.deepEqual(result.paged.ids, ["new1", "new2"]);
      assert.equal(result.paged.hasMore, false);
      assert.equal(result.disposed, true);
      assert.ok(result.scrolls.every(value => value === 0.8));
      assert.equal(result.destroyed, 3, "each data source owns only one scroll observer at a time");
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);
