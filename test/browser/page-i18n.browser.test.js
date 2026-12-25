"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");
const i18n = require("../../services/i18n");
const cluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");

test(
  "page-scoped i18n: vi/en login, real authenticated AJAX navigation, Admin scope isolation",
  {
    skip: !process.env.PAGE_I18N_MONGO_URI && "requires disposable replica set PAGE_I18N_MONGO_URI",
    timeout: 120000
  },
  async () => {
    const uri = process.env.PAGE_I18N_MONGO_URI;
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:37067\/page_i18n_ci$/);
    await mongoose.connect(uri, { dbName: "page_i18n_ci" });
    const prior = globalThis.configs;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "page-i18n-"));
    const previousDir = process.env.LOCALES_RUNTIME_DIR;
    process.env.LOCALES_RUNTIME_DIR = dir;
    let browser, server;
    try {
      await mongoose.connection.dropDatabase();
      globalThis.configs = {
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        app_name: "Test App",
        site_language: "vi"
      };
      const users = await User.create(
        ["admin", "user"].map(role => ({
          name: role,
          username: "i18n_" + role,
          email: role + "@example.invalid",
          role,
          passwordHash: "unused",
          settings: { loginAlerts: false }
        }))
      );
      const sessions = [];
      for (const user of users)
        sessions.push(
          await services.auth.createSession(user, { cookies: {}, get: () => "i18n test", ip: "127.0.0.1" })
        );
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      services.realtime.init(server);
      const origin = "http://127.0.0.1:" + server.address().port;
      globalThis.configs.site_url = origin;
      const home = await fetch(origin + "/");
      assert.equal(home.status, 200);
      const html = await home.text();
      assert.match(html, /src="\/api\/system\/translations\.js\?scope=/);
      assert.doesNotMatch(html, /data-core-i18n|data-addon-i18n-json|"messages":|frontend\.scripts\.try_again/);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const errors = [],
        refreshes = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("request", request => {
        if (request.url().includes("/api/system/translations")) refreshes.push(request.url());
      });
      for (const lang of ["vi", "en"]) {
        for (const width of [320, 390, 1280]) {
          await page.setViewport({ width, height: 844 });
          await page.setCookie({ name: "lang", value: lang, url: origin });
          await page.goto(origin + "/auth/login", { waitUntil: "networkidle0" });
          const state = await page.evaluate(async () => {
            const scope = new URL(document.querySelector("script[data-app-i18n-boot]").src).searchParams.get("scope");
            const response = await fetch("/api/system/translations?scope=" + encodeURIComponent(scope));
            const bundle = (await response.json()).data;
            return {
              keys: Object.keys(bundle.messages),
              lang: App.i18n.language,
              text: App.t("frontend.scripts.try_again")
            };
          });
          assert.equal(state.lang, lang);
          assert.ok(state.keys.length < 100);
          assert.ok(!state.keys.some(key => /^(log_format|database_explorer|admin_ai)\./.test(key)));
          assert.notEqual(state.text, "frontend.scripts.try_again");
          const status = await page.evaluate(() => fetch("/api/system/translations").then(response => response.status));
          assert.equal(status, 403);
        }
      }
      await page.setCookie(...(await sessionCookies(origin, sessions[1].token)));
      for (const lang of ["vi", "en"]) {
        await page.setCookie({ name: "lang", value: lang, url: origin });
        await page.goto(origin + "/wallet", { waitUntil: "networkidle0" });
        await page.waitForFunction(() => typeof App.navigate === "function");
        const before = refreshes.length;
        await page.evaluate(() => {
          window.__i18nDocument = "retained";
          return App.navigate("/shop");
        });
        await page.waitForFunction(() => location.pathname === "/shop" && !!document.querySelector("[data-shop-page]"));
        assert.equal(await page.evaluate(() => window.__i18nDocument), "retained");
        assert.equal(await page.evaluate(() => App.t("shop.title")), i18n.translate(lang, "shop.title"));
        assert.equal(await page.evaluate(() => App.t("log_format.cache_initialized")), "log_format.cache_initialized");
        await page.evaluate(() => App.navigate("/wallet"));
        await page.waitForFunction(
          () => location.pathname === "/wallet" && !!document.querySelector("[data-wallet-page]")
        );
        assert.equal(await page.evaluate(() => App.t("wallet.my_wallet")), i18n.translate(lang, "wallet.my_wallet"));
        const visited = refreshes.length;
        assert.ok(visited > before && visited <= before + 2);
        assert.equal(await page.evaluate(() => App.navigate("/shop")), true);
        assert.equal(await page.evaluate(() => App.t("shop.title")), i18n.translate(lang, "shop.title"));
        assert.equal(refreshes.length, visited, "revisiting a matching page scope reuses translations");
        assert.ok(refreshes.slice(before).every(url => new URL(url).pathname === "/api/system/translations"));
        assert.equal(await page.evaluate(() => document.querySelector("[data-core-i18n]")), null);
      }
      await page.setCookie(...(await sessionCookies(origin, sessions[0].token)));
      await page.goto(origin + "/admin?tab=users", { waitUntil: "networkidle0" });
      await page.waitForFunction(() => !!App.ui?.remoteTable);
      const scope = await page.evaluate(() =>
        new URL(document.querySelector("script[data-app-i18n-boot]").src).searchParams.get("scope")
      );
      await page.waitForFunction(() => App.t("frontend.users.disabled") !== "frontend.users.disabled");
      assert.equal(await page.evaluate(() => App.t("language_catalog.publish")), "language_catalog.publish");
      const moduleSrc = "/api/admin/assets/js/language-editor.js";
      const result = await page.evaluate(async src => {
        await Promise.all([App.i18n.loadModule(src), App.i18n.loadModule(src)]);
        const calls = performance
          .getEntriesByType("resource")
          .filter(entry => entry.name.includes(src + "?scope=")).length;
        await App.refreshTranslations();
        return { calls, publish: App.t("language_catalog.publish") };
      }, moduleSrc);
      assert.deepEqual(result, { calls: 1, publish: i18n.translate("en", "language_catalog.publish") });
      assert.equal((await fetch(origin + moduleSrc + "?scope=" + encodeURIComponent(scope))).status, 401);
      for (const suffix of ["", ".js"]) {
        const blocked = await fetch(
          origin + "/api/system/translations" + suffix + "?scope=" + encodeURIComponent(scope)
        );
        assert.equal(blocked.status, 403);
      }
      for (const lang of ["vi", "en"]) {
        await page.setCookie({ name: "lang", value: lang, url: origin });
        await page.goto(origin + "/admin?tab=languages", { waitUntil: "networkidle0" });
        await page.waitForSelector("[data-translation-key]");
        await page.$eval("[data-lara-import]", input => (input.closest("details").open = true));
        assert.equal(
          await page.$eval("[data-lara-import]", input => input.closest("label").querySelector("span").textContent),
          i18n.translate(lang, "language_auto.lara_import")
        );
        const saveText = await page.$eval("[data-language-save]", button => button.textContent);
        assert.equal(saveText, i18n.translate(lang, "language_catalog.draft"));
        for (const width of [320, 390, 1280]) {
          await page.setViewport({ width, height: 844 });
          for (const mode of ["dark", "light"]) {
            const layout = await page.evaluate(theme => {
              document.documentElement.dataset.bsTheme = theme;
              const panel = document.querySelector("[data-language-editor]");
              return {
                overflow: panel.scrollWidth - panel.clientWidth,
                count: panel.querySelectorAll("[data-translation-key]").length
              };
            }, mode);
            assert.equal(layout.count, 25);
            assert.ok(layout.overflow <= 1, JSON.stringify({ width, mode, lang, layout }));
          }
        }
      }
      const selector = '[data-translation-key="auth.remember_me"]';
      const search = "[data-translation-search]";
      await page.type(search, "auth.remember_me");
      await page.waitForSelector(selector);
      await page.$eval(selector, input => {
        input.value = "Draft A";
        input.dispatchEvent(new Event("input"));
      });
      await page.$eval(search, input => {
        input.value = "auth.password_min";
        input.dispatchEvent(new Event("input"));
      });
      const password = '[data-translation-key="auth.password_min"]';
      await page.waitForSelector(password);
      await page.$eval(password, input => {
        input.value = "Draft B {{min}}";
        input.dispatchEvent(new Event("input"));
      });
      await page.click("[data-language-save]");
      await page.waitForSelector("[data-language-publish]", { visible: true });
      assert.notEqual(i18n.translate("vi", "auth.remember_me"), "Draft A");
      await page.reload({ waitUntil: "networkidle0" });
      await page.waitForSelector("[data-language-publish]", { visible: true });
      assert.equal(await page.$eval(selector, input => input.value), "Draft A");
      assert.equal(await page.$eval(password, input => input.value), "Draft B {{min}}");
      await page.click("[data-language-publish]");
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await page.click(".swal2-confirm");
      await page.waitForFunction(() => document.querySelector("[data-language-publish]")?.parentElement.hidden);
      assert.equal(i18n.translate("vi", "auth.remember_me"), "Draft A");
      await services.config.setMany(
        Object.entries(globalThis.configs).map(([key, value]) => ({ key, value, type: typeof value }))
      );
      const file = path.join(dir, "lara.json");
      fs.writeFileSync(file, JSON.stringify([{ id: "import-fixture-id", secret: "import-fixture-secret" }]));
      const upload = await page.$("[data-lara-import]");
      await upload.evaluate(input => (input.closest("details").open = true));
      await upload.uploadFile(file);
      await page.type('[data-lara-field="lara_id"]', "manual-fixture-id");
      await page.type('[data-lara-field="lara_secret"]', "manual-fixture-secret");
      const saveSettings = async () => {
        const response = page.waitForResponse(r => r.url().endsWith("/languages/translation/settings"));
        await upload.evaluate(input => input.form.requestSubmit());
        const res = await response;
        assert.equal(res.status(), 200);
        const data = (await res.json()).data;
        assert.doesNotMatch(JSON.stringify(data), /fixture-(id|secret)/);
        await page.waitForFunction(
          count => {
            const input = document.querySelector("[data-lara-import]");
            return (
              !input.disabled &&
              !input.files.length &&
              input.form.querySelectorAll('input[type="checkbox"]').length === count
            );
          },
          {},
          data.laraKeyRefs.length
        );
        return data.laraKeyRefs;
      };
      const refs = await saveSettings();
      assert.equal(refs.length, 2);
      assert.equal(await page.$eval('[data-lara-field="lara_secret"]', input => input.value), "");
      assert.equal(services.config.get("translation_lara_api_key"), "manual-fixture-id");
      const rows = await mongoose.connection
        .collection("configs")
        .find({ key: /^translation_lara_/ })
        .toArray();
      assert.equal(rows.length, 3);
      for (const row of rows) {
        assert.equal(row.public, false);
        assert.match(row.value, /^v[12]\./);
      }
      await upload.evaluate(input => input.form.querySelector('input[type="checkbox"]').click());
      const saving = saveSettings();
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await page.click(".swal2-confirm");
      assert.deepEqual(await saving, refs.slice(1));
      assert.equal(services.config.get("translation_lara_api_key"), "import-fixture-id");
      assert.equal(services.config.get("translation_lara_secret"), "import-fixture-secret");
      assert.deepEqual(errors, []);
      console.log("PASS: vi/en × 320/390/1280, scoped wallet/shop AJAX, Admin/guest scope isolation");
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
      globalThis.configs = prior;
      if (previousDir) process.env.LOCALES_RUNTIME_DIR = previousDir;
      else delete process.env.LOCALES_RUNTIME_DIR;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
