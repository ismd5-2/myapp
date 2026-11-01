const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const temp = path.join(os.tmpdir(), "storage-browser-" + process.pid);
process.env.STORAGE_ROOT = temp;
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Config = require("../../models/Config");
const fixture = require("../helpers/storage-s3-server");

test(
  "browser Object Storage masks secrets, confirms copy/driver, preserves edits, cleans sockets, reader and mobile",
  { timeout: 90000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_storage_browser" });
    await mongoose.connection.dropDatabase();
    const remote = await fixture.start();
    const server = createApp().listen(0, "127.0.0.1");
    const priorUrl = process.env.APP_URL;
    let browser,
      interaction = "setup";
    try {
      if (!server.listening) await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base },
        { key: "site_language", value: "vi" }
      ]);
      await services.config.load();
      const [owner, reader] = await User.create(
        ["owner", "reader"].map(name => ({
          name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "owner" ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["storage.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      await services.storage.save("site", Buffer.from("browser-copy"), { name: "sample.bin" });
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      let page = modalEditorInteractions(await browser.newPage());
      const errors = [];
      const login = async user => {
        page.on("pageerror", error => errors.push(error.message));
        const session = await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "Storage browser" });
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: "vi", url: base });
        await page.goto(base + "/admin?tab=core", { waitUntil: "domcontentloaded" });
        await page.waitForSelector('[data-core-tab="storage"]');
        // Tab buttons are inserted while admin.js is still hydrating. A
        // document-level Metronic loader covers the navigation until ready;
        // clicking at DOMContentLoaded can hit that overlay instead.
        await page.waitForFunction(
          () =>
            !document.querySelector(".page-loader.show") &&
            document.querySelector("[data-core-tab].active") &&
            document.readyState === "complete"
        );
      };
      const click = async selector => {
        interaction = selector;
        if (selector.startsWith("[data-core-tab=")) {
          // Keep the target away from Metronic's sticky header and check
          // that the click will reach the button rather than an overlay.
          await page.$eval(selector, el => el.scrollIntoView({ block: "center", inline: "nearest" }));
          await page.waitForFunction(
            selector => {
              const element = document.querySelector(selector);
              if (!element) return false;
              const box = element.getBoundingClientRect();
              const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
              return hit === element || element.contains(hit);
            },
            { timeout: 10000 },
            selector
          );
        }
        await page.locator(selector).click();
        if (selector.startsWith("[data-core-tab=")) {
          try {
            await page.waitForFunction(
              selector => document.querySelector(selector)?.classList.contains("active"),
              { timeout: 10000 },
              selector
            );
          } catch (error) {
            const state = await page.evaluate(selector => {
              const el = document.querySelector(selector);
              const rect = el?.getBoundingClientRect();
              const top = rect && document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
              return {
                ready: document.readyState,
                active: [...document.querySelectorAll("[data-core-tab].active")].map(b => b.dataset.coreTab),
                loader: Boolean(document.querySelector(".page-loader.show")),
                hit: top?.outerHTML?.slice(0, 220),
                button: el?.outerHTML?.slice(0, 220)
              };
            }, selector);
            error.message += " (core tab click diagnostics: " + JSON.stringify(state) + ")";
            throw error;
          }
        }
      };
      const set = (field, value) =>
        page.$eval(
          "#storage-setting-" + field,
          (el, value) => {
            el.value = value;
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
          },
          value
        );
      await login(owner);
      await click('[data-core-tab="storage"]');
      await page.waitForSelector("[data-storage-save]");
      for (const [field, value] of Object.entries({
        endpoint: remote.endpoint,
        bucket: "browser-media",
        prefix: "media/",
        accessKey: "browser-access-fixture",
        secretKey: "browser-secret-fixture"
      }))
        await set(field, value);
      await click("[data-storage-save]");
      await page.waitForFunction(() =>
        document.querySelector("#storage-setting-secretKey")?.placeholder.includes("Đã cấu hình")
      );
      assert.equal(await page.$eval("#storage-setting-secretKey", el => el.value), "");
      assert.equal(await page.$eval("#storage-setting-accessKey", el => el.type), "password");
      assert.equal(await page.evaluate(() => document.body.innerText.includes("browser-secret-fixture")), false);
      assert.equal(await page.evaluate(() => App.socket.listeners("core:storage").length), 1);
      const menu = async n => {
        await click("[data-storage-save] + .dropdown .dropdown-toggle");
        await click("[data-storage-save] + .dropdown .dropdown-menu.show button:nth-child(" + n + ")");
      };
      await menu(1);
      await page.waitForFunction(() => document.body.innerText.includes("Kết nối và đọc/ghi/xóa thành công"));
      assert.equal(remote.objects.size, 0);
      let copies = 0,
        changes = 0;
      page.on("request", request => {
        if (request.url().endsWith("/storage/copy") && request.method() === "POST") copies++;
        if (request.url().endsWith("/storage/settings") && request.method() === "PUT") changes++;
      });
      await menu(2);
      await page.waitForSelector(".swal2-popup", { visible: true });
      await click(".swal2-cancel");
      await page.waitForSelector(".swal2-popup", { hidden: true });
      assert.equal(copies, 0);
      await menu(2);
      await page.waitForSelector(".swal2-popup", { visible: true });
      await click(".swal2-confirm");
      await page.waitForFunction(() => document.body.innerText.includes("Đã tạo tác vụ sao chép"));
      assert.equal(copies, 1);
      await page.waitForSelector(".swal2-popup", { hidden: true });
      await set("driver", "s3");
      await click("[data-storage-save]");
      await page.waitForSelector(".swal2-popup", { visible: true });
      await click(".swal2-cancel");
      await page.waitForSelector(".swal2-popup", { hidden: true });
      assert.equal(changes, 0);
      assert.equal(services.storage.driver(), "local");
      // A shared socket refresh must preserve a draft, including secret input.
      await set("secretKey", "unsaved-secret-fixture");
      await page.evaluate(() => {
        App.socket.emitReserved("core:storage", {});
      });
      assert.equal(await page.$eval("#storage-setting-secretKey", el => el.value), "unsaved-secret-fixture");
      // R7 preparation cancellation is awaited; scan is queued, never purges.
      let plansCreated = 0;
      page.on("request", r => {
        if (r.url().endsWith("/storage/lifecycle/plans") && r.method() === "POST") plansCreated++;
      });
      const lifecycleToggle = "[data-lifecycle-controls] .dropdown-toggle";
      const lifecycleMenu = "[data-lifecycle-controls] .dropdown-menu.show";
      const openLifecycleMenu = async () => {
        // Native user interaction only: scroll the actual control into view
        // and verify that no overlay intercepts its center before clicking.
        await page.$eval(lifecycleToggle, el => el.scrollIntoView({ block: "center", behavior: "instant" }));
        await page.waitForFunction(
          selector => {
            const el = document.querySelector(selector);
            if (!el || !el.isConnected || !el.getClientRects().length) return false;
            const rect = el.getBoundingClientRect();
            const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
            return Boolean(hit && el.contains(hit));
          },
          { timeout: 10000 },
          lifecycleToggle
        );
        await click(lifecycleToggle);
        try {
          await page.waitForSelector(lifecycleMenu, { visible: true, timeout: 5000 });
          assert.equal(await page.$eval(lifecycleToggle, el => el.getAttribute("aria-expanded")), "true");
        } catch (error) {
          const snapshot = await page.evaluate(selector => {
            const el = document.querySelector(selector);
            const r = el?.getBoundingClientRect();
            const hit = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return {
              button: el?.outerHTML.slice(0, 300),
              hit: hit?.outerHTML.slice(0, 300),
              open: Boolean(el?.parentElement.querySelector(".dropdown-menu.show")),
              loader: Boolean(document.querySelector(".page-loader.show"))
            };
          }, lifecycleToggle);
          error.message += " (lifecycle dropdown: " + JSON.stringify(snapshot) + ")";
          throw error;
        }
      };
      await openLifecycleMenu();
      interaction = "socket lifecycle refresh";
      await page.evaluate(async () => {
        const host = document.querySelector("[data-storage-lifecycle]");
        const controls = host.querySelector("[data-lifecycle-controls]");
        await new Promise(resolve => {
          const observer = new MutationObserver(() => {
            observer.disconnect();
            resolve();
          });
          observer.observe(host.querySelector(".card-body"), { childList: true });
          App.socket.emitReserved("core:storage", {});
        });
        if (
          host.querySelector("[data-lifecycle-controls]") !== controls ||
          !controls.querySelector(".dropdown-menu.show")
        )
          throw new Error("Socket refresh replaced or closed the open lifecycle action menu");
      });
      await click("[data-lifecycle-controls] .dropdown-menu.show button:nth-child(3)");
      await page.waitForSelector(".swal2-popup", { visible: true });
      await click(".swal2-cancel");
      await page.waitForSelector(".swal2-popup", { hidden: true });
      assert.equal(plansCreated, 0);
      await openLifecycleMenu();
      await click("[data-lifecycle-controls] .dropdown-menu.show button:nth-child(2)");
      await page.waitForFunction(() =>
        document.querySelector("[data-storage-lifecycle]")?.innerText.includes("Đã chuẩn bị")
      );
      assert.equal(plansCreated, 1);
      assert.equal(await page.$eval("#storage-setting-secretKey", el => el.value), "unsaved-secret-fixture");
      assert.equal(await page.evaluate(() => App.socket.listeners("core:storage").length), 1);
      await page.setViewport({ width: 390, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      if (process.env.STORAGE_SCREENSHOT)
        await page.screenshot({ path: process.env.STORAGE_SCREENSHOT, fullPage: true });
      await click('[data-core-tab="permissions"]');
      await page.waitForFunction(() => App.socket.listeners("core:storage").length === 0);
      await click('[data-core-tab="storage"]');
      await page.waitForSelector("[data-storage-save]");
      assert.equal(await page.$eval("#storage-setting-secretKey", el => el.value), "");
      // AJAX exposes the form before its asynchronous lifecycle initialization completes.
      await page.waitForFunction(() => App.socket.listeners("core:storage").length === 1);
      assert.equal(await page.evaluate(() => App.socket.listeners("core:storage").length), 1);
      assert.deepEqual(errors, []);
      await page.close();
      page = modalEditorInteractions(await browser.newPage());
      await login(reader);
      await page.waitForSelector("[data-storage-save]");
      // The read-only form mounts before asynchronous lifecycle controls/socket initialization.
      await page.waitForFunction(
        () =>
          document.querySelector("[data-admin-root]")?.dataset.adminView === "core" &&
          App.socket.listeners("core:storage").length === 1 &&
          document.querySelector("[data-lifecycle-controls] .dropdown-menu button")
      );
      assert.equal(await page.$eval("[data-storage-save]", el => el.disabled), true);
      assert.equal(await page.$eval("#storage-setting-secretKey", el => el.disabled), true);
      assert.equal(await page.$("[data-storage-save] + .dropdown"), null);
      assert.equal(await page.$$eval("[data-lifecycle-controls] .dropdown-menu button", els => els.length), 1);
      await page.setCookie({ name: "lang", value: "en", url: base });
      await page.goto(base + "/admin?tab=core", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-storage-lifecycle]");
      await page.waitForFunction(() =>
        document.querySelector("[data-storage-lifecycle]")?.innerText.includes("Storage Lifecycle")
      );
      assert.deepEqual(errors, []);
    } catch (error) {
      error.message += " (last browser interaction: " + interaction + ")";
      throw error;
    } finally {
      await browser?.close();
      if (services.realtime.io) await new Promise(resolve => services.realtime.io.close(resolve));
      if (server.listening) await new Promise(resolve => server.close(resolve));
      services.realtime.close();
      await remote.close();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(temp, { recursive: true, force: true });
      process.env.APP_URL = priorUrl;
    }
  }
);
