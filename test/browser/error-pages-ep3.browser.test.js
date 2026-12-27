"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const path = require("node:path");
const puppeteer = require("puppeteer-core");
const pages = require("../../services/errorPages");
const defense = require("../../services/defenseBlockPage");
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
        '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/plugins/global/plugins.bundle.css"><link rel="stylesheet" href="/css/style.bundle.css"></head><body><div id="host" class="container-fluid px-3 py-4"></div><script src="/js/ui-editors.js"></script><script src="/api/admin/assets/js/admin/error-pages.js"></script></body></html>'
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
    sourceLimits: require("../../services/documentHtml").limits,
    draft: pages.defaults(code, (lang, key) => lang + " " + key),
    ...(code === "403-defense"
      ? { starterHtml: { vi: defense.starterHtml("vi"), en: defense.starterHtml("en") } }
      : {}),
    published: null,
    revision: 0,
    history: [],
    static: pages.STATIC.has(code),
    staticPublishConfigured: pages.STATIC.has(code) ? false : null,
    staticStorageIssue: code === 502 ? "read_only" : "permission"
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
      async ({ list, vi, labels, layoutLabels }) => {
        const records = list;
        window.__ep3Calls = [];
        const copy = x => JSON.parse(JSON.stringify(x));
        const request = async (url, options) => {
          window.__ep3Calls.push(url);
          const parts = url.split("?")[0].split("/");
          if (parts.length === 4) return copy(records);
          const doc = records.find(x => String(x.code) === parts[4]);
          if (parts.length === 5) return copy(doc);
          if (parts[5] === "preview") return { html: "<html><body><h1>EP3 preview</h1></body></html>" };
          if (parts[5] === "save") {
            doc.draft = copy(options.body.draft);
            window.__ep3Draft = copy(doc.draft);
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
        window.App.t = (key, vars = {}) => {
          const name = key.split(".").pop();
          return (labels[name] || layoutLabels[name] || key).replace(/\{\{(\w+)\}\}/g, (_, field) => vars[field] ?? "");
        };
        await window.renderErrorPageManager(document.getElementById("host"), {
          App: Object.assign(window.App, {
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
            ensureRecentAuth: () => new Promise(resolve => setTimeout(() => resolve(true), 40)),
            toast: () => {}
          }),
          vi,
          request,
          hasGrant: permission => ["settings.read", "settings.write", "layout.code"].includes(permission)
        });
      },
      {
        list: initial,
        vi,
        labels: {
          ...require("../../locales/" + (vi ? "vi" : "en") + ".json").website_admin,
          ...require("../../locales/" + (vi ? "vi" : "en") + ".json").frontend.error_page_manager
        },
        layoutLabels: require("../../locales/" + (vi ? "vi" : "en") + ".json").layout
      }
    );
    assert.equal(await page.$$eval("tbody tr", r => r.length), 10);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), true);
    await page.$$eval("tbody tr button", buttons =>
      buttons.find(b => /Trung tâm phòng thủ|Security Defense Center/.test(b.textContent)).click()
    );
    await page.waitForFunction(() => document.querySelector(".col-xl-8 h3")?.textContent.startsWith("HTTP 403"));
    if (width === 390) {
      await page.$$eval('form input[type="checkbox"]', boxes => boxes[1].click());
      await page.waitForFunction(() =>
        [...document.querySelectorAll("textarea")].some(
          control => control.value.includes("<style>") && control.value.includes("<svg")
        )
      );
    }
    await page.$eval('input[type="text"]', input => {
      input.value = "EP3 QA";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    if (width === 390) {
      await page.$$eval("output[data-studio-bytes]", outputs => {
        const css = outputs[1].previousElementSibling;
        css.value = " ".repeat(80 * 1024);
        css.dispatchEvent(new Event("input", { bubbles: true }));
        css.focus();
      });
      assert.match(await page.$$eval("output[data-studio-bytes]", outputs => outputs[1].textContent), /80 KiB.*16 MiB/);
      await page.keyboard.down("Control");
      await page.keyboard.press("s");
      await page.keyboard.up("Control");
    } else {
      await page.$$eval("button", buttons => {
        const save = buttons.find(b => /Save draft|Lưu nháp/.test(b.textContent));
        save.click();
        save.click();
      });
    }
    await page.waitForFunction(() => window.__ep3Calls.some(x => x.endsWith("/403-defense/save")));
    if (width === 390) {
      const draft = await page.evaluate(() => window.__ep3Draft);
      assert.equal(draft.mode, "full");
      for (const lang of ["vi", "en"]) assert.match(draft.html[lang], /<style>[\s\S]*?<svg/);
      assert.equal(draft.css.length, 80 * 1024);
    }
    await page.$$eval("button", buttons => buttons.find(b => /Preview|Xem trước/.test(b.textContent)).click());
    await page.waitForFunction(() => document.querySelector("iframe")?.srcdoc?.includes("EP3 preview"));
    assert.match(await page.$eval("iframe", el => el.getAttribute("sandbox")), /allow-scripts/);
    assert.equal(await page.evaluate(() => window.__ep3Calls.filter(x => x.endsWith("/403-defense/save")).length), 1);
    await page.$$eval("tbody tr button", buttons =>
      buttons.find(b => /Bad gateway|Mất kết nối/.test(b.textContent)).click()
    );
    await page.waitForFunction(() => document.querySelector(".col-xl-8 .card-header h3")?.textContent.includes("502"));
    assert.equal(
      await page.$$eval("button", buttons => buttons.find(b => /Publish|Xuất bản/.test(b.textContent)).disabled),
      true
    );
    const messages = require("../../locales/" + (vi ? "vi" : "en") + ".json").website_admin;
    assert.deepEqual(await page.$$eval("tbody tr .text-warning", rows => rows.map(row => row.textContent)), [
      messages.static_read_only,
      messages.static_permission,
      messages.static_permission
    ]);
    assert.equal(
      await page.$eval("form .alert", el => el.textContent),
      messages.static_read_only + ". " + messages.static_draft_only
    );
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), true);
    await page.close();
  }
});
