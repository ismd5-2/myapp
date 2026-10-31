"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const express = require("express");
const puppeteer = require("puppeteer-core");
const root = path.resolve(__dirname, "../..");

test("EP2 400/401/403/404/429/500 have distinct layouts in VI/EN and mobile/desktop", { timeout: 120000 }, async t => {
  const old = globalThis.configs;
  globalThis.configs = { setup_completed: true, analytics_enabled: false, site_url: "", app_name: "QuangIT" };
  const app = express();
  app.use(require("../../middleware/securityHeaders"));
  app.use(require("../../middleware/i18n"));
  app.use(require("../../middleware/response"));
  app.use(express.static(path.join(root, "public")));
  app.use((req, res, next) => {
    req.user = { name: "Reader", role: "user" };
    next();
  });
  app.get("/admin", require("../../middleware/admin"), (req, res) => res.send("allowed"));
  app.get("/error-test/:code", (req, res, next) =>
    next(new (require("../../services/appError"))(Number(req.params.code)))
  );
  app.use(require("../../middleware/errorHandler"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  let browser;
  t.after(async () => {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    globalThis.configs = old;
  });
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  globalThis.configs.site_url = base;
  for (const [lang, theme, width] of [
    ["vi", "light", 320],
    ["vi", "light", 390],
    ["en", "dark", 390],
    ["vi", "dark", 1280]
  ]) {
    const page = await browser.newPage();
    await page.setViewport({ width, height: 844 });
    await page.setExtraHTTPHeaders({ "accept-language": lang });
    await page.evaluateOnNewDocument(value => localStorage.setItem("data-bs-theme", value), theme);
    const response = await page.goto(`${base}/admin?tab=users`, { waitUntil: "networkidle0" });
    assert.equal(response.status(), 403);
    assert.match(await page.$eval("h1", el => el.textContent), lang === "vi" ? /Không có quyền/ : /Access denied/);
    assert.equal(await page.$eval("html", el => el.dataset.bsTheme), theme);
    assert.equal(await page.$eval(".card", el => getComputedStyle(el).display !== "none"), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    assert.equal(await page.$eval("a.btn-primary", el => el.getAttribute("href")), "/");
    assert.equal(await page.$eval("body", el => el.classList.contains("error-shield")), true);
    assert.equal(await page.$eval(".ep-visual svg", svg => svg.getBoundingClientRect().width > 40), true);
    assert.equal(await page.$eval(".error-icon", el => el.classList.contains("fa-shield-halved")), true);
    assert.notEqual(await page.$eval(".error-icon", el => getComputedStyle(el, "::before").content), "none");
    if (process.env.ERROR_SCREENSHOT_DIR && lang === "vi" && width === 390)
      await page.screenshot({ path: `${process.env.ERROR_SCREENSHOT_DIR}/403.png` });
    for (const [code, shape, icon] of [
      [400, "split", "fa-file-circle-exclamation"],
      [401, "center", "fa-key"],
      [404, "orbit", "fa-compass"],
      [429, "clock", "fa-clock"],
      [500, "server", "fa-server"]
    ]) {
      const errorResponse = await page.goto(`${base}/error-test/${code}`, { waitUntil: "networkidle0" });
      assert.equal(errorResponse.status(), code);
      if (process.env.ERROR_SCREENSHOT_DIR && lang === "vi" && width === 390)
        await page.screenshot({ path: `${process.env.ERROR_SCREENSHOT_DIR}/${code}.png` });
      assert.equal(await page.$eval("body", (el, name) => el.classList.contains(`error-${name}`), shape), true);
      assert.equal(await page.$eval(".error-icon", (el, name) => el.classList.contains(name), icon), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      assert.equal(await page.$eval(".ep-visual svg", svg => svg.getBoundingClientRect().width > 40), true);
      assert.match(await page.$eval("h1", h => h.textContent), /[^\\s]/);
    }
    await page.close();
  }
});
