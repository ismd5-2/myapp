const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const User = require("../../models/User");
const services = require("../../services");
test(
  "Admin LB inventory, delegated reader, vi/en mobile and cancel controls without polling",
  { timeout: 90000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_lb_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const original = services.systemUpdates.run,
      previousUrl = process.env.APP_URL;
    let actions = 0;
    services.systemUpdates.run = async command => {
      if (command === "lb-status")
        return {
          available: true,
          configured: true,
          controllerFresh: true,
          proxyActive: true,
          scope: "staging",
          mode: "balanced",
          primary: "a",
          revision: "a".repeat(64),
          nodes: [{ id: "a", port: 13001, sha: "b".repeat(40), version: "1.49.0", ready: true, routed: true }],
          history: []
        };
      if (command.startsWith("lb-control ")) {
        actions++;
        return { accepted: true, job: { status: "queued" } };
      }
      throw new Error("unexpected command");
    };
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
      const [admin, reader] = await User.create(
        ["admin", "reader"].map(name => ({
          name,
          username: "lb_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "admin" ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["loadbalancer.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      for (const [user, lang] of [
        [admin, "vi"],
        [reader, "en"]
      ]) {
        // Separate browser contexts keep the previous user's active socket/session
        // from observing a replacement auth cookie during account switching.
        const context = await browser.createBrowserContext();
        const page = modalEditorInteractions(await context.newPage());
        if (user === reader) await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
        page.on("pageerror", e => errors.push(e.message));
        const session = await services.auth.createSession(user, { get: () => "Browser LB test", ip: "127.0.0.1" });
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: lang, url: base });
        await page.goto(base + "/admin?tab=core", { waitUntil: "domcontentloaded" });
        await page.waitForFunction(
          () =>
            document.readyState === "complete" &&
            document.querySelector("[data-admin-root]")?.dataset.adminView === "core" &&
            !document.querySelector(".page-loader.show")
        );
        const clickTab = async id => {
          const selector = '[data-core-tab="' + id + '"]';
          await page.waitForSelector(selector);
          // Reader grants can make this the initial tab; avoid starting a second
          // fragment navigation while the old view still satisfies selectors.
          if (await page.$(selector + ".active")) return;
          await page.$eval(selector, element => element.scrollIntoView({ block: "center", inline: "center" }));
          await page.waitForFunction(
            selector => {
              const element = document.querySelector(selector);
              if (!element) return false;
              const box = element.getBoundingClientRect();
              return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
            },
            {},
            selector
          );
          await page.locator(selector).click();
        };
        await clickTab("loadbalancer");
        await page.waitForFunction(
          () =>
            document.querySelector('[data-core-tab="loadbalancer"].active') &&
            document.querySelector("[data-admin-root]")?.dataset.adminView === "core" &&
            document.querySelector("[data-lb-inventory] table") &&
            App.socket?.connected &&
            !document.querySelector(".page-loader.show")
        );
        if (user === admin) {
          await page.locator('[data-lb-field="id"]').fill("server-a");
          await page.locator('[data-lb-field="name"]').fill("<img src=x onerror=alert(1)>");
          await page.locator('[data-lb-field="address"]').fill("10.0.0.2");
          await page.locator("[data-lb-add]").click();
          await page.waitForFunction(() => document.querySelector("[data-lb-inventory]").textContent.includes("<img"));
          assert.equal(await page.$("[data-lb-inventory] img"), null);
          await clickTab("permissions");
          await page.waitForSelector(".swal2-cancel", { visible: true });
          await page.locator(".swal2-cancel").click();
          await page.waitForFunction(() => !Swal.isVisible());
          assert.equal(new URL(page.url()).searchParams.get("coreTab"), "loadbalancer");
          assert.ok(await page.$eval("[data-lb-inventory]", el => el.textContent.includes("<img")));
          assert.equal(actions, 0);
          await page.locator("[data-lb-save]").click();
          await page.waitForFunction(() => document.querySelector("[data-lb-save]")?.disabled === false);
          await page.locator("[data-lb-toggle]").click();
          await page.waitForSelector(".swal2-popup", { visible: true });
          await page.locator(".swal2-cancel").click();
          await page.waitForSelector(".swal2-popup", { hidden: true });
          assert.equal(actions, 0);
          await clickTab("permissions");
          await page.waitForFunction(
            () =>
              document.querySelector('[data-core-tab="permissions"]')?.classList.contains("active") &&
              document.querySelector("[data-admin-root]")?.dataset.adminView === "core" &&
              !document.querySelector(".page-loader.show")
          );
          await clickTab("loadbalancer");
          await page.waitForFunction(() => document.querySelector("[data-lb-inventory]")?.textContent.includes("<img"));
          await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
        } else {
          assert.equal(await page.$eval("[data-lb-save]", el => el.hidden), true);
          assert.equal(await page.$eval("[data-lb-toggle]", el => el.disabled), true);
          assert.equal(await page.$('[data-core-tab="permissions"]'), null);
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
        await context.close();
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.systemUpdates.run = original;
      services.loadBalancer.close();
      services.realtime.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
    }
  }
);
