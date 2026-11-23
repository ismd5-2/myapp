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
  Model = require("../../models/SiteSeo"),
  services = require("../../services"),
  seo = require("../../services/seoManagement"),
  validation = require("../../services/seoValidation");
const { httpClient } = require("../helpers/core-client");
test(
  "UI3 SEO bounded history, retry, previews, pending confirmation and initial teardown matrix",
  {
    skip: !process.env.UI3_SEO_MONGO_URI && "requires disposable UI3_SEO_MONGO_URI",
    timeout: 240000
  },
  async t => {
    assert.equal(process.env.UI3_SEO_MONGO_URI, "mongodb://127.0.0.1:37149/app_ci");
    await mongoose.connect(process.env.UI3_SEO_MONGO_URI, { dbName: "app_ci_ui3_seo37", directConnection: true });
    let server, browser;
    const errors = [];
    try {
      await mongoose.connection.dropDatabase();
      await Config.create(
        Object.entries({ setup_completed: true, analytics_enabled: false, single_login_session: false }).map(
          ([key, value]) => ({ key, value, type: "boolean" })
        )
      );
      await services.config.load();
      const makeUser = (name, role, grants = []) =>
        User.create({
          name,
          username: name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role,
          permissions: { admin: grants },
          settings: { loginAlerts: false }
        });
      const admin = await makeUser("ui3_seo_admin", "admin"),
        reader = await makeUser("ui3_seo_reader", "user", ["seo.read"]),
        outsider = await makeUser("ui3_seo_none", "user");
      const config = validation.defaults();
      await Model.create({
        _id: "site",
        revision: 20,
        publishedRevision: 20,
        draft: config,
        published: config,
        history: Array.from({ length: 20 }, (_, i) => ({
          revision: 20 - i,
          at: new Date(),
          actor: admin._id,
          note: "<img src=x onerror=alert(1)>",
          config
        }))
      });
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(r => server.once("listening", r));
      const base = "http://127.0.0.1:" + server.address().port;
      services.realtime.init(server);
      const auth = await services.auth.createSession(admin, { get: () => "UI3 SEO", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const leave = async page => {
        await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
        await page.waitForSelector("[data-admin-users-body]");
      };
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext(),
              page = modalEditorInteractions(await context.newPage());
            page.on("pageerror", e => errors.push(e.message));
            await page.setViewport({ width, height: 844 });
            await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), theme);
            await page.setCookie(...(await sessionCookies(base, auth.token)), { name: "lang", value: lang, url: base });
            const retry = lang === "en" && theme === "dark" && width === 320;
            let failed = false;
            if (retry) {
              await page.setRequestInterception(true);
              page.on("request", r => {
                if (!failed && new URL(r.url()).pathname === "/api/admin/seo") {
                  void r.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ success: false, message: "Fixture retry" })
                  });
                } else void r.continue();
              });
            }
            await page.goto(base + "/admin?tab=seo", { waitUntil: "networkidle0" });
            if (retry) {
              await page.waitForSelector("[data-seo-retry]");
              failed = true;
              await page.click("[data-seo-retry]");
            }
            await page.waitForSelector('[data-seo-tab="history"]');
            await page.waitForFunction(() => App.socket?.connected);
            await page.$eval('[data-seo-tab="history"]', e => e.click());
            assert.equal(await page.$$eval("[data-seo-version]", els => els.length), 20);
            assert.equal(await page.$$eval("[data-seo-history] img", els => els.length), 0);
            assert.equal(await page.$eval("[data-seo-history]", el => el.textContent.includes("<img")), true);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
            if (lang === "vi" && theme === "light" && width === 390) {
              await page.$eval('[data-seo-tab="bulk_edit"]', element => element.click());
              const bulk = '[data-seo-pane="bulk_edit"]';
              await page.waitForSelector(bulk + " fieldset input", { visible: true });
              await page.evaluate(selector => {
                const host = document.querySelector(selector);
                host.querySelector("fieldset input").checked = true;
                const checkbox = [...host.querySelectorAll('input[type="checkbox"]')].find(x => !x.closest("fieldset"));
                checkbox.checked = true;
                host.querySelector('input[aria-label="' + App.t("seo_manager.meta_title") + '"]').value =
                  "Title reviewed in bulk";
              }, bulk);
              const preview = page.waitForResponse(r => r.url().endsWith("/seo/bulk/preview"));
              await page.$eval(bulk + " button", button => button.click());
              assert.equal((await preview).status(), 200);
              await page.waitForFunction(
                sel => document.querySelector(sel)?.textContent.includes("Title reviewed in bulk"),
                {},
                bulk
              );
              await page.$eval(bulk + " button:last-child", button => button.click());
              await page.waitForSelector(".swal2-confirm", { visible: true });
              const save = page.waitForResponse(r => r.url().endsWith("/seo/save"));
              await page.click(".swal2-confirm");
              assert.equal((await save).status(), 200);
              assert.equal(
                (await seo.get()).draft.pages.find(page => page.path === "/").title,
                "Title reviewed in bulk"
              );
              await page.$eval('[data-seo-tab="search_console"]', element => element.click());
              const search = '[data-seo-pane="search_console"]';
              const probe = page.waitForResponse(r => r.url().includes("/seo/search-console?days="));
              await page.$eval(search + " button", button => button.click());
              assert.equal((await probe).status(), 200);
              await page.waitForFunction(
                sel => document.querySelector(sel)?.textContent.includes(App.t("seo_manager.gsc_unconfigured")),
                {},
                search
              );
              await page.$eval('[data-seo-tab="history"]', element => element.click());
            }
            await page.screenshot({ path: "/tmp/ui3-seo37-" + lang + "-" + theme + "-" + width + ".png" });
            if (lang === "vi" && theme === "light" && width === 1280) {
              const writes = [];
              page.on("request", r => {
                if (r.url().endsWith("/seo/restore")) writes.push(r.url());
              });
              await page.evaluate(() => {
                App.confirm = () => new Promise(resolve => (window.seoConfirmResolve = resolve));
                document.querySelector("[data-seo-version] button").click();
              });
              await page.waitForFunction(() => typeof seoConfirmResolve === "function");
              await leave(page);
              await page.evaluate(() => seoConfirmResolve(true));
              await page.waitForNetworkIdle({ idleTime: 300 });
              assert.equal(writes.length, 0, "departed confirmation must not submit restore");
            }
            if (retry) {
              // A read-only POST preview must share page cleanup.
              await page.evaluate(() => {
                window.seoOriginal = App.request;
                window.seoPending = [];
                App.request = (url, options = {}) =>
                  url.endsWith("/seo/preview")
                    ? new Promise(resolve => seoPending.push({ resolve, signal: options.signal }))
                    : seoOriginal(url, options);
                document.querySelector("[data-seo-preview-action]").click();
              });
              await page.waitForFunction(() => seoPending.length === 1);
              await leave(page);
              assert.equal(await page.evaluate(() => seoPending[0].signal.aborted), true);
              await page.evaluate(() => {
                seoPending[0].resolve({ data: {} });
                App.request = seoOriginal;
              });
              assert.equal(await page.evaluate(() => App.socket.listeners("seo:changed").length), 0);
              // Re-enter with an unresolved initial GET, then depart before it settles.
              await page.$eval('[data-admin-tab="site"]', e => e.click());
              await page.waitForSelector('[data-admin-subtab="seo"]');
              await page.evaluate(() => {
                window.seoInitial = [];
                App.request = (url, options = {}) =>
                  url === "/api/admin/seo"
                    ? new Promise(resolve => seoInitial.push({ resolve, signal: options.signal }))
                    : seoOriginal(url, options);
                document.querySelector('[data-admin-subtab="seo"]').click();
              });
              await page.waitForFunction(() => seoInitial.length === 1);
              await leave(page);
              assert.equal(await page.evaluate(() => seoInitial[0].signal.aborted), true);
              await page.evaluate(
                data => {
                  seoInitial[0].resolve({ data });
                  App.request = seoOriginal;
                },
                await seo.get()
              );
              await page.waitForNetworkIdle({ idleTime: 300 });
              assert.equal(await page.evaluate(() => App.socket.listeners("seo:changed").length), 0);
              assert.equal(await page.$$eval("[data-seo-history]", els => els.length), 0);
            }
            await context.close();
            t.diagnostic(lang + "/" + theme + "/" + width + " PASS");
          }
      for (const user of [reader, outsider]) {
        const session = await services.auth.createSession(user, { get: () => "UI3 SEO ACL", ip: "127.0.0.1" }),
          client = await httpClient(base, session.token);
        assert.equal((await client.request("/api/admin/seo")).status, user === reader ? 200 : 403);
        assert.equal(
          (
            await client.request("/api/admin/seo/save", "POST", {
              revision: 20,
              requestId: require("crypto").randomUUID(),
              draft: config
            })
          ).status,
          403
        );
        if (user === reader) {
          const page = modalEditorInteractions(await browser.newPage());
          await page.setCookie(...(await sessionCookies(base, session.token)));
          await page.goto(base + "/admin?tab=seo", { waitUntil: "networkidle0" });
          await page.waitForSelector("[data-seo-version]");
          assert.equal(
            await page.$$eval("[data-seo-save],[data-seo-publish],[data-seo-version] button", els => els.length),
            0
          );
          await page.close();
        }
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server?.listening) await new Promise(r => server.close(r));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
