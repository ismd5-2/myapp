"use strict";
const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  User = require("../../models/User"),
  Config = require("../../models/Config"),
  services = require("../../services"),
  cache = require("../../services/cache"),
  cluster = require("../../services/realtimeCluster"),
  limiter = require("../../middleware/rateLimit");
test(
  "UI5 actual profile and Layout Studio: consented image save, multiple assets, rich draft blocks and AJAX cleanup",
  { timeout: 180000 },
  async () => {
    assert.match(
      process.env.MONGO_URI || "",
      /^mongodb:\/\/127\.0\.0\.1:(?:37249\/app_ci_ui5_media\?directConnection=true|27017\/app_ci(?:_ui5_media)?(?:\?directConnection=true)?)$/
    );
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui5_media" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1"),
      previous = process.env.APP_URL;
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const user = await User.create({
        name: "UI5 media owner",
        username: "ui5_media",
        email: "ui5-media@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(user, { get: () => "UI5 media fixture", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const choose = async (page, selector, files) =>
        page.evaluate(
          (selector, files) => {
            const input = document.querySelector(selector),
              transfer = new DataTransfer();
            files.forEach(file => transfer.items.add(new File([file.content], file.name, { type: file.type })));
            input.files = transfer.files;
            input.dispatchEvent(new Event("change", { bubbles: true }));
          },
          selector,
          files
        );
      for (const lang of ["vi", "en"])
        for (const mode of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            limiter.reset();
            const ctx = await browser.createBrowserContext(),
              page = modalEditorInteractions(await ctx.newPage()),
              errors = [],
              writes = [];
            await page.setViewport({ width, height: 900 });
            await page.evaluateOnNewDocument(mode => localStorage.setItem("data-bs-theme", mode), mode);
            await page.setCookie(...(await sessionCookies(base, session.token)), {
              name: "lang",
              value: lang,
              url: base
            });
            page.on("pageerror", e => errors.push(e.message));
            const slowTab = lang === "vi" && mode === "light" && width === 320;
            let delayedTab = false;
            let failSecondAsset = true;
            await page.setRequestInterception(true);
            page.on("request", async request => {
              if (
                slowTab &&
                request.url() === base + "/profile?tab=security" &&
                request.headers()["x-requested-page"] === "ajax"
              ) {
                // Hold the fragment past the 500 ms reload deadline while the profile is still mounted.
                delayedTab = true;
                await new Promise(resolve => setTimeout(resolve, 800));
              }
              if (request.method() === "POST" && /\/api\/(auth\/avatar|admin\/site-assets)$/.test(request.url())) {
                writes.push({
                  url: request.url(),
                  body: JSON.parse(request.postData()),
                  csrf: request.headers()["x-csrf-token"]
                });
                if (writes.at(-1).body.name === "two.png" && failSecondAsset) {
                  failSecondAsset = false;
                  return request.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ status: false, message: "UI5 controlled retry" })
                  });
                }
                return request.respond({
                  status: 200,
                  contentType: "application/json",
                  body: JSON.stringify({ status: true, data: { url: "/uploads/ui5-test-only.png" } })
                });
              }
              return request.continue();
            });
            await page.goto(base + "/profile", { waitUntil: "load" });
            await page.waitForFunction(() => !!window.App?.profileInfoRegistered);
            await choose(page, "[data-profile-avatar-input]", [
              { name: "avatar.png", type: "image/png", content: "test-only-image" }
            ]);
            await page.waitForFunction(() => !document.querySelector("[data-profile-avatar-save]").disabled);
            if (lang === "vi" && mode === "dark" && width === 390)
              await page.screenshot({ path: "/tmp/ui5-profile-390.png", fullPage: true });
            assert.equal(
              await page.evaluate(async () => {
                await document.fonts.ready;
                const save = document.querySelector("[data-profile-avatar-save]").getBoundingClientRect();
                const cancel = document.querySelector('[data-kt-image-input-action="cancel"]').getBoundingClientRect();
                return cancel.left >= save.right && Math.abs(cancel.top - save.top) < 1;
              }),
              true,
              "Save/Cancel stay aligned without vendor overlay transforms"
            );
            assert.equal(writes.length, 0, "selection never saves avatar");
            await page.click('[data-kt-image-input-action="cancel"]');
            assert.equal(writes.length, 0);
            assert.equal(await page.$eval("[data-profile-avatar-save]", e => e.disabled), true);
            await choose(page, "[data-profile-avatar-input]", [
              { name: "avatar.png", type: "image/png", content: "test-only-image" }
            ]);
            await page.waitForFunction(() => !document.querySelector("[data-profile-avatar-save]").disabled);
            await page.click("[data-profile-avatar-save]");
            await page.waitForSelector(".app-toast-success");
            assert.equal(writes.length, 1);
            assert.ok(writes[0].csrf);
            assert.match(writes[0].body.data, /^data:image\/png;base64,/);
            const originalDocument = await page.evaluate(() => performance.timeOrigin);
            assert.equal(await page.evaluate(() => App.navigate("/profile?tab=security")), true);
            assert.equal(delayedTab, slowTab);
            if (!slowTab) await new Promise(resolve => setTimeout(resolve, 550));
            assert.equal(await page.evaluate(() => performance.timeOrigin), originalDocument, "AJAX kept the document");
            assert.ok(await page.$('[data-account-tab="security"][aria-selected="true"]'));
            assert.match(page.url(), /tab=security/);
            limiter.reset();
            await page.goto(base + "/admin?tab=layout&editor=assets", { waitUntil: "load" });
            await page.waitForFunction(
              () => !!document.querySelector('[data-admin-view="layout"] [data-appearance-studio] .dropzone')?.dropzone
            );
            const [chooseFiles, richBlock] = await page.evaluate(() => [
              App.t("ui_media.choose_files"),
              App.t("ui_media.rich_block")
            ]);
            assert.notEqual(chooseFiles, "ui_media.choose_files");
            assert.notEqual(richBlock, "ui_media.rich_block");
            await choose(page, '[data-appearance-studio] input[type="file"]', [
              { name: "one.png", type: "image/png", content: "one" },
              { name: "two.png", type: "image/png", content: "two" }
            ]);
            assert.equal(writes.length, 1);
            await page.click("[data-ui5-upload]");
            await page.waitForSelector(".app-toast-error");
            await page.waitForFunction(() => !document.querySelector("[data-appearance-studio]").inert);
            assert.equal(writes.length, 3);
            assert.equal(
              await page.$$eval("[data-appearance-studio] .dropzone .btn-light-danger", list => list.length),
              1
            );
            await page.click("[data-ui5-upload]");
            await page.waitForFunction(() => document.querySelector("[data-appearance-studio]")?.inert === false);
            await page.waitForFunction(
              () =>
                document.querySelector("[data-appearance-studio] .dropzone")?.querySelectorAll(".btn-light-danger")
                  .length === 0
            );
            assert.equal(writes.length, 4);
            assert.deepEqual(
              writes.slice(1).map(x => x.body.name),
              ["one.png", "two.png", "two.png"]
            );
            assert.ok(writes.every(x => x.csrf));
            // Existing navigation control opens homepage; rich block is explicit and never rewrites source automatically.
            await page.evaluate(() =>
              [...document.querySelectorAll("[data-appearance-studio] .nav [role=tab]")]
                .find(button => button.textContent === App.t("frontend.layout_editor.homepage"))
                .click()
            );
            await page.waitForSelector("[data-studio-source]");
            assert.equal(new URL(page.url()).searchParams.get("editor"), "homepage");
            await page.evaluate(() =>
              [...document.querySelectorAll("[data-appearance-studio] .dropdown-item")]
                .find(button => button.textContent === App.t("ui_media.rich_block"))
                .click()
            );
            await page.waitForSelector("[data-rich-block] .ql-editor");
            if (lang === "vi" && mode === "dark" && width === 390)
              await page.screenshot({ path: "/tmp/ui5-layout-rich-390.png", fullPage: true });
            const sourceBefore = await page.$eval("[data-studio-source]", e => e.value);
            await page.evaluate(() => {
              const q = document.querySelector("[data-rich-block] .ql-container").__quill;
              q.setText("UI5 rich block");
              q.formatText(0, 3, "bold", true);
            });
            assert.equal(await page.$eval("[data-studio-source]", e => e.value), sourceBefore);
            await page.evaluate(() =>
              [...document.querySelectorAll("[data-rich-block] button")]
                .find(button => button.textContent === App.t("ui_media.insert"))
                .click()
            );
            assert.match(await page.$eval("[data-studio-source]", e => e.value), /<strong>UI5<\/strong> rich block/);
            assert.equal(await page.$("[data-rich-block]"), null);
            assert.equal(writes.length, 4, "draft change does not publish");
            assert.equal(
              await page.evaluate(async () => {
                await document.fonts.ready;
                return document.documentElement.scrollWidth <= innerWidth + 1;
              }),
              true
            );
            assert.deepEqual(errors, []);
            await ctx.close();
            console.log(`UI5 actual media ${lang}/${mode}/${width} PASS`);
          }
      assert.equal((await User.findById(user._id)).avatar, "");
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      process.env.APP_URL = previous;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
