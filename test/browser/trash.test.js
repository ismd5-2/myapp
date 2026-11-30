const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const FeatureFlag = require("../../models/FeatureFlag");
const services = require("../../services");
const mongoUri = process.env.TRASH_TEST_MONGO_URI || process.env.MONGO_URI || "";
const disposable =
  /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(mongoUri) ||
  mongoUri === "mongodb://127.0.0.1:37186/trash_ci?directConnection=true&replicaSet=qit-ci-pr328-rs";
test(
  "browser trash confirms restore/purge, cancels, pages 10 rows, handles delegated reader and mobile",
  { timeout: 90000 },
  async () => {
    assert.ok(disposable, "requires disposable trash CI database");
    await mongoose.connect(mongoUri, { dbName: "app_ci_trash_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const prior = process.env.APP_URL;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_url: base,
        site_language: "vi"
      });
      await require("../../models/Config").create({
        key: "table_presentation",
        type: "object",
        value: { tables: { "admin.core-trash": { mode: "page", pageSize: 10 } } }
      });
      const [owner, reader] = await User.create(
        ["owner", "reader"].map(name => ({
          name,
          username: "trash_browser_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "owner" ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["trash.read", "features.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      await services.trash.init();
      services.realtime.init(server);
      for (let index = 0; index < 12; index++) {
        const key = "browser-trash-" + index;
        await services.featureFlags.save({ key, name: "Flag " + index });
        await services.trash.discard("core.features", { key }, { user: owner });
      }
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      let page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      let mutations = 0;
      page.on("request", req => {
        if (req.url().includes("/core/trash/") && req.method() !== "GET") mutations++;
      });
      const session = await services.auth.createSession(owner, { get: () => "Trash browser", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: "vi", url: base });
      await page.goto(base + "/admin?tab=core&coreTab=trash", { waitUntil: "domcontentloaded" });

      await page.waitForSelector("[data-trash-center] tbody tr");
      await page.waitForNetworkIdle({ idleTime: 300 });
      assert.equal(await page.$$eval("[data-trash-center] tbody tr", rows => rows.length), 10);
      const tableFooter = '[data-table-id="admin.core-trash"]';
      const goTo = async number => {
        await page.$eval(
          tableFooter + ' input[type="number"]',
          (input, value) => {
            input.value = String(value);
            input.form.requestSubmit();
          },
          number
        );
      };
      await goTo(2);
      await page.waitForFunction(() => document.querySelectorAll("[data-trash-center] tbody tr").length === 2);
      await goTo(1);
      await page.waitForFunction(() => document.querySelectorAll("[data-trash-center] tbody tr").length === 10);
      const menu = async label => {
        await page.waitForFunction(() => !document.querySelector("[data-trash-refresh]").disabled);
        await page.evaluate(() => document.querySelector("[data-trash-center] tbody .dropdown-toggle").click());
        await page.waitForSelector("[data-trash-center] .dropdown-menu.show");
        await page.evaluate(
          label =>
            Array.from(document.querySelectorAll("[data-trash-center] .dropdown-menu.show button"))
              .find(el => el.textContent === label)
              .click(),
          label
        );
      };
      await menu("Khôi phục");
      await page.waitForSelector(".swal2-popup", { visible: true });
      await page.locator(".swal2-cancel").click();
      assert.equal(mutations, 0);
      await menu("Khôi phục");
      await page.waitForSelector(".swal2-popup", { visible: true });
      await page.locator(".swal2-confirm").click();
      await page.waitForFunction(() => document.querySelector("[data-trash-center]")?.textContent.includes("/ 11"));
      assert.equal((await services.featureFlags.list()).length, 1);
      await menu("Xóa vĩnh viễn");
      await page.waitForSelector(".swal2-popup", { visible: true });
      await page.locator(".swal2-confirm").click();
      await page.waitForFunction(() => document.querySelector("[data-trash-center]")?.textContent.includes("/ 10"));
      assert.equal(await FeatureFlag.countDocuments(), 11);
      // Seed three categories through the actual service; verify bulk and filter isolation.
      const categoryService = require("../../services/commerceCategories");
      const categoryReq = { user: owner };
      for (const suffix of ["match-a", "match-b", "keep"]) {
        const category = await categoryService.save(categoryReq, null, {
          slug: "browser-category-" + suffix,
          name: "Browser category " + suffix,
          description: ""
        });
        await categoryService.discard(categoryReq, category.id, category.revision);
      }
      const root = "[data-trash-center]";
      await page.waitForFunction(() => !document.querySelector("[data-trash-refresh]").disabled);
      await page.select(root + " select", "core.product-categories");
      await page.waitForFunction(
        () =>
          document.querySelectorAll("[data-trash-center] tbody tr").length === 3 &&
          !document.querySelector("[data-trash-refresh]").disabled
      );
      await page.evaluate(() => {
        const input = document.querySelector("[data-trash-center] input[type=search]");
        input.value = "match";
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      await page.waitForFunction(
        () =>
          document.querySelectorAll("[data-trash-center] tbody tr").length === 2 &&
          !document.querySelector("[data-trash-refresh]").disabled
      );
      const batchButton = async label => {
        await page.waitForFunction(
          label =>
            [...document.querySelectorAll("[data-trash-center] button")].some(
              b => b.textContent === label && !b.disabled
            ),
          {},
          label
        );
        await page.evaluate(
          label =>
            [...document.querySelectorAll("[data-trash-center] button")].find(b => b.textContent === label).click(),
          label
        );
      };
      await page.locator(root + " thead input[type=checkbox]").click();
      assert.equal(await page.$$eval(root + " tbody input:checked", boxes => boxes.length), 2);
      const beforeBatch = mutations;
      await batchButton("Khôi phục đã chọn");
      await page.waitForSelector(".swal2-popup", { visible: true });
      await page.locator(".swal2-cancel").click();
      assert.equal(mutations, beforeBatch);
      await batchButton("Khôi phục đã chọn");
      await page.waitForSelector(".swal2-popup", { visible: true });
      await page.locator(".swal2-confirm").click();
      await page.waitForFunction(
        () =>
          !document.querySelector("[data-trash-center] tbody tr td:nth-child(2)") &&
          !document.querySelector("[data-trash-refresh]").disabled
      );
      assert.equal((await categoryService.list(categoryReq, true)).items.length, 2);
      await page.evaluate(() => {
        const input = document.querySelector("[data-trash-center] input[type=search]");
        input.value = "keep";
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      await page.waitForFunction(
        () =>
          document.querySelectorAll("[data-trash-center] tbody tr td:nth-child(2)").length === 1 &&
          !document.querySelector("[data-trash-refresh]").disabled
      );
      await batchButton("Dọn bộ lọc (tối đa 100/lượt)");
      await page.waitForSelector(".swal2-popup", { visible: true });
      await page.locator(".swal2-confirm").click();
      await page.waitForFunction(
        () =>
          !document.querySelector("[data-trash-center] tbody tr td:nth-child(2)") &&
          !document.querySelector("[data-trash-refresh]").disabled
      );
      assert.equal(await require("../../models/CommerceCategory").countDocuments(), 2);
      assert.equal(await FeatureFlag.countDocuments(), 11);
      await page.close();
      page = await browser.newPage();
      page.on("pageerror", error => errors.push(error.message));
      const readSession = await services.auth.createSession(reader, { get: () => "Trash reader", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, readSession.token)));
      await page.goto(base + "/admin?tab=core&coreTab=trash", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-trash-center] tbody tr");
      await page.waitForNetworkIdle({ idleTime: 300 });
      assert.equal(await page.$$eval("[data-trash-center] tbody button", buttons => buttons.length), 0);
      await page.locator("[data-trash-center] tbody tr:first-child summary").click();
      await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
      if (process.env.TRASH_SCREENSHOT) await page.screenshot({ path: process.env.TRASH_SCREENSHOT, fullPage: true });
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (prior === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prior;
    }
  }
);
