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
  async t => {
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
      assert.equal(
        await page.evaluate(() => fetch("/api/admin/languages/translation/lara").then(response => response.status)),
        403
      );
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
        await page.waitForSelector("[data-catalog-key]");
        assert.equal(await page.$("[data-translation-key]"), null);
        assert.equal(await page.$("[data-delete-key]"), null);
        await page.waitForFunction(() => document.querySelector('[data-language-row="vi"] img')?.naturalWidth > 0);
        assert.equal(
          await page.$eval('[data-language-row="vi"] img', image => image.getAttribute("src")),
          "/media/flags/vietnam.svg"
        );
        await page.click("[data-edit-key]");
        assert.equal((await page.$$("[data-translation-key]")).length, 1);
        await page.click("[data-edit-key]");
        assert.equal(await page.$("[data-translation-key]"), null);
        await page.$eval("[data-lara-import]", input => (input.closest("details").open = true));
        assert.equal(
          await page.$eval("[data-lara-import]", input => input.closest("label").querySelector("span").textContent),
          i18n.translate(lang, "language_auto.lara_import")
        );
        assert.equal(
          await page.$$eval("[data-automatic-translation] [data-translation-mode]", radios => radios.length),
          3
        );
        assert.ok(await page.$("[data-automatic-translation] [data-translation-batch]"));
        assert.equal(await page.$eval('[data-language-enabled="vi"]', input => input.disabled && input.checked), true);
        assert.equal(await page.$eval('[data-language-enabled="en"]', input => !input.disabled && input.checked), true);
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
                count: panel.querySelectorAll("[data-catalog-key]").length
              };
            }, mode);
            assert.equal(layout.count, 25);
            assert.ok(layout.overflow <= 1, JSON.stringify({ width, mode, lang, layout }));
          }
        }
      }
      const languageSwitch = '[data-language-enabled="en"]';
      await page.click(languageSwitch);
      await page.waitForSelector(".swal2-cancel", { visible: true });
      await page.click(".swal2-cancel");
      await page.waitForSelector(".swal2-container", { hidden: true });
      await page.waitForFunction(sel => !document.querySelector(sel).closest("[inert]"), {}, languageSwitch);
      assert.equal(await page.$eval(languageSwitch, input => input.checked), true);
      await page.click(languageSwitch);
      await page.waitForSelector(".swal2-confirm", { visible: true });
      const switching = page.waitForResponse(r => r.url().endsWith("/languages/en/enabled"), { timeout: 8000 });
      await page.click(".swal2-confirm");
      assert.equal((await switching).status(), 200);
      await page.waitForSelector(".swal2-container", { hidden: true });
      await page.waitForFunction(
        sel => !document.querySelector(sel).checked && App.i18n.language === "vi",
        {},
        languageSwitch
      );
      const publicLanguages = async () =>
        (await (await fetch(origin + "/api/system/languages")).json()).data.map(row => row.code);
      assert.deepEqual(await publicLanguages(), ["vi"]);
      const offline = await page.evaluate(async () => {
        const r = await fetch("/api/admin/languages/en/export?format=json");
        return { status: r.status, code: (await r.json()).code };
      });
      assert.deepEqual(offline, { status: 200, code: "en" });
      await page.click(languageSwitch);
      await page.waitForFunction(
        sel => document.querySelector(sel).checked && App.i18n.language === "en",
        {},
        languageSwitch
      );
      assert.deepEqual(await publicLanguages(), ["vi", "en"]);
      const selector = '[data-translation-key="auth.remember_me"]';
      const search = "[data-translation-search]";
      await page.click("[data-translation-edit-mode]");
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
      await page.waitForSelector("[data-view-language-draft]", { visible: true });
      assert.equal(await page.$("[data-translation-key]"), null);
      await page.click("[data-view-language-draft]");
      await page.click("[data-translation-edit-mode]");
      await page.waitForSelector("[data-language-publish]", { visible: true });
      assert.equal(await page.$eval(selector, input => input.value), "Draft A");
      assert.equal(await page.$eval(password, input => input.value), "Draft B {{min}}");
      await page.click("[data-language-publish]");
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await page.click(".swal2-confirm");
      await page.waitForFunction(
        () =>
          !document.querySelector("[data-language-publish]") &&
          !document.querySelector("[data-language-editor]").inert &&
          !document.querySelector(".swal2-container")
      );
      assert.equal(i18n.translate("vi", "auth.remember_me"), "Draft A");
      await services.config.setMany(
        Object.entries(globalThis.configs).map(([key, value]) => ({ key, value, type: typeof value }))
      );
      const file = path.join(dir, "lara.json");
      fs.writeFileSync(file, JSON.stringify([{ id: "import-fixture-id", secret: "import-fixture-secret" }]));
      const upload = await page.$("[data-lara-import]");
      await upload.evaluate(input => (input.closest("details").open = true));
      await upload.evaluate(input => (input.form.querySelector("select").value = "lara"));
      await upload.uploadFile(file);
      await page.type('[data-lara-field="lara_id"]', "manual-fixture-id");
      await page.type('[data-lara-field="lara_secret"]', "manual-fixture-secret");
      const saveSettings = async () => {
        await page.waitForFunction(() => !document.querySelector("[data-language-editor]").inert);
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
              (!input.form.querySelector("[data-lara-saved]").open ||
                input.form.querySelectorAll('input[type="checkbox"]').length === count)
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
      assert.equal(await page.$eval("[data-lara-saved]", details => details.open), false);
      assert.equal(await page.$("[data-lara-key]"), null);
      await page.click("[data-lara-saved] > summary");
      const first = '[data-lara-key="' + refs[0] + '"]';
      const second = '[data-lara-key="' + refs[1] + '"]';
      const waitState = (selector, state) =>
        page.waitForSelector(selector + ' [data-lara-state="' + state + '"]', { visible: true, timeout: 8000 });
      await waitState(first, "next");
      await waitState(second, "ready");
      assert.equal(await page.$eval(second, card => card.open), false);
      await page.click(second + " > summary");
      assert.equal(await page.$eval(second, card => card.open), true);
      await page.$eval(second, card => {
        card.querySelector("details").open = true;
        card.querySelector('[data-lara-budget="limit"]').value = "2000";
        card.querySelector('[data-lara-budget="remaining"]').value = "75";
        card.querySelector('[data-lara-budget="resetDay"]').value = "31";
      });
      assert.deepEqual(await saveSettings(), refs);
      await page.waitForFunction(
        sel => document.querySelector(sel + " progress")?.value === 75,
        { timeout: 8000 },
        second
      );
      const translation = require("../../services/languageTranslation");
      assert.equal(translation.settings().provider, "lara");
      const gate = Promise.withResolvers();
      const sdk = t.mock.method(require("@translated/lara").Translator.prototype, "translate", async function (text) {
        if (this.client.accessKey.id === "manual-fixture-id") {
          await gate.promise;
          throw Object.assign(new Error(), { statusCode: 402 });
        }
        if (text === "Wait") throw Object.assign(new Error(), { statusCode: 429 });
        return { translation: "Bonjour" };
      });
      await page.$eval(second, card => {
        card.querySelector("details").open = true;
        card.querySelector('[data-lara-budget="limit"]').value = "4000";
      });
      const call = () => translation.translate("Hi 🌎", "en", "fr");
      const pending = call();
      try {
        await waitState(first, "active");
      } finally {
        gate.resolve();
        await pending;
      }
      await waitState(first, "quota");
      await waitState(second, "next");
      await page.waitForFunction(
        sel => document.querySelector(sel + " progress")?.value === 71,
        { timeout: 8000 },
        second
      );
      assert.equal(await call(), "Bonjour");
      assert.equal(sdk.mock.callCount(), 2);
      assert.equal(await page.$eval(second + ' [data-lara-budget="limit"]', input => input.value), "4000");
      const usage = await page.evaluate(async () => {
        const response = await fetch("/api/admin/languages/translation/lara");
        return (await response.json()).data;
      });
      assert.doesNotMatch(JSON.stringify(usage), /fixture-(id|secret)|Bonjour|Hi 🌎/);
      assert.deepEqual(
        usage.rows.map(row => row.ref),
        refs
      );
      assert.equal(usage.rows[0].remaining, 0);
      assert.ok(usage.rows[0].retryAt - usage.now > 23 * 3600000);
      assert.equal(usage.rows[1].limit, 2000);
      assert.equal(usage.rows[1].resetDay, 31);
      assert.equal(usage.rows[1].remaining, 71);
      assert.ok(usage.rows[1].lastUsedAt);
      assert.equal(usage.rows[1].activeUntil, null);
      // Another worker can pick up the job with an empty process cache.
      cache.clear("languages.quotas");
      await Promise.all(["un", "deux"].map(text => translation.translate(text, "en", "fr")));
      assert.equal(sdk.mock.callCount(), 4);
      assert.equal((await translation.usage()).rows[1].remaining, 65);
      await assert.rejects(translation.translate("Wait", "en", "fr"), { quota: true });
      await waitState(second, "rate");
      const limited = (await translation.usage()).rows[1];
      assert.ok(limited.retryAt > Date.now() && limited.retryAt <= Date.now() + 60000);
      assert.equal(limited.remaining, 65);
      for (const width of [320, 390, 1280]) {
        await page.setViewport({ width, height: 844 });
        for (const mode of ["dark", "light"]) {
          const overflow = await page.$eval(
            "[data-language-editor]",
            (panel, theme) => {
              document.documentElement.dataset.bsTheme = theme;
              return panel.scrollWidth - panel.clientWidth;
            },
            mode
          );
          assert.ok(overflow <= 1, JSON.stringify({ width, mode, overflow }));
        }
      }
      assert.match(await page.$eval(first, card => card.textContent), /Quota exhausted.*Eligible to retry from/);
      await page.$eval(second + ' [data-lara-budget="limit"]', input => (input.value = ""));
      await upload.evaluate(input => input.form.querySelector('input[type="checkbox"]').click());
      const saving = saveSettings();
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await page.click(".swal2-confirm");
      assert.deepEqual(await saving, refs.slice(1));
      assert.equal(services.config.get("translation_lara_api_key"), "import-fixture-id");
      assert.equal(services.config.get("translation_lara_secret"), "import-fixture-secret");
      const exportPath = "/api/admin/languages/translation/lara/export";
      const denied = await page.evaluate(async path => {
        try {
          await App.request(path, { method: "POST", body: { password: "fixture passphrase" } });
        } catch (error) {
          return error.status;
        }
      }, exportPath);
      assert.equal(denied, 403);
      // Fresh action proof for the synthetic session in this disposable database only.
      await require("../../models/AuthSession").updateOne(
        { user: users[0]._id },
        { $set: { adminActionAt: new Date() } }
      );
      const reply = page.waitForResponse(r => r.url().endsWith(exportPath));
      const passwordDialog = async () => {
        const control = await page.waitForSelector(".swal2-input[type=password]", { visible: true, timeout: 8000 });
        await control.type("fixture passphrase");
        await page.click(".swal2-confirm");
        await page.waitForFunction(el => !el.isConnected, {}, control);
      };
      await page.click("[data-lara-export]");
      await passwordDialog();
      await passwordDialog();
      const backupResponse = await reply;
      assert.equal(backupResponse.status(), 200);
      assert.match(backupResponse.headers()["cache-control"], /no-store/);
      const backup = (await backupResponse.json()).data;
      assert.equal(backup.format, "lara-keys-v1");
      assert.doesNotMatch(JSON.stringify(backup), /fixture-(id|secret)|passphrase/);
      const audit = await require("../../models/AuditLog").findOne({ action: "language.lara.export" }).lean();
      assert.equal(audit.metadata.count, 1);
      assert.doesNotMatch(JSON.stringify(audit), /fixture-(id|secret)|passphrase/);
      fs.writeFileSync(file, JSON.stringify(backup));
      await upload.uploadFile(file);
      const importing = saveSettings();
      await passwordDialog();
      assert.deepEqual(await importing, refs.slice(1));
      await exerciseLanguageControls(page);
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

async function exerciseLanguageControls(page) {
  const store = require("../../services/localeStore");
  const { fingerprint } = require("../../services/languagePublication");
  const confirm = async (accept = true) => {
    const selector = accept ? ".swal2-confirm" : ".swal2-cancel";
    await page.waitForSelector(selector, { visible: true });
    await page.click(selector);
    await page.waitForSelector(".swal2-container", { hidden: true });
  };
  const ready = () => page.waitForFunction(() => !document.querySelector("[data-language-editor]").inert);
  await ready();
  await page.click("[data-add-language]");
  const picker = "[data-language-country]";
  await page.waitForSelector(picker + " + .select2 .select2-selection", { visible: true });
  assert.ok(
    await page.$eval(picker, input => input.options.length > 190 && input.querySelector('[value="vi"]').disabled)
  );
  await page.click(picker + " + .select2 .select2-selection");
  await page.type(".select2-container--open .select2-search__field", "fr-CA");
  await page.waitForSelector('.select2-results__option img[src="/media/flags/canada.svg"]');
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("[data-language-code]").value === "fr-CA");
  assert.ok(await page.$eval("[data-language-name]", input => /Canada/.test(input.value)));
  await page.click('[data-translation-mode="manual"]');
  await page.click("[data-language-save]");
  await page.waitForSelector('[data-language-row="fr-CA"]');
  await ready();
  assert.equal(store.read().languages["fr-CA"].translation.mode, "manual");
  assert.equal(await page.$(picker + " + .select2"), null);

  const english = '[data-language-row="en"]';
  const pause = english + " [data-translation-pause]";
  await page.click(pause);
  await page.waitForFunction(
    selector => document.querySelector(selector).textContent === App.t("language_catalog.resume"),
    {},
    pause
  );
  assert.equal(store.read().languages.en.translation.manualPause, true);
  await page.click(pause);
  await confirm();
  await page.waitForFunction(
    selector => document.querySelector(selector).textContent === App.t("language_catalog.pause"),
    {},
    pause
  );
  assert.equal(store.read().languages.en.translation.manualPause, false);
  await page.click(english + " [data-translation-off]");
  await confirm();
  await page.waitForSelector(pause, { hidden: true });
  assert.equal(store.read().languages.en.translation.mode, "manual");
  assert.equal(await page.$eval(english + " [data-language-enabled]", toggle => toggle.checked), true);

  store.update(state => {
    const suggestions = (state.languages["fr-CA"].suggestions = {});
    for (const key of ["demo.first", "demo.second", "demo.third"]) {
      state.keys.push({ key, values: { vi: "Title" } });
      suggestions[key] = { value: "Titre " + key, sourceHash: fingerprint("Title") };
    }
  });
  await page.reload({ waitUntil: "networkidle0" });
  const pending = '[data-pending-review="fr-CA"]';
  await page.waitForSelector(pending);
  await page.click(pending);
  await page.waitForSelector("[data-review-key]");
  assert.equal(await page.$("[data-translation-key]"), null);
  await page.click("[data-review-page]");
  await page.click('[data-review-key="demo.third"]');
  await page.click("[data-review-selected]");
  await page.waitForSelector("[data-language-publish]", { visible: true });
  assert.equal((await page.$$(".website-comparison")).length, 2);
  assert.match(await page.$eval(".website-comparison", row => row.textContent), /Title.*Titre demo\.first/);
  assert.equal(i18n.translate("fr-CA", "demo.first"), "Title");
  await page.click("[data-language-publish]");
  await confirm();
  await page.waitForSelector("[data-language-publish]", { hidden: true });
  await ready();
  assert.equal(i18n.translate("fr-CA", "demo.first"), "Titre demo.first");
  assert.equal(i18n.translate("fr-CA", "demo.third"), "Title");
  await page.click(pending);
  await page.waitForSelector("[data-review-all]", { visible: true });
  await page.click("[data-review-all]");
  await page.waitForSelector("[data-language-publish]", { visible: true });
  await page.click("[data-language-publish]");
  await confirm();
  await page.waitForSelector(pending, { hidden: true });
  await ready();
  assert.equal(i18n.translate("fr-CA", "demo.third"), "Titre demo.third");
  await page.select("[data-translation-filter]", "custom");
  const remove = '[data-delete-key="demo.first"]';
  await page.waitForSelector(remove);
  await page.click(remove);
  await confirm(false);
  await ready();
  assert.equal(i18n.has("vi", "demo.first"), true);
  await page.click(remove);
  await confirm();
  await page.waitForSelector(remove, { hidden: true });
  assert.equal(i18n.has("vi", "demo.first"), false);
  assert.equal(i18n.has("fr-CA", "demo.second"), true);
  assert.ok(await require("../../models/AuditLog").exists({ action: "language.key.remove", target: "demo.first" }));
}
