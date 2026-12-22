"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const services = require("../../services");
const Addon = require("../../models/Addon");
const UserAddon = require("../../models/UserAddon");
const User = require("../../models/User");
const example = require("../../services/addons/example");
const { sessionCookies } = require("../helpers/core-client");

test(
  "addon directory, saved shortcuts and library filters use the current account and survive navigation",
  {
    timeout: 120000,
    skip: !process.env.MONGO_URI && "requires an isolated browser test database"
  },
  async () => {
    assert.match(process.env.MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_addon_directory" });
    const previous = globalThis.configs;
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      await mongoose.connection.dropDatabase();
      globalThis.configs = {
        setup_completed: true,
        site_url: base,
        analytics_enabled: false,
        single_login_session: false
      };
      services.realtime.init(server);
      const [member, admin] = await User.create(
        ["user", "admin"].map(role => ({
          name: role,
          username: "directory_" + role,
          email: role + "@example.invalid",
          role,
          passwordHash: "unused",
          settings: { loginAlerts: false }
        }))
      );
      for (const id of ["personal-notes", "photo-album", "file-manager"]) {
        const manifest = await example.manifest(id);
        if (id === "file-manager") manifest.version = "1.0.0";
        await Addon.create({
          _id: id,
          manifest,
          digest: "a".repeat(64),
          enabled: true,
          access: id === "file-manager" ? "admin" : "user",
          presentation: id === "photo-album" ? { name: "<img src=x> " + "x".repeat(100) } : {}
        });
      }
      await UserAddon.create({ user: member._id, addon: "personal-notes", enabled: true, lastOpenedAt: new Date() });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        args: ["--no-sandbox", "--disable-dev-shm-usage"],
        headless: true
      });
      const errors = [];
      async function open(user, lang, theme, width) {
        const context = await browser.createBrowserContext();
        const page = await context.newPage();
        const session = await services.auth.createSession(user, { get: () => "addon directory", ip: "127.0.0.1" });
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: lang, url: base });
        await page.setViewport({ width, height: 900 });
        await page.evaluateOnNewDocument(value => localStorage.setItem("data-bs-theme", value), theme);
        page.on("pageerror", error => errors.push(error.message));
        return page;
      }
      const page = await open(member, "vi", "light", 320);
      let failRead = true;
      let failPin = true;
      let failToggle = true;
      await page.setRequestInterception(true);
      page.on("request", request => {
        const path = new URL(request.url()).pathname;
        if ((failRead && path === "/api/addons") || (failPin && path.endsWith("/pinned"))) return request.abort();
        if (failToggle && path === "/api/addons/personal-notes/enabled") {
          failToggle = false;
          return request.respond({ status: 503, contentType: "application/json", body: '{"success":false}' });
        }
        return request.continue();
      });
      await page.goto(base + "/addons");
      const retry = "[data-mobile-addon-status] button";
      await page.waitForSelector(retry);
      failRead = false;
      await page.click(retry);
      await page.waitForSelector(".addon-tile");
      assert.equal((await page.$$(".addon-tile")).length, 2);
      assert.equal(await page.$(".addon-tile img"), null);
      assert.equal(await page.$('a[href="/addons/file-manager"]'), null);
      const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      assert.equal(await fits(), true);
      await page.type("#addon-search", "ghi chu");
      const result = ".addon-tile:not(.d-none)";
      assert.equal((await page.$$(result)).length, 1);
      const pin = result + " .addon-pin";
      await page.click(pin);
      await page.waitForSelector(pin + ':enabled[aria-pressed="false"]');
      failPin = false;
      await page.click(pin);
      await page.waitForSelector(pin + ':enabled[aria-pressed="true"]');
      assert.equal((await UserAddon.findOne({ user: member._id, addon: "personal-notes" })).pinned, true);
      await page.click('[data-mobile-addon-scope="pinned"]');
      await page.select("#addon-category", "media");
      await page.waitForSelector(retry);
      await page.click(retry);
      assert.equal((await page.$$(result)).length, 2);
      await page.type("#addon-search", "ghi chu");
      await page.goto(base + "/addons/manage");
      await page.waitForSelector("[data-mobile-addon-pinned-list] a");
      assert.equal((await page.$$("[data-mobile-addon-recent-list] a")).length, 1);
      assert.equal(await fits(), true);
      await page.click('[data-mobile-addon-scope="enabled"]');
      const toggle = ".addon-row:not(.d-none) input";
      await page.click(toggle);
      await page.waitForSelector(toggle + ":enabled:checked");
      assert.equal(failToggle, false);
      await page.click(toggle);
      await page.waitForSelector(retry);
      assert.equal((await UserAddon.findOne({ user: member._id, addon: "personal-notes" })).enabled, false);
      await page.goBack();
      await page.waitForSelector(result);
      assert.equal(await page.$eval("#addon-search", el => el.value), "ghi chu");
      assert.equal((await page.$$(result)).length, 1);

      const library = await open(admin, "en", "dark", 1280);
      await library.goto(base + "/addons/examples");
      await library.waitForSelector(".addon-library-entry");
      await library.click('[data-example-scope="update"]');
      const updates = ".addon-library-entry:not(.d-none)";
      assert.equal((await library.$$(updates)).length, 1);
      assert.match(await library.$eval(updates, el => el.dataset.search), /file-manager/);
      await library.type("#example-search", "missing");
      await library.click("[data-example-notice] button");
      assert.ok((await library.$$(updates)).length > 3);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      globalThis.configs = previous;
    }
  }
);
