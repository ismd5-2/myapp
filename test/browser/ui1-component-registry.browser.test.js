"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");

const root = path.resolve(__dirname, "../..");
const chrome = process.env.CHROME_PATH || "/usr/bin/chromium-browser";

test(
  "UI1 components mount once, clean up 20 navigation cycles and load whitelisted Metronic assets once",
  { timeout: 90000, skip: !fs.existsSync(chrome) },
  async () => {
    const puppeteer = require("puppeteer-core");
    const hits = { css: 0, js: 0 };
    const server = http.createServer((req, res) => {
      if (req.url === "/js/ui-components.js") {
        res.setHeader("content-type", "text/javascript");
        res.end(fs.readFileSync(path.join(root, "public/js/ui-components.js")));
      } else if (req.url === "/plugins/custom/datatables/datatables.bundle.css") {
        hits.css++;
        res.setHeader("content-type", "text/css");
        res.end("body{--ui1-loaded:1}");
      } else if (req.url === "/plugins/custom/datatables/datatables.bundle.js") {
        hits.js++;
        res.setHeader("content-type", "text/javascript");
        res.end("window.ui1DatatableAsset=true;");
      } else {
        res.setHeader("content-type", "text/html");
        res.end(
          '<!doctype html><html lang="vi"><head><script>window.App={t:k=>k,request:async()=>({ok:true})};</script>' +
            '<script defer src="/js/ui-components.js"></script></head>' +
            '<body><main id="slot"></main></body></html>'
        );
      }
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const browser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto("http://127.0.0.1:" + server.address().port, { waitUntil: "load" });
      const stats = await page.evaluate(async () => {
        const slot = document.querySelector("#slot");
        const counters = { mounted: 0, cleaned: 0, pings: 0, assetMounts: 0 };
        const unregister = App.ui.register("ui1-qa", {
          selector: "[data-ui1-qa]",
          mount(element, ctx) {
            counters.mounted++;
            ctx.listen(window, "ui1-qa-ping", () => counters.pings++);
            ctx.onCleanup(() => counters.cleaned++);
            return () => {};
          }
        });
        const mount = () => {
          const node = document.createElement("div");
          node.dataset.ui1Qa = "1";
          slot.replaceChildren(node);
          window.dispatchEvent(new CustomEvent("app:page-loaded", { detail: { container: slot } }));
          App.ui.mount(slot); // duplicate calls must be harmless
          return node;
        };
        for (let i = 0; i < 20; i++) {
          mount();
          window.dispatchEvent(new Event("ui1-qa-ping"));
          window.dispatchEvent(new CustomEvent("app:page-unloading", { detail: { container: slot } }));
          window.dispatchEvent(new Event("ui1-qa-ping")); // must not reach disposed listeners
          slot.replaceChildren();
        }
        unregister();
        const mounted = Promise.withResolvers();
        const assetUnregister = App.ui.register("ui1-assets", {
          selector: "[data-ui1-assets]",
          assets: ["datatables"],
          mount(element, ctx) {
            counters.assetMounts++;
            if (counters.assetMounts === 2) mounted.resolve();
            ctx.listen(element, "click", () => counters.pings++);
          }
        });
        for (let i = 0; i < 2; i++) {
          const el = document.createElement("div");
          el.dataset.ui1Assets = "1";
          slot.append(el);
        }
        App.ui.mount(slot);
        const ready = await Promise.all([App.ui.ensureAssets("datatables"), App.ui.ensureAssets("datatables")]);
        await mounted.promise;
        const assetMounts = counters.assetMounts;
        const rejectUnknown = await App.ui.ensureAssets("../../fake").then(
          () => false,
          () => true
        );
        const invalidComponent = (() => {
          try {
            App.ui.register("bad", { selector: "#slot", assets: ["../../fake"], mount: () => {} });
            return false;
          } catch {
            return true;
          }
        })();
        const before = document.querySelectorAll('script[src*="datatables.bundle.js"]').length;
        window.dispatchEvent(new CustomEvent("app:page-unloading", { detail: { container: slot } }));
        slot.replaceChildren();
        assetUnregister();
        return { ...counters, assetMounts, ready, rejectUnknown, invalidComponent, before };
      });
      assert.equal(stats.mounted, 20);
      assert.equal(stats.cleaned, 20);
      assert.equal(stats.pings, 20, "window listeners must be released on every unmount");
      assert.equal(stats.assetMounts, 2);
      assert.equal(stats.before, 1);
      assert.deepEqual(stats.ready, [true, true]);
      assert.equal(stats.rejectUnknown, true);
      assert.equal(stats.invalidComponent, true);
      assert.deepEqual(hits, { css: 1, js: 1 });
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      await browser.close();
      await new Promise(resolve => server.close(resolve));
    }
  }
);
