const { navigateCore } = require("../helpers/admin-navigation");
const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");

test(
  "browser database dashboard supports delegated reader, mobile and repair cancellation",
  { timeout: 90000 },
  async () => {
    const fixtureUri = process.env.REPAIR_MONGO_URI || process.env.MONGO_URI || "";
    assert.match(fixtureUri, /^mongodb:\/\/127\.0\.0\.1:(?:27017|37089)\/app_ci$/);
    await mongoose.connect(fixtureUri, { dbName: "app_ci_database_health_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const previousUrl = process.env.APP_URL;
    const previousRelease = process.env.RELEASE_SHA;
    // This legacy UI cancellation fixture may run outside a release workflow.
    // Supply a synthetic fixture identity only when the caller has no real SHA.
    process.env.RELEASE_SHA ||= "a".repeat(40);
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
      const [owner, reader] = await User.create(
        ["owner", "reader"].map(name => ({
          name,
          username: "health_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "owner" ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["database.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      await mongoose.connection.db.collection("browser_fixture").insertOne({ x: 1 });
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = modalEditorInteractions(await browser.newPage());
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      let repairRequests = 0;
      page.on("request", req => {
        if (req.url().includes("/repair/") && /\/(?:execute|run)$/.test(req.url())) repairRequests++;
      });
      for (const user of [owner, reader]) {
        const session = await services.auth.createSession(user, { get: () => "Browser test", ip: "127.0.0.1" });
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: "vi", url: base });
        await page.goto(base + "/admin?tab=core&coreTab=database", { waitUntil: "domcontentloaded" });
        // Wait until the initial Metronic overlay releases actual tab clicks.
        await page.waitForFunction(
          () =>
            !document.querySelector(".page-loader.show") &&
            document.readyState === "complete" &&
            document.querySelector("[data-core-tab].active") &&
            document.querySelector("[data-admin-root]")?.dataset.adminView === "core"
        );
        // A delegated database reader starts on this tab already. Clicking it again
        // starts a fragment navigation while selectors can still match the old view.
        if (!(await page.$('[data-core-tab="database"].active'))) await navigateCore(page, "database");
        await page.waitForFunction(
          () =>
            document.querySelector("[data-admin-root]")?.dataset.adminView === "core" &&
            document.querySelector('[data-core-tab="database"].active') &&
            document.querySelector("[data-database-health] table") &&
            App.socket?.connected &&
            document.querySelector("[data-database-refresh]")?.disabled === false &&
            !document.querySelector(".page-loader.show")
        );
        await page.locator("[data-database-health-search]").fill("browser_fixture");
        await page.waitForFunction(() =>
          [...document.querySelectorAll("[data-database-health] tbody tr")].some(row =>
            row.textContent.includes("browser_fixture")
          )
        );
        if (user === owner) {
          await page.locator("[data-database-repair]").click();
          await page.waitForSelector('[data-repair-preview="missing_indexes"]');
          await page.locator('[data-repair-preview="missing_indexes"]').click();
          await page.waitForSelector("[data-repair-execute]");
          await page.locator("[data-repair-execute]").click();
          await page.waitForSelector(".swal2-popup", { visible: true });
          await page.locator(".swal2-cancel").click();
          await page.waitForSelector(".swal2-popup", { hidden: true });
          assert.equal(repairRequests, 0);
          await page.evaluate(() => App.navigate("/admin?tab=core&coreTab=database"));
          await page.waitForSelector("[data-database-health]");
        } else {
          assert.equal(await page.$("[data-database-repair]"), null);
          assert.equal(await page.$('[data-core-tab="permissions"]'), null);
        }
      }
      await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
      if (process.env.DATABASE_HEALTH_SCREENSHOT) {
        await page.screenshot({ path: process.env.DATABASE_HEALTH_SCREENSHOT, fullPage: true });
      }
      await page.locator("[data-database-health-search]").fill("browser_fixture");
      await page.waitForFunction(
        () =>
          document.querySelector("[data-database-health-search]")?.value === "browser_fixture" &&
          document.querySelectorAll("[data-database-health] details").length === 1
      );
      assert.equal(await page.$$eval("[data-database-health] details", items => items.length), 1);
      await page.locator("[data-database-refresh]").click();
      await page.waitForFunction(() => !document.querySelector("[data-database-refresh]").disabled);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.databaseHealth.stop();
      services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previousRelease === undefined) delete process.env.RELEASE_SHA;
      else process.env.RELEASE_SHA = previousRelease;
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
    }
  }
);
