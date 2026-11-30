"use strict";
const { sessionCookies } = require("../helpers/core-client");

const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");

test(
  "DB1 Metronic Explorer browses paged metadata with search, vi/en and mobile without leaking document contents",
  {
    skip:
      !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(process.env.MONGO_URI || "") &&
      "requires disposable app_ci MongoDB",
    timeout: 120000
  },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_database_explorer_browser" });
    await mongoose.connection.dropDatabase();
    await mongoose.connection.db.collection("orders").insertOne({ secret: "DB1_PRIVATE_TEST_DOCUMENT" });
    const user = await User.create({
      name: "DB1 Browser Admin",
      username: "db1_browser_admin",
      email: "db1-browser@example.invalid",
      passwordHash: "unused",
      role: "admin",
      settings: { loginAlerts: false }
    });
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const oldUrl = process.env.APP_URL;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_url: base,
        site_language: "vi"
      });
      services.realtime.init(server);
      const session = await services.auth.createSession(user, { get: () => "DB1 Browser", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));

      for (const [language, width] of [
        ["vi", 1280],
        ["en", 390]
      ]) {
        await page.setViewport({ width, height: 844, isMobile: width < 500, hasTouch: width < 500 });
        await page.setCookie(...(await sessionCookies(base, session.token)), {
          name: "lang",
          value: language,
          url: base
        });
        await page.goto(base + "/admin?tab=core&coreTab=explorer", { waitUntil: "domcontentloaded" });
        await page.waitForFunction(
          () =>
            document.querySelector('[data-core-tab="explorer"].active') &&
            document.querySelector("[data-db-explorer] tbody tr") &&
            !document.querySelector(".page-loader.show"),
          { timeout: 60000 }
        );
        const search = '[data-db-explorer] input[type="search"]';
        const inputs = await page.$$(search);
        assert.equal(inputs.length, 2, "database list and collection table have separate search fields");
        await inputs[1].type("orders");
        await page.waitForFunction(
          () =>
            document.querySelector('[data-db-collection="orders"]') &&
            Array.from(document.querySelectorAll("[data-db-explorer] [data-db-collection]")).every(row =>
              row.dataset.dbCollection.includes("orders")
            ),
          { timeout: 30000 }
        );
        const state = await page.evaluate(() => {
          const explorer = document.querySelector("[data-db-explorer]");
          return {
            tabTag: document.querySelector('[data-core-tab="explorer"]').tagName,
            collections: [...explorer.querySelectorAll("tbody tr")].map(row => row.cells[0]?.textContent),
            documentLinkAvailable: !!explorer.querySelector('[data-db-collection="orders"] a'),
            privateDataExposed: document.body.textContent.includes("DB1_PRIVATE_TEST_DOCUMENT"),
            overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
            dbNavigationTag: explorer.querySelector('nav a[href*="db="]')?.tagName
          };
        });
        assert.equal(state.tabTag, "A", "Metronic top-level tabs use links, not buttons");
        assert.equal(state.dbNavigationTag, "A");
        assert.ok(state.collections.includes("orders"));
        assert.equal(state.documentLinkAvailable, true);
        assert.equal(state.privateDataExposed, false);
        assert.equal(state.overflow, false, "responsive viewport does not overflow horizontally");
        await inputs[1].click({ clickCount: 3 });
        await inputs[1].type("no_such_collection_db1");
        await page.waitForFunction(
          () =>
            !document.querySelector("[data-db-explorer] [data-db-collection]") &&
            document
              .querySelector('[data-table-id="admin.database-collections"] [role="status"]')
              ?.textContent.includes("0"),
          { timeout: 30000 }
        );
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.databaseHealth.stop();
      services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
