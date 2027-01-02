"use strict";
const { sessionCookies } = require("../helpers/core-client");

const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");

test(
  "DB1 Explorer keeps paged filters and respects collection permissions in vi/en on desktop and mobile",
  {
    skip:
      !/^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(process.env.MONGO_URI || "") &&
      "requires disposable app_ci MongoDB",
    timeout: 120000
  },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_database_explorer_browser" });
    await mongoose.connection.dropDatabase();
    const db = mongoose.connection.db;
    await db.collection("orders").insertOne({ secret: "DB1_PRIVATE_TEST_DOCUMENT" });
    const name = "db1cat_00_" + "long".repeat(20);
    await db.collection(name).insertOne({ status: "ready" });
    for (let i = 1; i <= 10; i++) await db.createCollection("db1cat_" + String(i).padStart(2, "0"));
    await db.createCollection("db1cat_view", { viewOn: "orders", pipeline: [] });
    await Config.create({
      key: "table_presentation",
      type: "object",
      value: { tables: { "admin.database-collections": { mode: "page", pageSize: 10 } } }
    });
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
      await page.setViewport({ width: 320, height: 844, isMobile: true, hasTouch: true });
      await page.evaluate(() => document.documentElement.setAttribute("data-bs-theme", "dark"));
      await page.click(".db-picker summary");
      await page.waitForSelector(".db-picker input:focus");
      await page.keyboard.press("Escape");
      await page.waitForSelector(".db-picker:not([open]) summary:focus");

      const reads = [];
      page.on("request", request => {
        if (request.url().includes("/database-explorer/collections?"))
          reads.push(Object.fromEntries(new URL(request.url()).searchParams));
      });
      const search = '[data-db-explorer] section input[type="search"]';
      const pager = '[data-table-id="admin.database-collections"]';
      await page.click("[data-db-reset]");
      await page.waitForSelector("[data-db-collection]");
      await page.type(search, "db1cat_");
      await page.select("#db-collection-type", "view");
      await page.waitForSelector('[data-db-collection="db1cat_view"]');
      assert.equal(await page.$$eval("[data-db-collection]", rows => rows.length), 1);
      assert.equal(await page.$("[data-db-collection] a, [data-db-collection] button"), null);
      await page.select("#db-collection-type", "collection");
      await page.click("[data-db-sort]");
      await page.waitForSelector('tr[data-db-collection="db1cat_10"]:first-child');
      await page.click(pager + ' [data-table-page="next"]');
      const row = '[data-db-collection="' + name + '"]';
      await page.waitForSelector(row);
      assert.ok(await page.$eval(row, tr => tr.scrollWidth <= tr.clientWidth + 1), "long name fits the mobile row");
      assert.deepEqual(reads.at(-1), {
        database: db.databaseName,
        q: "db1cat_",
        type: "collection",
        sort: "desc",
        cursor: "10",
        limit: "10"
      });
      const count = reads.length;
      await page.click(row + " [data-db-pin]");
      await page.click("aside .db-pin .btn-link");
      await page.waitForSelector('[data-db-jump="governance"]');
      assert.equal(await page.$eval(".db-context h4", heading => heading.textContent), name);
      await page.click('[data-db-jump="streams"]');
      await page.waitForSelector("[data-db-streams][open]:focus");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.click("[data-db-back]");
      await page.waitForSelector(row + ' [data-db-pin][aria-pressed="true"]', { visible: true });
      assert.equal(await page.$eval(pager + ' [aria-current="page"]', button => button.textContent), "2");
      assert.equal(await page.$eval(search, field => field.value), "db1cat_");
      assert.equal(await page.$eval("#db-collection-type", field => field.value), "collection");
      assert.equal(await page.$eval("[data-db-sort]", button => button.dataset.dbSort), "desc");
      assert.equal(reads.length, count, "returning to the list reuses the catalog");
      const total = ".db-stats .db-stat:first-child strong";
      const before = await page.$eval(total, node => Number(node.textContent));
      await db.createCollection("new_unfiltered_collection");
      await page.click(".db-refresh");
      await page.waitForFunction(
        (selector, previous) => Number(document.querySelector(selector)?.textContent) > previous,
        {},
        total,
        before
      );
      assert.equal(reads.at(-1).cursor, "0", "manual refresh requests first-page statistics");
      assert.equal(reads.at(-1).q, "db1cat_");
      assert.equal(reads.at(-1).type, "collection");
      assert.equal(reads.at(-1).sort, "desc");
      await page.waitForSelector('tr[data-db-collection="db1cat_10"]:first-child');
      await page.click("[data-db-reset]");
      await page.waitForSelector('[data-db-sort="asc"]');
      await page.waitForFunction(() => document.querySelector('[data-table-page="current"]')?.textContent === "1");
      assert.equal(await page.$eval(search, field => field.value), "");
      assert.equal(await page.$eval("#db-collection-type", field => field.value), "all");

      const reader = await User.create({
        name: "DB1 Reader",
        username: "db1_reader",
        email: "db1-reader@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["database.read", "database.documents.read", "database.query.read"] }
      });
      const limited = await services.auth.createSession(reader, { get: () => "DB1 Reader", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, limited.token)));
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-db-collection]");
      await page.type(search, "db1cat_00_");
      await page.waitForSelector(row + " a");
      assert.equal(await page.$("aside [data-db-pin]"), null);
      await page.click(row + " a");
      await page.waitForSelector('[data-db-jump="workbench"]');
      assert.deepEqual(await page.$$eval("[data-db-jump]", links => links.map(link => link.dataset.dbJump)), [
        "documents",
        "workbench"
      ]);
      assert.equal(await page.$("[data-db-streams], [data-db-governance]"), null);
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
