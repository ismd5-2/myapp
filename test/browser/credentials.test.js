const { navigateCore } = require("../helpers/admin-navigation");
const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const secretCrypto = require("../../services/secretCrypto");

test(
  "browser advanced system is independent; credentials mask, paginate, protect, cancel, update, reader and mobile",
  { timeout: 90000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_credentials_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const priorUrl = process.env.APP_URL;
    let browser;
    let interaction = "setup";
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.init();
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base },
        { key: "site_language", value: "vi" },
        { key: "smtp_password", value: "browser-legacy-fixture" },
        { key: "translation_google_api_key", value: secretCrypto.encrypt("local-check-fixture") },
        {
          key: "table_presentation",
          value: { tables: { "admin.credentials": { pageSize: 10 } } },
          type: "object"
        }
      ]);
      await services.config.load();
      const [owner, reader] = await User.create(
        ["owner", "reader"].map(name => ({
          name,
          username: "credentials_browser_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "owner" ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["secrets.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      let page = modalEditorInteractions(await browser.newPage());
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      const login = async (user, lang = "vi") => {
        const session = await services.auth.createSession(user, { get: () => "Credentials browser", ip: "127.0.0.1" });
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: lang, url: base });
        await page.goto(base + "/admin?tab=core&coreTab=credentials", { waitUntil: "domcontentloaded" });
        await page.waitForNetworkIdle({ idleTime: 300 });
      };
      const clickStable = async selector => {
        interaction = selector;
        const tab = selector.match(/^\[data-core-tab="([\w-]+)"\]$/);
        if (tab) return navigateCore(page, tab[1]);
        const primary = selector.match(/^\[data-admin-tab="(system|core)"\]$/);
        if (primary && page.viewport().width < 992) {
          await clickStable("[data-admin-mobile-toggle]");
          await page.waitForSelector("[data-admin-mobile-drawer].show");
          const destination = '[data-admin-mobile-view="' + (primary[1] === "system" ? "health" : "core") + '"]';
          await page.$eval(destination, link => {
            const group = link.closest("details");
            if (group && !group.open) group.querySelector("summary").click();
          });
          await clickStable(destination);
          await page.waitForSelector("[data-admin-mobile-drawer].show", { hidden: true });
          return;
        }
        await page.waitForSelector(selector);
        await page.$eval(selector, el => el.scrollIntoView({ block: "center" }));
        await page
          .locator(selector)
          .filter(el => {
            const rect = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
          })
          .click();
      };
      const click = async selector => {
        interaction = selector;
        await page.locator(selector).click();
      };
      await login(owner);
      assert.equal(await page.$eval('[data-admin-tab="core"]', el => el.textContent), "Hệ thống nâng cao");
      assert.deepEqual(
        await page.$eval('[data-admin-tab="core"]', el => ({
          selected: el.getAttribute("aria-selected"),
          role: el.getAttribute("role"),
          active: el.classList.contains("active"),
          navLink: el.classList.contains("nav-link")
        })),
        { selected: "true", role: "tab", active: true, navLink: true }
      );
      assert.equal(await page.$eval("[data-admin-subtabs-container]", el => el.classList.contains("d-none")), false);
      await clickStable('[data-admin-tab="system"]');
      await page.waitForSelector(".admin-group-sidebar nav");
      assert.equal(await page.$('[data-admin-subtab="core"]'), null);
      await page.waitForNetworkIdle({ idleTime: 300 });
      await clickStable('[data-admin-tab="core"]');
      await page.waitForNetworkIdle({ idleTime: 300 });
      await clickStable('[data-core-tab="credentials"]');
      await page.waitForFunction(() => document.querySelectorAll("[data-credentials-table] tbody tr").length >= 10);
      assert.equal(await page.$$eval("[data-credentials-table] tbody tr", rows => rows.length), 10);
      const credentialTotal = await page.evaluate(
        async () => (await App.request("/api/admin/core/credentials?page=1")).data.total
      );
      assert.ok(credentialTotal >= 10);
      assert.equal(
        await page.$eval("[data-credentials]", el => el.textContent.includes("browser-legacy-fixture")),
        false
      );
      const filterCredentials = value =>
        page.$eval(
          "[data-credentials-search]",
          (input, value) => {
            input.value = value;
            input.dispatchEvent(new Event("change"));
          },
          value
        );
      const row = '[data-credential-id="smtp_password"]';
      const count = scope =>
        page.$eval('[data-credentials-scope="' + scope + '"] strong', el => parseInt(el.textContent, 10));
      assert.equal((await count("configured")) + (await count("missing")), credentialTotal);
      assert.equal(await count("legacy"), 1);
      await click('[data-credentials-scope="legacy"]');
      await page.waitForSelector(row);
      assert.equal(await page.$$eval("[data-credential-id]", rows => rows.length), 1);
      await page.select("[data-credentials-storage]", "encrypted");
      await page.waitForFunction(() => !document.querySelector("[data-credential-id]"));
      assert.equal(await count("legacy"), 1);
      await click("[data-credentials-reset]");
      await page.waitForSelector('[data-credential-id="translation_google_api_key"]');
      assert.equal(await page.$eval("[data-credentials-storage]", el => el.value), "");
      assert.equal(await page.$("[data-credentials-scope][aria-pressed=true]"), null);
      await page.type("[data-credentials-search]", "mat khau");
      await page.waitForSelector(row);
      const menu = async (index, selector = row) => {
        // Socket invalidation and the mutation response can both refresh the row.
        // Wait for both to settle before opening its newly rendered dropdown.
        await page.waitForNetworkIdle({ idleTime: 300 });
        interaction = selector + " .dropdown-toggle";
        await page.locator(interaction).click();
        interaction = selector + " .dropdown-menu.show button:nth-child(" + index + ")";
        const item = await page.waitForSelector(interaction, { visible: true });
        // The item hides itself and focuses the inline editor. Click once; do not retry its old position.
        await item.click();
        await item.dispose();
      };
      let protectCalls = 0,
        updateCalls = 0;
      page.on("request", request => {
        if (request.url().endsWith("/smtp_password/protect")) protectCalls++;
        if (request.url().endsWith("/smtp_password") && request.method() === "PATCH") updateCalls++;
      });
      await menu(3);
      await page.waitForSelector(".swal2-popup", { visible: true });
      await click(".swal2-cancel");
      await page.waitForSelector(".swal2-popup", { hidden: true });
      assert.equal(protectCalls, 0);
      assert.equal((await Config.findOne({ key: "smtp_password" }).lean()).value, "browser-legacy-fixture");
      await menu(3);
      await page.waitForSelector(".swal2-popup", { visible: true });
      await click(".swal2-confirm");
      await page.waitForFunction(() =>
        document.querySelector('[data-credential-id="smtp_password"]')?.textContent.includes("Đã mã hóa")
      );
      assert.equal(protectCalls, 1);
      assert.equal(await count("legacy"), 0);
      assert.equal(await page.$eval("[data-credentials-search]", el => el.value), "mat khau");
      assert.equal(
        secretCrypto.decrypt((await Config.findOne({ key: "smtp_password" }).lean()).value),
        "browser-legacy-fixture"
      );
      await menu(1);
      await page.waitForSelector("[data-credential-value]", { visible: true });
      assert.equal(await page.$eval("[data-credential-value]", el => el.type), "password");
      // Supply the form value as one input event; SweetAlert's asynchronous focus
      // restoration must not split a synthetic keystroke sequence.
      await page.$eval("[data-credential-value]", input => {
        input.value = "browser-new-fixture";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      assert.equal(await page.$eval("[data-credential-value]", input => input.value), "browser-new-fixture");
      await click("[data-credential-save]");
      await page.waitForSelector(".swal2-popup", { visible: true });
      await click(".swal2-cancel");
      // The submit handler enables Save before SweetAlert finishes its closing animation.
      // Wait until the cancelled dialog is gone before starting another submission.
      await page.waitForSelector(".swal2-popup", { hidden: true });
      await page.waitForFunction(() => !document.querySelector("[data-credential-save]").disabled);
      assert.equal(updateCalls, 0);
      assert.equal(await page.$eval("[data-credential-value]", el => el.value), "");
      // Supply the form value as one input event; SweetAlert's asynchronous focus
      // restoration must not split a synthetic keystroke sequence.
      await page.$eval("[data-credential-value]", input => {
        input.value = "browser-new-fixture";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      assert.equal(await page.$eval("[data-credential-value]", input => input.value), "browser-new-fixture");
      await click("[data-credential-save]");
      await page.waitForSelector(".swal2-popup", { visible: true });
      await click(".swal2-confirm");
      await page.waitForFunction(() => document.querySelector("[data-credentials-form]").hidden);
      await page.waitForNetworkIdle({ idleTime: 300 });
      assert.equal(updateCalls, 1);
      assert.equal(
        secretCrypto.decrypt((await Config.findOne({ key: "smtp_password" }).lean()).value),
        "browser-new-fixture"
      );
      assert.equal(await page.$eval("[data-credential-value]", el => el.value), "");
      assert.equal(await page.$eval("[data-credentials]", el => el.textContent.includes("browser-new-fixture")), false);
      const localRow = '[data-credential-id="translation_google_api_key"]';
      const beforeCheck = await count("needsCheck");
      await filterCredentials("translation_google_api_key");
      await page.waitForSelector(localRow);
      await page.select("[data-credentials-validation]", "unverified");
      await page.select("[data-credentials-provider]", "Google Cloud Translation");
      await menu(2, localRow);
      await page.waitForSelector(".swal2-popup", { visible: true });
      assert.match(await page.$eval(".swal2-popup", el => el.textContent), /không kết nối/);
      await click(".swal2-confirm");
      await page.waitForFunction(() => !document.querySelector("[data-credential-id]"));
      assert.equal(await count("needsCheck"), beforeCheck - 1);
      await page.select("[data-credentials-validation]", "valid");
      await page.waitForSelector(localRow + ' [data-status="valid"]');
      assert.equal(await page.$eval("[data-credentials]", el => el.textContent.includes("local-check-fixture")), false);
      await click("[data-credentials-reset]");
      await page.waitForNetworkIdle({ idleTime: 300 });
      if (credentialTotal > 10) {
        const last = '[data-table-id="admin.credentials"] [data-table-page="last"]';
        await page.locator(last).click();
        await page.waitForFunction(
          expected => {
            const table = document.querySelector("[data-credentials-table]");
            const footer = document.querySelector('[data-table-id="admin.credentials"]');
            return (
              table.tBodies[0].rows.length === expected && footer.querySelector('[data-table-page="last"]').disabled
            );
          },
          {},
          credentialTotal % 10 || 10
        );
        const reload = page.waitForResponse(response => {
          const url = new URL(response.url());
          return (
            url.pathname === "/api/admin/core/credentials" &&
            Number(url.searchParams.get("page")) === Math.ceil(credentialTotal / 10)
          );
        });
        await click("[data-credentials-refresh]");
        await reload;
      }
      await page.setViewport({ width: 390, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      if (process.env.CREDENTIALS_SCREENSHOT)
        await page.screenshot({ path: process.env.CREDENTIALS_SCREENSHOT, fullPage: true });
      assert.equal(await page.evaluate(() => App.socket.listeners("admin:credentials").length), 1);
      await clickStable('[data-admin-tab="system"]');
      await page.waitForSelector(".admin-group-sidebar nav");
      assert.equal(await page.evaluate(() => App.socket.listeners("admin:credentials").length), 0);
      assert.deepEqual(errors, []);
      await page.setViewport({ width: 800, height: 600 });
      await clickStable('[data-admin-tab="core"]');
      await page.waitForNetworkIdle({ idleTime: 300 });
      await page.evaluate(() => {
        const original = App.request;
        let release;
        const gate = new Promise(resolve => {
          release = resolve;
        });
        window.__releaseCredentialLoad = () => {
          App.request = original;
          release();
        };
        window.__credentialLoadStarted = false;
        window.__credentialLoadSettled = false;
        App.request = async (...args) => {
          const blocked = String(args[0]).startsWith("/api/admin/core/credentials") && !window.__credentialLoadStarted;
          if (blocked) {
            window.__credentialLoadStarted = true;
            await gate;
          }
          try {
            return await original(...args);
          } finally {
            if (blocked) window.__credentialLoadSettled = true;
          }
        };
      });
      await clickStable('[data-core-tab="credentials"]');
      await page.waitForFunction(() => window.__credentialLoadStarted);
      await clickStable('[data-core-tab="permissions"]');
      // Socket cleanup can complete before AJAX creates the next tab's DOM.
      await page.waitForFunction(
        () =>
          document.querySelector('[data-core-tab="permissions"]')?.classList.contains("active") &&
          document.querySelector("[data-admin-root]")?.dataset.adminView === "core" &&
          new URL(location.href).searchParams.get("coreTab") === "permissions" &&
          !document.querySelector(".page-loader.show")
      );
      await page.evaluate(() => window.__releaseCredentialLoad());
      await page.waitForFunction(
        () => window.__credentialLoadSettled && App.socket.listeners("admin:credentials").length === 0
      );
      assert.equal(await page.$("[data-credentials]"), null, "late initial response does not revive a discarded tab");
      assert.equal(await page.$eval('[data-core-tab="permissions"]', el => el.classList.contains("active")), true);
      assert.deepEqual(errors, []);
      await page.close();
      page = modalEditorInteractions(await browser.newPage());
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width: 1280, height: 900 });
      await login(reader, "en");
      await page.waitForSelector("[data-credential-id]");
      assert.match(await page.$eval('[data-credentials-scope="needsCheck"]', el => el.textContent), /Needs validation/);
      assert.equal(await page.$("[data-keyring-preview]"), null);
      assert.equal(await page.$("[data-credential-id] button"), null);
      await click('[data-credentials-scope="configured"]');
      await page.waitForSelector('[data-credential-id="env.encryption"]');
      const overflow = await page.$$eval("[data-credential-id] td", cells =>
        cells.filter(cell => cell.scrollWidth > cell.clientWidth + 1).map(cell => cell.dataset.label)
      );
      assert.deepEqual(overflow, []);
      await click("[data-credentials-keys]");
      assert.equal(await page.evaluate(() => document.activeElement.matches("[data-keyring-center]")), true);
      await page.evaluate(() => document.documentElement.setAttribute("data-bs-theme", "dark"));
      await page.setViewport({ width: 320, height: 700 });
      // The desktop sidebar animates out while the workspace expands to mobile width.
      await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1);
      assert.equal(await page.$eval("[data-credential-id]", el => getComputedStyle(el).display), "grid");
      assert.equal(
        await page.$eval("[data-credentials-table]", el => el.scrollWidth <= el.parentElement.clientWidth + 1),
        true
      );
      assert.equal(await page.$eval('[data-admin-tab="core"]', el => el.hidden), false);
      assert.equal(await page.$eval('[data-admin-tab="system"]', el => el.hidden), true);
      assert.equal(await page.$$eval("[data-credentials-table] .dropdown-toggle", els => els.length), 0);
      assert.equal(await page.$eval("[data-credentials-form]", el => el.hidden), true);
      const denied = await page.evaluate(async () => {
        try {
          await App.request("/api/admin/core/credentials/smtp_password", {
            method: "PATCH",
            body: { value: "denied-fixture" }
          });
          return 200;
        } catch (error) {
          return error.status;
        }
      });
      assert.equal(denied, 403);
      assert.deepEqual(errors, []);
    } catch (error) {
      console.log("Credential browser interaction:", interaction);
      if (browser) {
        const pages = await browser.pages();
        const diagnostic = await pages[pages.length - 1]
          .evaluate(selector => {
            const detail = el => {
              if (!el) return null;
              const r = el.getBoundingClientRect();
              const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
              return {
                x: r.x,
                y: r.y,
                width: r.width,
                height: r.height,
                hitTag: hit?.tagName,
                hitClass: hit?.className,
                hitId: hit?.id,
                targetClass: el.className,
                expanded: el.getAttribute("aria-expanded")
              };
            };
            const row = document.querySelector('[data-credential-id="smtp_password"]');
            const wrap = document.querySelector("[data-credentials-table]")?.parentElement;
            return {
              target: detail(document.querySelector(selector)),
              toggle: detail(row?.querySelector(".dropdown-toggle")),
              menu: detail(row?.querySelector(".dropdown-menu")),
              viewport: [innerWidth, innerHeight],
              scroll: [scrollX, scrollY],
              tableScroll: wrap ? [wrap.scrollLeft, wrap.clientWidth, wrap.scrollWidth] : null,
              popup: Boolean(document.querySelector(".swal2-container")),
              formHidden: document.querySelector("[data-credentials-form]")?.hidden,
              inputLength: document.querySelector("[data-credential-value]")?.value.length,
              inputVisible: detail(document.querySelector("[data-credential-value]")),
              save: detail(document.querySelector("[data-credential-save]")),
              saveDisabled: document.querySelector("[data-credential-save]")?.disabled
            };
          }, interaction)
          .catch(() => ({ unavailable: true }));
        console.log("Credential browser geometry:", JSON.stringify(diagnostic));
      }
      if (browser && process.env.CREDENTIALS_SCREENSHOT) {
        const pages = await browser.pages();
        await pages[pages.length - 1]
          .screenshot({ path: process.env.CREDENTIALS_SCREENSHOT, fullPage: true })
          .catch(() => {});
      }
      throw error;
    } finally {
      await browser?.close();
      if (services.realtime.io) await new Promise(resolve => services.realtime.io.close(resolve));
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (priorUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = priorUrl;
    }
  }
);
