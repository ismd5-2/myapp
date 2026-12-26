"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const puppeteer = require("puppeteer-core");
const ejs = require("ejs");

const chrome =
  process.env.CHROME_PATH ||
  (fs.existsSync("/usr/bin/chromium-browser") ? "/usr/bin/chromium-browser" : "/usr/bin/chromium");
const root = path.resolve(__dirname, "../..");
const id = "a".repeat(24);
const ticket = {
  id,
  code: id.toUpperCase(),
  subject: "T".repeat(160),
  category: "account",
  status: "working",
  priority: "high",
  messages: [],
  updatedAt: "2026-12-23T08:00:00Z"
};
const categories = [{ id: "account", vi: "Tài khoản", en: "Account" }];
const responses = {
  "/api/admin/support/metadata": { categories, staff: [], templates: [] },
  "/api/admin/support/counts": { all: 1, working: 1 },
  "/api/admin/support/tickets": { items: [ticket] },
  ["/api/admin/support/tickets/" + id]: ticket,
  "/api/support/categories": categories,
  ["/api/support/tickets/" + id]: { ...ticket, status: "resolved" }
};

test(
  "support search, queue, private notes and ratings on narrow and wide screens",
  { skip: !fs.existsSync(chrome) },
  async () => {
    const browser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      await page.setRequestInterception(true);
      page.on("request", request => {
        const route = new URL(request.url()).pathname;
        if (request.resourceType() === "document")
          return request.respond({ contentType: "text/html", body: "<!doctype html><main></main>" });
        if (Object.hasOwn(responses, route))
          return request.respond({
            contentType: "application/json",
            body: JSON.stringify({ status: true, data: responses[route] })
          });
        return request.respond({ status: 404, body: "" });
      });
      for (const [width, lang, theme] of [
        [320, "vi", "light"],
        [390, "en", "dark"],
        [1280, "vi", "dark"]
      ]) {
        const { help_center, support } = require("../../locales/" + lang + ".json");
        const t = key => key.split(".").reduce((item, part) => item[part], { help_center, support });
        const overview = await ejs.renderFile(path.join(root, "views/themes/default/support/center.ejs"), {
          t,
          helpSection: "overview",
          help: { topics: ["account"], articles: [], faq: [{ id: "answer", title: "Test", html: "<p>Answer</p>" }] }
        });
        await page.setViewport({ width, height: 800 });
        await page.goto("http://127.0.0.1/support");
        await page.evaluate(
          ({ lang, theme, help_center, support, overview }) => {
            document.documentElement.lang = lang;
            document.documentElement.dataset.bsTheme = theme;
            document.querySelector("main").innerHTML = overview;
            window.config = { site: { timeZone: "Asia/Ho_Chi_Minh", dateTimeFormat: "DD/MM/YYYY HH:mm:ss" } };
            window.App = { t: key => key.split(".").reduce((item, part) => item[part], { help_center, support }) };
          },
          { lang, theme, help_center, support, overview }
        );
        for (const name of ["style.bundle", "web-ui", "support"])
          await page.addStyleTag({ path: path.join(root, "public/css/" + name + ".css") });
        await page.addScriptTag({ path: path.join(root, "public/js/site-time.js") });
        await page.addScriptTag({ path: path.join(root, "public/js/support.js") });
        assert.equal(await page.$eval(".help-hero h1", h => getComputedStyle(h).color), "rgb(255, 255, 255)");
        assert.equal(await page.$eval(".help-search", form => form.getAttribute("action")), "/support/guides");
        await page.click(".help-question summary");
        assert.equal(await page.$eval(".help-question", item => item.open), true);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.evaluate(() => {
          window.dispose = window.SupportPage.mount(document.querySelector("main"), { mode: "staff" });
        });
        await page.waitForSelector(".ticket-row");
        assert.equal(await page.$eval(".ticket-row time", el => el.textContent), "23/12/2026 15:00:00");
        assert.equal(await page.$$eval(".ticket-nav button", nodes => nodes.length), 2);
        assert.ok(await page.$eval(".ticket-grid-wrap", el => el.scrollWidth <= el.clientWidth + 1));
        assert.equal(
          await page.$eval(".ticket-row", row => getComputedStyle(row).display),
          width < 640 ? "grid" : "table-row"
        );
        await page.click(".ticket-subject");
        await page.waitForSelector(".ticket-reply select");
        await page.click(".ticket-detail-heading .btn-primary");
        assert.ok(await page.evaluate(() => document.activeElement.matches(".ticket-reply")));
        for (const type of ["note", "public"]) {
          await page.select(".ticket-reply select", type);
          assert.equal(await page.$eval(".ticket-private-hint", hint => hint.hidden), type === "public");
          assert.equal(
            await page.$eval(".ticket-reply [type=submit]", btn => btn.textContent),
            type === "note" ? support.add_note : support.send
          );
        }
        await page.evaluate(ticket => {
          window.dispose();
          window.dispose = window.SupportPage.mount(document.querySelector("main"), { mode: "user", ticket });
        }, id);
        await page.waitForSelector(".ticket-survey");
        assert.equal(await page.$(".ticket-management"), null);
        await page.click(".ticket-survey label:last-child");
        assert.equal(await page.$eval(".ticket-survey", form => form.elements.rating.value), "5");
        await page.evaluate(() => window.dispose());
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);
