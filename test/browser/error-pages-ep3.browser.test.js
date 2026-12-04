"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const path = require("node:path");
const puppeteer = require("puppeteer-core");
const pages = require("../../services/errorPages");
const root = path.resolve(__dirname, "../..");

test("EP3 Admin Metronic UI and management contract at 320/390/1280", { timeout: 90000 }, async t => {
  const app = express();
  app.use(express.static(path.join(root, "public")));
  app.get("/api/admin/assets/js/admin/error-pages.js", (req, res) =>
    res.sendFile(path.join(root, "admin-assets/js/admin/error-pages.js"))
  );
  app.get("/api/admin/error-pages/:code/preview", (req, res) =>
    res.type("html").send("<html><body><h1>EP3 preview</h1></body></html>")
  );
  app.get("/", (req, res) =>
    res
      .type("html")
      .send(
        '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/plugins/global/plugins.bundle.css"><link rel="stylesheet" href="/css/style.bundle.css"></head><body><div id="host" class="container-fluid px-3 py-4"></div><script src="/api/admin/assets/js/admin/error-pages.js"></script></body></html>'
      )
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  t.after(async () => {
    await browser.close();
  });
  const url = "http://127.0.0.1:" + server.address().port;
  const initial = pages.CODES.map(code => ({
    code,
    draft: pages.defaults(code, (lang, key) => lang + " " + key),
    published: null,
    revision: 0,
    history: [],
    static: pages.STATIC.has(code),
    staticPublishConfigured: false
  }));
  for (const [width, vi] of [
    [320, true],
    [390, true],
    [1280, false]
  ]) {
    const page = await browser.newPage();
    await page.setViewport({ width, height: 900 });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof window.renderErrorPageManager === "function");
    await page.evaluate(
      async ({ list, vi, labels }) => {
        const records = list;
        window.__ep3Calls = [];
        const copy = x => JSON.parse(JSON.stringify(x));
        const request = async (url, options) => {
          window.__ep3Calls.push(url);
          const parts = url.split("/");
          if (parts.length === 4) return copy(records);
          const doc = records.find(x => String(x.code) === parts[4]);
          if (parts.length === 5) return copy(doc);
          if (parts[5] === "preview") return { html: "<html><body><h1>EP3 preview</h1></body></html>" };
          if (parts[5] === "save") {
            doc.draft = copy(options.body.draft);
            doc.revision++;
            return copy(doc);
          }
          if (parts[5] === "publish") {
            doc.published = copy(doc.draft);
            doc.revision++;
            return copy(doc);
          }
          throw Error(url);
        };
        window.__qaReady = true;
        await window.renderErrorPageManager(document.getElementById("host"), {
          App: {
            ui: {
              snapshotTable({ target, items, append }) {
                function setItems(rows) {
                  target.replaceChildren();
                  append(rows, { target });
                }
                setItems(items);
                return { setItems, destroy() {} };
              }
            },
            confirm: async () => true,
            ensureRecentAuth: async () => true,
            toast: () => {},
            t: key => labels[key.split(".").pop()] || key
          },
          vi,
          request,
          hasGrant: permission => permission === "settings.read" || permission === "settings.write"
        });
      },
      {
        list: initial,
        vi,
        labels: require("../../locales/" + (vi ? "vi" : "en") + ".json").frontend.error_page_manager
      }
    );
    assert.equal(await page.$$eval("tbody tr", r => r.length), 10);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), true);
    await page.$$eval("tbody tr button", buttons =>
      buttons.find(b => /Trung tâm phòng thủ|Security Defense Center/.test(b.textContent)).click()
    );
    await page.waitForFunction(() => document.querySelector(".col-xl-8 h3")?.textContent.startsWith("HTTP 403"));
    await page.$eval('input[type="text"]', input => {
      input.value = "EP3 QA";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.$$eval("button", buttons => buttons.find(b => /Save draft|Lưu nháp/.test(b.textContent)).click());
    await page.waitForFunction(() => window.__ep3Calls.some(x => x.endsWith("/403-defense/save")));
    await page.$$eval("button", buttons => buttons.find(b => /Preview|Xem trước/.test(b.textContent)).click());
    await page.waitForFunction(() => document.querySelector("iframe")?.srcdoc?.includes("EP3 preview"));
    assert.match(await page.$eval("iframe", el => el.getAttribute("sandbox")), /allow-scripts/);
    await page.$$eval("tbody tr button", buttons =>
      buttons.find(b => /Bad gateway|Mất kết nối/.test(b.textContent)).click()
    );
    await page.waitForFunction(() => document.querySelector(".col-xl-8 .card-header h3")?.textContent.includes("502"));
    assert.equal(
      await page.$$eval("button", buttons => buttons.find(b => /Publish|Xuất bản/.test(b.textContent)).disabled),
      true
    );
    await page.close();
  }
});
