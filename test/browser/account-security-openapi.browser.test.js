const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const path = require("node:path");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Config = require("../../models/Config");
const { sessionCookies } = require("../helpers/core-client");

test(
  "account security and Open API guide: vi/en, light/dark, 320/390/1280, key editing and sign-out confirmation",
  { timeout: 180000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_account_openapi_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const member = await User.create({
        name: "API browser member",
        username: "api_browser",
        email: "browser@example.invalid",
        passwordHash: "unused",
        settings: { loginAlerts: false },
        emailVerification: { verified: true }
      });
      const session = await services.auth.createSession(member, { ip: "127.0.0.1", get: () => "Browser fixture" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN,
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setCookie(...(await sessionCookies(base, session.token)));
      for (const lang of ["vi", "en"])
        for (const width of [320, 390, 1280])
          for (const theme of ["light", "dark"]) {
            // Each matrix case is an independent viewer session for rate-limit accounting.
            require("../../middleware/rateLimit").reset();
            await page.setViewport({ width, height: 900 });
            await page.setCookie({ name: "lang", value: lang, url: base });
            await page.evaluateOnNewDocument(mode => localStorage.setItem("data-bs-theme", mode), theme);
            await page.goto(base + "/open-api", { waitUntil: "networkidle0" });
            await page.waitForSelector("[data-open-api]");
            assert.equal(await page.$eval("html", el => el.getAttribute("data-bs-theme")), theme);
            assert.equal(
              await page.$eval("[data-open-api] h1", el => el.textContent),
              lang === "vi" ? "Hướng dẫn Open API" : "Open API guide"
            );
            await page.click("[data-open-api] .accordion-button");
            await page.waitForSelector("[data-open-api] .accordion-collapse.show");
            if (process.env.ACCOUNT_OPENAPI_ARTIFACT_DIR)
              await page.screenshot({
                path: path.join(
                  process.env.ACCOUNT_OPENAPI_ARTIFACT_DIR,
                  "open-api-" + lang + "-" + width + "-" + theme + ".png"
                ),
                fullPage: true
              });
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            await page.goto(base + "/profile?tab=notifications", { waitUntil: "domcontentloaded" });
            await page.waitForSelector(".account-channels [data-preference-category] input:enabled");
            assert.equal(
              await page.$eval(".account-channels", viewport => {
                const row = viewport.querySelector("[data-preference-category]");
                return (
                  getComputedStyle(row).display === "table-row" &&
                  getComputedStyle(row.cells[0]).whiteSpace === "nowrap" &&
                  (innerWidth > 390 || viewport.scrollWidth > viewport.clientWidth) &&
                  document.documentElement.scrollWidth <= innerWidth + 1
                );
              }),
              true,
              "notification channels stay in one row with local horizontal scrolling"
            );
            await page.goto(base + "/profile?tab=security", { waitUntil: "networkidle0" });
            await page.waitForFunction(
              () => document.querySelector('[data-api-key-form] [type="submit"]')?.disabled === false
            );
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            assert.equal(await page.$eval("[data-api-keys]", el => /api_keys\./.test(el.textContent)), false);
            assert.ok(await page.$("[data-sessions-revoke-all]"));
            assert.equal(await page.$("[data-profile-email-form]"), null, "regular member has no admin email form");
          }
      await page.type("#api-key-name", "Browser integration");
      await page.click('[data-api-key-form] [type="submit"]');
      await page.waitForSelector("[data-api-key-id]");
      await page.waitForFunction(() => document.querySelector("#api-key-secret").value.startsWith("qit_"));
      await page.click("[data-api-key-hide]");
      assert.equal(await page.$eval("#api-key-secret", el => el.value), "");
      // Use the actual menu item so editing exercises form initialization and PATCH.
      await page.click("[data-api-key-id] button");
      await page.waitForFunction(() =>
        [...document.querySelectorAll("[data-api-key-id] button")].some(el => el.textContent === "Edit key")
      );
      await page.evaluate(() =>
        [...document.querySelectorAll("[data-api-key-id] button")].find(el => el.textContent === "Edit key").click()
      );
      await page.waitForFunction(() => document.querySelector("[data-api-key-cancel]").hidden === false);
      await page.$eval("#api-key-name", el => {
        el.value = "Edited browser integration";
      });
      await page.click('[data-api-key-form] [type="submit"]');
      await page.waitForFunction(
        () => document.querySelector("[data-api-key-id] h4").textContent === "Edited browser integration"
      );
      await page.goto(base + "/profile?tab=activity", { waitUntil: "networkidle0" });
      await page.waitForSelector("[data-activity-id]");
      assert.equal(await page.$eval("[data-activity-list]", el => el.textContent.includes("API key updated")), true);
      await page.goto(base + "/profile?tab=security", { waitUntil: "networkidle0" });
      await page.click("[data-sessions-revoke-all]");
      await page.waitForSelector(".swal2-cancel", { visible: true });
      await page.click(".swal2-cancel");
      assert.ok(await services.auth.verifySession(session.token), "cancel keeps session valid");
      await page.waitForFunction(
        () =>
          !document.querySelector(".swal2-container") &&
          document.querySelector("[data-sessions-revoke-all]")?.disabled === false
      );
      await page.click("[data-sessions-revoke-all]");
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), page.click(".swal2-confirm")]);
      assert.match(page.url(), /\/auth\/login/);
      await assert.rejects(services.auth.verifySession(session.token));
      const admin = await User.create({
        name: "API browser admin",
        username: "api_browser_admin",
        email: "browser-admin@example.invalid",
        role: "admin",
        passwordHash: "unused",
        settings: { loginAlerts: false },
        emailVerification: { verified: true }
      });
      const adminSession = await services.auth.createSession(admin, {
        ip: "127.0.0.1",
        get: () => "Admin browser fixture"
      });
      await page.setCookie(...(await sessionCookies(base, adminSession.token)));
      await page.goto(base + "/profile", { waitUntil: "networkidle0" });
      await page.waitForSelector("[data-profile-email-form]");
      await page.$eval("#profile-admin-email", el => {
        el.value = "browser-admin-new@example.invalid";
      });
      await page.click('[data-profile-email-form] [type="submit"]');
      await page.waitForSelector(".swal2-confirm", { visible: true });
      const changed = page.waitForResponse(
        response => response.url().endsWith("/api/auth/email") && response.request().method() === "PATCH"
      );
      await page.click(".swal2-confirm");
      assert.equal((await changed).status(), 200);
      await page.waitForNavigation({ waitUntil: "domcontentloaded" });
      await page.waitForFunction(
        () => document.querySelector("#profile-admin-email")?.value === "browser-admin-new@example.invalid"
      );
      assert.equal(
        (await services.auth.verifySession(adminSession.token)).user.email,
        "browser-admin-new@example.invalid"
      );
      assert.deepEqual(errors, []);
    } finally {
      if (browser && process.env.ACCOUNT_OPENAPI_ARTIFACT_DIR)
        for (const open of await browser.pages())
          await open
            .screenshot({
              path: path.join(process.env.ACCOUNT_OPENAPI_ARTIFACT_DIR, "account-last.png"),
              fullPage: true
            })
            .catch(() => {});
      await browser?.close();
      services.realtime.close();
      await services.realtimeCluster.stop();
      await services.cache.stop();
      services.apiManagement.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
