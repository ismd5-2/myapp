"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const SiteLayout = require("../../models/SiteLayout");
const services = require("../../services");
const manager = require("../../services/addons/manager");
const native = require("../../services/addons/native");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");
const limiter = require("../../middleware/rateLimit");
const { httpClient } = require("../helpers/core-client");

test(
  "N5 real public/profile/installed standalone: AJAX vs native, CSP/SEO, guest/auth, themes and history",
  { timeout: 600000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
    const oldRoot = process.env.ADDON_ROOT,
      oldUrl = process.env.APP_URL;
    const addonRoot = await fs.mkdtemp(path.join(os.tmpdir(), "navigation-n5-"));
    process.env.ADDON_ROOT = addonRoot;
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_navigation_n5_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_language", value: "vi", type: "string" },
        { key: "site_logo", value: "/media/logos/favicon.ico", type: "string" }
      ]);
      await services.config.load();
      await SiteLayout.create({
        _id: "site",
        published: {
          pages: [
            {
              slug: "n5-one",
              enabled: true,
              visibility: "public",
              title: "Public one",
              html: '<h1 data-n5-public="one">Public one</h1><a href="/p/n5-two?from=link#second">Second page</a>'
            },
            {
              slug: "n5-two",
              enabled: true,
              visibility: "public",
              title: "Public two",
              html: '<h1 data-n5-public="two" id="second">Public two</h1>'
            },
            {
              slug: "n5-private",
              enabled: true,
              visibility: "authenticated",
              title: "Private",
              html: "<h1>N5 private content</h1>"
            }
          ]
        }
      });
      const owner = await User.create({
        name: "N5 Owner",
        username: "n5_owner",
        email: "n5_owner@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(owner, { get: () => "N5 browser", ip: "127.0.0.1" });
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      async function open(auth, width, lang, theme, route = "/") {
        limiter.reset();
        await services.config.set("site_theme", theme);
        const context = await browser.createBrowserContext(),
          page = await context.newPage();
        await page.setViewport({ width, height: 850, deviceScaleFactor: 1 });
        await page.evaluateOnNewDocument(theme => {
          if (window !== window.top) return;
          window.n5Boot = Math.random();
          window.n5Violations = [];
          localStorage.setItem("data-bs-theme", theme);
          document.addEventListener("securitypolicyviolation", e => window.n5Violations.push(e.violatedDirective));
        }, theme);
        page.on("pageerror", e => errors.push(e.message));
        await page.setCookie(
          { name: "lang", value: lang, url: base },
          ...(auth ? [...(await sessionCookies(base, session.token))] : [])
        );
        await page.goto(base + route, { waitUntil: "networkidle0" });
        return { page, context };
      }
      async function ajax(page, route, selector) {
        limiter.reset();
        const boot = await page.evaluate(() => window.n5Boot);
        await page.evaluate(route => App.navigate(route), route);
        await page.waitForSelector(selector);
        await page.waitForNetworkIdle({ idleTime: 200 });
        await page.waitForFunction(
          () =>
            !document.querySelector(".page-loader") ||
            getComputedStyle(document.querySelector(".page-loader")).display === "none"
        );
        assert.equal(await page.evaluate(() => window.n5Boot), boot, route + " must use AJAX");
        assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1), true);
      }
      async function full(page, route, selector) {
        limiter.reset();
        const boot = await page.evaluate(() => window.n5Boot);
        const loaded = page.waitForNavigation({ waitUntil: "networkidle0" });
        await page.evaluate(route => App.navigate(route), route);
        await loaded;
        await page.waitForSelector(selector);
        assert.notEqual(await page.evaluate(() => window.n5Boot), boot, route + " must use native document");
      }
      for (const width of [320, 390])
        for (const lang of ["vi", "en"])
          for (const theme of ["light", "dark"]) {
            const { page, context } = await open(false, width, lang, theme);
            await ajax(page, "/p/n5-one", "[data-n5-public=one]");
            await page.locator('a[href="/p/n5-two?from=link#second"]').click();
            await page.waitForSelector("[data-n5-public=two]");
            assert.equal(new URL(page.url()).hash, "#second");
            await page.goBack();
            await page.waitForSelector("[data-n5-public=one]");
            await page.goForward();
            await page.waitForSelector("[data-n5-public=two]");
            assert.equal(await page.evaluate(() => document.documentElement.dataset.bsTheme), theme);
            assert.deepEqual(await page.evaluate(() => window.n5Violations), []);
            await full(page, "/p/n5-private", "form");
            assert.match(new URL(page.url()).pathname, /auth\/login/);
            await context.close();
          }
      const archive = await require("../../services/addons/example")("personal-profile");
      const inspected = await manager.inspect(archive.toString("base64"));
      await manager.install(
        {
          archive: archive.toString("base64"),
          digest: inspected.digest,
          capabilityApproval: inspected.capabilityDiff.fingerprint
        },
        owner._id,
        { source: "library" }
      );
      await manager.enabled("personal-profile", true);
      const client = await httpClient(base, session.token);
      let state = (await client.request("/api/addons/personal-profile/me")).payload.data;
      state.draft.slug = "n5-owner";
      state.draft.title = "Published N5 profile";
      state.draft.bio = "Published biography";
      state.draft.sections = [{ heading: "Public section", body: "Published text", visible: true }];
      state = (
        await client.request("/api/addons/personal-profile/draft", "PUT", {
          version: state.version,
          content: state.draft
        })
      ).payload.data;
      assert.equal(
        (
          await client.request("/api/addons/personal-profile/publish", "POST", {
            version: state.version,
            confirm: true
          })
        ).status,
        200
      );
      assert.equal(
        (await client.request("/api/addons/personal-profile/homepage", "PUT", { enabled: true, confirm: true })).status,
        200
      );
      const standalone = await fetch(base + "/", {
        headers: { "X-Requested-Page": "ajax", "X-App-From-Layout": "metronic", "X-App-From-Scope": "appearance" }
      });
      assert.equal(standalone.headers.get("x-app-layout"), "standalone");
      assert.equal(standalone.headers.get("x-app-page-mode"), "document");
      assert.match(standalone.headers.get("content-security-policy"), /frame-src https:\/\/www.youtube-nocookie.com/);
      assert.ok(standalone.headers.get("link")?.includes('rel="canonical"'));
      for (const width of [320, 390])
        for (const lang of ["vi", "en"])
          for (const theme of ["light", "dark"])
            for (const auth of [false, true]) {
              const { page, context } = await open(auth, width, lang, theme);
              assert.equal(await page.evaluate(() => App.navigationMode), "native");
              assert.equal(await page.$("#kt_app_content_container"), null);
              assert.equal(await page.evaluate(() => document.documentElement.lang), lang);
              assert.equal(await page.evaluate(() => document.documentElement.dataset.bsTheme), theme);
              assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1), true);
              assert.equal(await page.$eval('meta[name="description"]', el => el.content), "Published biography");
              assert.deepEqual(await page.evaluate(() => window.n5Violations), []);
              if (auth) {
                await full(page, "/app", "[data-mobile-dashboard]");
                await ajax(page, "/profile", "[data-account-tabs]");
                const profileBoot = await page.evaluate(() => window.n5Boot);
                await page.locator('[data-account-tab="security"]').click();
                await page.waitForFunction(
                  () =>
                    document.querySelector('[data-account-tab="security"]')?.getAttribute("aria-selected") === "true"
                );
                assert.equal(await page.evaluate(() => window.n5Boot), profileBoot);
                await page.goBack();
                await page.waitForFunction(
                  () => document.querySelector('[data-account-tab="profile"]')?.getAttribute("aria-selected") === "true"
                );
                await page.goForward();
                await page.waitForFunction(
                  () =>
                    document.querySelector('[data-account-tab="security"]')?.getAttribute("aria-selected") === "true"
                );
                for (const tab of [
                  "security",
                  "notifications",
                  "activity",
                  "profile",
                  "activity",
                  "security",
                  "profile"
                ]) {
                  await ajax(page, "/profile" + (tab === "profile" ? "" : "?tab=" + tab), "[data-account-tabs]");
                  assert.equal(
                    await page.$eval('[data-account-tab="' + tab + '"]', el => el.getAttribute("aria-selected")),
                    "true"
                  );
                  const listeners = await page.evaluate(() => App.socket?.listeners("account:activity").length || 0);
                  assert.equal(listeners, tab === "activity" ? 1 : 0);
                }
                await page.type('[data-profile-form] [name="name"]', " draft");
                await page.evaluate(() => {
                  window.n5Pending = App.navigate("/profile?tab=security");
                });
                await page.waitForSelector(".swal2-cancel");
                // Wait for the animated Metronic/SweetAlert button to stabilize before clicking.
                await page.locator(".swal2-cancel").click();
                await page.evaluate(() => window.n5Pending);
                assert.equal(new URL(page.url()).searchParams.get("tab"), null);
                await page.$eval('[data-profile-form] [name="name"]', el => {
                  el.value = el.form.dataset.originalName;
                  el.dispatchEvent(new Event("input", { bubbles: true }));
                });
                await full(page, "/", ".profile-public");
                if (process.env.N5_EVIDENCE_DIR && lang === "en" && theme === "dark") {
                  await fs.mkdir(process.env.N5_EVIDENCE_DIR, { recursive: true });
                  await page.screenshot({ path: process.env.N5_EVIDENCE_DIR + "/" + width + "-en-dark-profile.png" });
                }
              } else {
                await full(page, "/profile", "form");
                assert.match(new URL(page.url()).pathname, /auth\/login/);
              }
              await context.close();
            }
      const preview = await open(true, 390, "en", "light", "/api/addons/personal-profile/preview");
      assert.equal(await preview.page.$eval('meta[name="robots"]', el => el.content), "noindex,nofollow");
      assert.equal(await preview.page.$eval('meta[name="app-csp-scope"]', el => el.content), "protected");
      assert.match(await preview.page.$eval(".profile-preview", el => el.textContent), /Private preview/);
      assert.deepEqual(await preview.page.evaluate(() => window.n5Violations), []);
      await preview.context.close();
      assert.deepEqual(errors, []);
    } catch (error) {
      console.log("N5 diagnostic", { message: error.message, stack: error.stack });
      throw error;
    } finally {
      await browser?.close();
      await native.stop();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      if (oldRoot === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = oldRoot;
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
      await fs.rm(addonRoot, { recursive: true, force: true });
    }
  }
);
