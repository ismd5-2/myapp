const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Feature = require("../../models/FeatureFlag");
const services = require("../../services");
test(
  "browser data transfer previews 10 rows, cancels without writes, invalidates edited preview, applies, exports, reader and mobile",
  { timeout: 90000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_data_transfer_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const prior = process.env.APP_URL;
    let browser;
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
          username: "transfer_browser_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "owner" ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["transfer.read", "features.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      await Feature.init();
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      let page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => {
        errors.push(error.message);
        console.log("pageerror", error.message);
      });
      const session = await services.auth.createSession(owner, { get: () => "Transfer browser", ip: "127.0.0.1" });
      await page.setCookie(
        { name: "auth_token", value: session.token, url: base, httpOnly: true },
        { name: "lang", value: "vi", url: base }
      );
      await page.goto(base + "/admin?tab=core&coreTab=transfer", { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-transfer-ready="1"] [data-transfer-source]');
      const bundle = {
        format: "core-data",
        version: 1,
        resources: {
          features: Array.from({ length: 12 }, (_, i) => ({
            key: "browser-transfer-" + i,
            name: i === 0 ? "<img src=x onerror=alert(1)>" : "Feature " + i,
            description: "",
            enabled: true,
            rollout: 100,
            roles: [],
            users: []
          }))
        }
      };
      const setSource = async value =>
        page.evaluate(value => {
          const input = document.querySelector("[data-transfer-source]");
          input.value = value;
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }, JSON.stringify(value));
      await setSource(bundle);
      await page.locator("[data-transfer-preview]").click();
      await page.waitForFunction(() => !document.querySelector("[data-transfer-apply]").hidden);
      await page.waitForNetworkIdle({ idleTime: 300 });
      assert.equal(await Feature.countDocuments(), 0);
      assert.equal(await page.$$eval("[data-transfer-result] tbody tr", rows => rows.length), 10);
      assert.equal(await page.$eval("[data-transfer-result]", el => !!el.querySelector("img")), false);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForFunction(() => document.querySelectorAll("[data-transfer-result] tbody tr").length === 12);
      let applyCalls = 0;
      page.on("request", request => {
        if (/data-transfer\/[^/]+\/apply/.test(request.url())) applyCalls++;
      });
      await page.locator("[data-transfer-apply]").click();
      await page.waitForSelector(".swal2-popup", { visible: true });
      await page.locator(".swal2-cancel").click();
      await page.waitForFunction(() => !document.querySelector("[data-transfer-preview]").disabled);
      assert.equal(applyCalls, 0);
      assert.equal(await Feature.countDocuments(), 0);
      await setSource(bundle);
      await page.waitForSelector(".swal2-popup", { hidden: true });
      assert.equal(await page.$eval("[data-transfer-apply]", el => el.hidden), true, "editing invalidates the preview");
      await page.locator("[data-transfer-preview]").click();
      await page.waitForFunction(() => !document.querySelector("[data-transfer-apply]").hidden);
      await page.locator("[data-transfer-apply]").click();
      await page.waitForSelector(".swal2-popup", { visible: true });
      await page.locator(".swal2-confirm").click();
      await page.waitForFunction(() => document.querySelector("[data-transfer-apply]").hidden);
      await page.waitForNetworkIdle({ idleTime: 300 });
      assert.equal(applyCalls, 1);
      assert.equal(await Feature.countDocuments(), 12);
      const exporting = page.waitForResponse(
        response => response.url().endsWith("/data-transfer/export") && response.request().method() === "POST"
      );
      await page.locator("[data-transfer-export]").click();
      const response = await exporting;
      assert.equal(response.status(), 200);
      assert.equal((await response.json()).data.resources.features.length, 12);
      await page.waitForNetworkIdle({ idleTime: 300 });
      await page.setViewport({ width: 390, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      if (process.env.TRANSFER_SCREENSHOT)
        await page.screenshot({ path: process.env.TRANSFER_SCREENSHOT, fullPage: true });
      assert.deepEqual(errors, []);
      await page.close();
      const readSession = await services.auth.createSession(reader, { get: () => "Reader browser", ip: "127.0.0.1" });
      page = await browser.newPage();
      await page.setCookie(
        { name: "auth_token", value: readSession.token, url: base, httpOnly: true },
        { name: "lang", value: "vi", url: base }
      );
      await page.goto(base + "/admin?tab=core&coreTab=transfer", { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-transfer-ready="1"] [data-transfer-export]');
      assert.equal(await page.$("[data-transfer-source]"), null);
      assert.equal(await page.$$eval("[data-data-transfer] input[type=checkbox]", elements => elements.length), 1);
      // The mobile bottom navigation can cover the button at its old scroll offset.
      // Place the actual hit area above the fixed footer before clicking.
      await page.$eval("[data-transfer-export]", button => button.scrollIntoView({ block: "center" }));
      await page.waitForFunction(() => {
        const button = document.querySelector("[data-transfer-export]");
        const rect = button.getBoundingClientRect();
        return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === button;
      });
      const readerExport = page.waitForResponse(response => response.url().endsWith("/data-transfer/export"));
      await page.locator("[data-transfer-export]").click();
      assert.equal((await readerExport).status(), 200);
    } catch (error) {
      if (browser && process.env.TRANSFER_SCREENSHOT) {
        const pages = await browser.pages();
        await pages[pages.length - 1]
          .screenshot({ path: process.env.TRANSFER_SCREENSHOT, fullPage: true })
          .catch(() => {});
        console.log(
          await pages[pages.length - 1].evaluate(() => ({
            sourceLength: document.querySelector("[data-transfer-source]")?.value.length,
            previewDisabled: document.querySelector("[data-transfer-preview]")?.disabled,
            toast: document.querySelector("[data-app-toast]")?.textContent,
            modal: document.querySelector(".swal2-popup")?.textContent
          }))
        );
      }
      throw error;
    } finally {
      await browser?.close();
      if (services.realtime.io) await new Promise(resolve => services.realtime.io.close(resolve));
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (prior === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prior;
    }
  }
);
