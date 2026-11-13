"use strict";
const { sessionCookies } = require("../helpers/core-client");

const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const cluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");

test(
  "Document Studio: authenticated visual editing preserves variables and responsive vi/en themes",
  { timeout: 240000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    assert.ok(process.env.JWT_SECRET);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_nc_studio_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const previousUrl = process.env.APP_URL;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.init();
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_language", value: "vi", type: "string" },
        ...Array.from({ length: 27 }, (_, index) => ({
          key: "ui3_config_" + String(index + 1).padStart(2, "0"),
          value: "fixture " + String(index + 1),
          type: "string"
        }))
      ]);
      await services.config.load();
      services.realtime.init(server);
      const user = await User.create({
        name: "UI3 fixture",
        username: "ui3_configs_admin",
        email: "ui3-configs@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const session = await services.auth.createSession(user, { get: () => "Studio isolated browser", ip: "127.0.0.1" });
      for (const lang of ["vi", "en"]) for (const mode of ["light", "dark"]) for (const width of [320, 390, 1280]) {
        const page = await browser.newPage(), errors = [];
        page.on("pageerror", error => { if (!error.message.includes("document is sandboxed")) errors.push(error.message); });
        await page.setViewport({ width, height: 920 });
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: lang, url: base });
        await page.goto(base + "/admin?tab=layout&studio=email", { waitUntil: "domcontentloaded" });
        await page.waitForSelector("#document-studio-studio_html", { timeout: 30000 });
        await page.waitForSelector("[data-studio-mode=canvas]", { timeout: 30000 });
        await page.evaluate(value => document.documentElement.setAttribute("data-bs-theme", value), mode);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, lang + "/" + mode + "/" + width);
        assert.equal(await page.evaluate(() => [...document.querySelectorAll("button, label")].some(n => /^nc\.studio_|^studio_pro\./.test(n.textContent))), false, "translations are resolved");
        if (lang === "vi" && mode === "light" && width === 390) {
          await page.select("[data-admin-panel] select", "email:welcome");
          await page.waitForFunction(() => document.querySelector("#document-studio-studio_subject")?.hidden === false);
          await page.evaluate(() => {
            const mode = document.querySelector("#document-studio-studio_mode"), html = document.querySelector("#document-studio-studio_html");
            mode.value = "full"; mode.dispatchEvent(new Event("input", { bubbles: true })); mode.dispatchEvent(new Event("change", { bubbles: true }));
            html.value = '<!doctype html><html><head><meta name="fixture" content="retained"></head><body><p>{{name}}</p><a href="{{link}}">Go</a></body></html>';
            html.dispatchEvent(new Event("input", { bubbles: true }));
          });
          await page.click("[data-studio-mode=canvas]");
          await page.waitForFunction(() => document.querySelector("[data-admin-panel] iframe")?.contentDocument?.body?.textContent.includes("{{name}}"));
          await page.evaluate(() => {
            const body = document.querySelector("[data-admin-panel] iframe").contentDocument.body;
            body.querySelector("p").textContent = "Hi {{name}}";
            body.dispatchEvent(new Event("input", { bubbles: true }));
          });
          const save = await page.evaluate(() => [...document.querySelectorAll("button")].find(b => b.textContent === App.t("nc.studio_save"))?.outerHTML);
          assert.ok(save);
          await page.evaluate(() => [...document.querySelectorAll("button")].find(b => b.textContent === App.t("nc.studio_save")).click());
          await page.waitForFunction(() => !document.querySelector("#document-studio-studio_html").closest("form").inert);
          const saved = await page.evaluate(async () => (await App.request("/api/admin/document-templates/email%3Awelcome")).data);
          assert.match(saved.draft.html.vi, /Hi \{\{name\}\}/);
          assert.match(saved.draft.html.vi, /href="\{\{link\}\}"/);
          assert.match(saved.draft.html.vi, /name="fixture"/);
          assert.doesNotMatch(saved.draft.html.vi, /example.com\/preview|data-studio/);
        }
        assert.deepEqual(errors, []);
        await page.close();
      }
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      process.env.APP_URL = previousUrl;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
