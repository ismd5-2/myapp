const traceBrowserPage = require("../helpers/browser-wait-trace");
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
      let page = traceBrowserPage(await browser.newPage(), "api-owner");
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      let rotateRequests = 0;
      page.on("request", req => {
        if (req.url().includes("/rotate")) rotateRequests++;
      });
      const session = await services.auth.createSession(owner, { get: () => "API Browser test", ip: "127.0.0.1" });
      await page.setCookie(
        { name: "auth_token", value: session.token, url: base, httpOnly: true },
        { name: "lang", value: "vi", url: base }
      );
      await page.goto(base + "/admin?tab=core&coreTab=api", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-api-management]");
      await page.locator("#api-management-name").fill("Browser integration");
      await page.locator("#api-management-rateLimit").fill("9");
      await page.evaluate(() => {
        const form = document.querySelector("#api-management-name")?.form;
        window.__browserFormEvents = { clicks: 0, submits: 0 };
        form?.addEventListener("submit", () => window.__browserFormEvents.submits++, true);
        document
          .querySelector("[data-api-management-save]")
          ?.addEventListener("click", () => window.__browserFormEvents.clicks++, true);
      });
      await page.locator("[data-api-management-save]").click();
      await page
        .waitForFunction(() => document.querySelector("#api-management-secret")?.value.startsWith("qit_"), {
          timeout: 10000
        })
        .catch(async error => {
          console.log(
            "API_MANAGEMENT_FAILURE_DIAG",
            await page.evaluate(() => {
              const root = document.querySelector("[data-api-management]");
              const form = document.querySelector("#api-management-name")?.form;
              return {
                href: location.href,
                activeCore: document.querySelector("[data-core-tab].active")?.dataset.coreTab,
                valid: form?.checkValidity(),
                invalid: [...(form?.elements || [])]
                  .filter(el => el.willValidate && !el.validity.valid)
                  .map(el => ({ id: el.id, message: el.validationMessage })),
                disabled: document.querySelector("[data-api-management-save]")?.disabled,
                events: window.__browserFormEvents,
                secretExists: !!document.querySelector("#api-management-secret"),
                body: root?.innerText?.slice(0, 500),
                toast: document.querySelector("[data-app-toast]")?.textContent
              };
            })
          );
          throw error;
        });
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
      page = traceBrowserPage(await browser.newPage(), "api-reader");
      page.on("pageerror", error => errors.push(error.message));
      const readSession = await services.auth.createSession(reader, {
        get: () => "API Browser reader",
        ip: "127.0.0.1"
      });
      await page.setCookie({ name: "auth_token", value: readSession.token, url: base, httpOnly: true });
      await page.goto(base + "/admin?tab=core&coreTab=api", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-api-management] tbody tr");
      assert.equal(await page.$("[data-api-management-save]"), null);
      assert.equal(await page.$('[data-core-tab="permissions"]'), null);
      assert.equal(await page.$$eval("[data-api-management] > .table-responsive tbody tr", rows => rows.length), 10);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForFunction(
        () => document.querySelectorAll("[data-api-management] > .table-responsive tbody tr").length === 17
      );
      await page.evaluate(() => window.scrollTo(0, 0));
      await menu("Lịch sử sử dụng");
      await page.waitForFunction(() =>
        document.querySelector("[data-api-management]")?.textContent.includes("Chưa có lượt sử dụng.")
      );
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
