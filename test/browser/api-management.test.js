const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const ApiKey = require("../../models/ApiKey");
const services = require("../../services");

test(
  "browser API management creates, edits, rotates and revokes; read-only reader and mobile",
  { timeout: 90000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_api_management_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const previousUrl = process.env.APP_URL;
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
          username: "api_browser_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "owner" ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["api.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      let page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      let rotateRequests = 0;
      page.on("request", req => {
        if (req.url().includes("/rotate")) rotateRequests++;
      });
      const session = await services.auth.createSession(owner, { get: () => "API Browser test", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: "vi", url: base });
      await page.goto(base + "/admin?tab=core&coreTab=api", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-api-management]");
      await page.locator("#api-management-name").fill("Browser integration");
      await page.locator("#api-management-rateLimit").fill("9");
      await page.locator("[data-api-management-save]").click();
      await page.waitForFunction(() => document.querySelector("#api-management-secret")?.value.startsWith("qit_"));
      const first = await page.$eval("#api-management-secret", el => el.value);
      assert.ok(await services.auth.authenticateApiKey(first));
      await page.waitForFunction(() =>
        document.querySelector("[data-api-management] tbody")?.textContent.includes("Browser integration")
      );
      const menu = async label => {
        await page.waitForFunction(() => !document.querySelector("[data-api-management-refresh]").disabled);
        await page.evaluate(() => {
          const button = Array.from(document.querySelectorAll("[data-api-management] tbody button")).find(el =>
            el.textContent.includes("Thao tác")
          );
          button.click();
        });
        await page.waitForFunction(
          label =>
            Array.from(document.querySelectorAll("[data-api-management] button")).some(
              el => el.textContent.trim() === label
            ),
          {},
          label
        );
        await page.evaluate(label => {
          Array.from(document.querySelectorAll("[data-api-management] button"))
            .find(el => el.textContent.trim() === label)
            .click();
        }, label);
      };
      await menu("Sửa cấu hình");
      await page.locator("#api-management-name").fill("Edited integration");
      await page.locator("#api-management-rateLimit").fill("11");
      await page.locator("[data-api-management-save]").click();
      await page.waitForFunction(() =>
        document.querySelector("[data-api-management] tbody")?.textContent.includes("Edited integration")
      );
      await menu("Xoay key");
      await page.waitForSelector(".swal2-popup", { visible: true });
      await page.locator(".swal2-cancel").click();
      assert.equal(rotateRequests, 0);
      await menu("Xoay key");
      await page.waitForSelector(".swal2-popup", { visible: true });
      await page.locator(".swal2-confirm").click();
      await page.waitForFunction(
        first => {
          const value = document.querySelector("#api-management-secret")?.value;
          return value && value !== first;
        },
        {},
        first
      );
      const second = await page.$eval("#api-management-secret", el => el.value);
      assert.equal(await services.auth.authenticateApiKey(first), null);
      assert.ok(await services.auth.authenticateApiKey(second));
      await menu("Thu hồi");
      await page.waitForSelector(".swal2-popup", { visible: true });
      await page.locator(".swal2-confirm").click();
      await page.waitForFunction(
        () =>
          document.querySelector("[data-api-management] tbody")?.textContent.includes("Thu hồi") &&
          !document.querySelector("#api-management-secret").value
      );
      assert.equal(await services.auth.authenticateApiKey(second), null);
      const doc = await ApiKey.findOne({ name: "Edited integration" }).lean();
      assert.equal(doc.active, false);
      assert.equal(doc.rateLimit, 11);
      await ApiKey.insertMany(
        Array.from({ length: 16 }, (_, index) => ({
          user: index < 8 ? owner._id : reader._id,
          name: "Pagination " + index,
          prefix: "fixture" + index,
          keyHash: require("node:crypto")
            .createHash("sha256")
            .update("fixture-" + index)
            .digest("hex"),
          scopes: ["profile.read"]
        }))
      );
      await page.close();
      page = await browser.newPage();
      page.on("pageerror", error => errors.push(error.message));
      const readSession = await services.auth.createSession(reader, {
        get: () => "API Browser reader",
        ip: "127.0.0.1"
      });
      await page.setCookie(...(await sessionCookies(base, readSession.token)));
      await page.goto(base + "/admin?tab=core&coreTab=api", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-api-management] tbody tr");
      assert.equal(await page.$("[data-api-management-save]"), null);
      assert.equal(await page.$('[data-core-tab="permissions"]'), null);
      const rows = "[data-api-management] > .table-responsive tbody tr";
      const tableControls = '[data-table-id="admin.api-keys"]';
      await page.select(tableControls + " select", "10");
      await page.waitForFunction(selector => document.querySelectorAll(selector).length === 10, {}, rows);
      const firstPage = await page.$$eval(rows, elements => elements.map(row => row.textContent));
      await page.locator(tableControls + ' [data-table-page="next"]').click();
      await page.waitForFunction(selector => document.querySelectorAll(selector).length === 7, {}, rows);
      const secondPage = await page.$$eval(rows, elements => elements.map(row => row.textContent));
      assert.equal(new Set([...firstPage, ...secondPage]).size, 17);
      await page.locator(tableControls + ' [data-table-page="previous"]').click();
      await page.waitForFunction(selector => document.querySelectorAll(selector).length === 10, {}, rows);
      const usageResponse = page.waitForResponse(response =>
        /^\/api\/admin\/core\/api-management\/[a-f0-9]{24}\/usage$/.test(new URL(response.url()).pathname)
      );
      await menu("Lịch sử sử dụng");
      const usage = await usageResponse;
      assert.equal(usage.status(), 200);
      assert.deepEqual((await usage.json()).data, []);
      await page.waitForFunction(() => {
        const controls = document.querySelector('[data-table-id="admin.api-key-usage"]');
        return (
          controls?.previousElementSibling?.querySelector("tbody")?.textContent.trim() ===
          App.adminUI.tableText("empty")
        );
      });
      await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
      if (process.env.API_MANAGEMENT_SCREENSHOT)
        await page.screenshot({ path: process.env.API_MANAGEMENT_SCREENSHOT, fullPage: true });
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await services.apiManagement.flush();
      services.apiManagement.stop();
      services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
    }
  }
);
