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
const UserAddon = require("../../models/UserAddon");
const AddonData = require("../../models/AddonData");
const services = require("../../services");
const manager = require("../../services/addons/manager");
const pkg = require("../../services/addons/package");
const native = require("../../services/addons/native");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");
const limiter = require("../../middleware/rateLimit");
const { httpClient } = require("../helpers/core-client");

test(
  "N6 installed new addon: automatic menu/static/dynamic navigation, owned cleanup, revocation, guards and native fallback vi/en 390/1280",
  { timeout: 600000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
    const previous = { root: process.env.ADDON_ROOT, url: process.env.APP_URL };
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "navigation-n6-"));
    process.env.ADDON_ROOT = root;
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_navigation_n6_browser" });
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
      const users = await User.create(
        ["admin", "user"].map(role => ({
          name: "N6 " + role,
          username: "n6_" + role,
          email: role + "@example.invalid",
          passwordHash: "unused",
          role,
          settings: { loginAlerts: false }
        }))
      );
      const sessions = [];
      for (const user of users)
        sessions.push(await services.auth.createSession(user, { get: () => "N6 browser", ip: "127.0.0.1" }));
      const archive = (
        await pkg.archiveDirectory(path.join(__dirname, "../fixtures/addons/navigation-sample"))
      ).toString("base64");
      const info = await manager.inspect(archive);
      assert.equal(info.trust.trusted, false);
      await manager.approveTrust(archive, users[0]._id);
      async function install() {
        const doc = await manager.install(
          { archive, digest: info.digest, capabilityApproval: info.capabilityDiff.fingerprint },
          users[0]._id
        );
        assert.equal(doc.enabled, false);
        await manager.enabled("navigation-sample", true);
      }
      await install();
      services.realtime.init(server);
      const client = await httpClient(base, sessions[1].token);
      let result = await client.request("/api/addons");
      const descriptor = result.payload.data.find(item => item.id === "navigation-sample").navigation;
      assert.equal(descriptor.routes[0].permission.minimumRole, "user");
      assert.equal(descriptor.routes[0].fragment, "negotiated");
      assert.equal((await client.request("/api/addons/navigation-sample/run", "POST", {})).status, 200);
      browser = await puppeteer.launch({
        executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      for (const width of [390, 1280])
        for (const lang of ["vi", "en"]) {
          limiter.reset();
          const guestContext = await browser.createBrowserContext(),
            guest = await guestContext.newPage();
          await guest.setViewport({ width, height: 850 });
          await guest.setCookie({ name: "lang", value: lang, url: base });
          await guest.goto(base + "/addons/navigation-sample", { waitUntil: "networkidle0" });
          assert.match(guest.url(), /\/auth\/login/);
          assert.equal(await guest.$("[data-addon-page]"), null);
          await guestContext.close();
          const context = await browser.createBrowserContext(),
            page = await context.newPage();
          await page.setViewport({ width, height: 850 });
          await page.evaluateOnNewDocument(() => {
            window.n6Boot = Math.random();
            window.n6Violations = [];
            document.addEventListener("securitypolicyviolation", e => window.n6Violations.push(e.violatedDirective));
          });
          page.on("pageerror", error => errors.push(error.message));
          await page.setCookie(
            { name: "lang", value: lang, url: base },
            ...(await sessionCookies(base, sessions[1].token))
          );
          await UserAddon.updateOne(
            { user: users[1]._id, addon: "navigation-sample" },
            { $set: { enabled: true } },
            { upsert: true }
          );
          await page.goto(base + "/addons/manage", { waitUntil: "networkidle0" });
          await page.waitForSelector('[data-addon-shortcut="navigation-sample"]');
          let boot = await page.evaluate(() => window.n6Boot);
          // Click the real menu anchor even when its responsive parent is collapsed.
          await Promise.all([
            page.waitForNavigation({ waitUntil: "networkidle0" }),
            page.evaluate(() => document.querySelector('[data-addon-shortcut="navigation-sample"] a').click())
          ]);
          await page.waitForSelector("[data-n6-dynamic-link]");
          assert.notEqual(
            await page.evaluate(() => window.n6Boot),
            boot,
            "protected manager to appearance addon is native"
          );
          boot = await page.evaluate(() => window.n6Boot);
          assert.equal(
            await page.$eval("[data-n6-dynamic-link]", el => el.textContent),
            lang === "vi" ? "Liên kết tạo động" : "Dynamic link"
          );
          await page.waitForFunction(() => Number(document.querySelector("[data-n6-ticks]")?.textContent) > 0);
          if (process.env.N6_EVIDENCE_DIR && ((width === 390 && lang === "vi") || (width === 1280 && lang === "en"))) {
            await fs.mkdir(process.env.N6_EVIDENCE_DIR, { recursive: true });
            await page.screenshot({ path: process.env.N6_EVIDENCE_DIR + "/" + width + "-" + lang + "-addon.png" });
          }
          await page.evaluate(() => {
            window.oldSample = document.querySelector("[data-n6-sample]");
          });
          // Fragment mounts before the departure overlay finishes its minimum display time.
          await page.waitForFunction(() => !document.body.classList.contains("page-loading"));
          await page.locator("[data-n6-static]").click();
          await page.waitForFunction(
            () => location.search === "?panel=static" && document.querySelector("[data-n6-dynamic-link]")
          );
          assert.equal(await page.evaluate(() => window.n6Boot), boot);
          assert.equal(await page.evaluate(() => window.oldSample.dataset.disposed), "yes");
          const stopped = await page.evaluate(() => window.oldSample.querySelector("[data-n6-ticks]").textContent);
          await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
          assert.equal(
            await page.evaluate(() => window.oldSample.querySelector("[data-n6-ticks]").textContent),
            stopped
          );
          await page.evaluate(() => window.dispatchEvent(new Event("n6:probe")));
          assert.equal(await page.evaluate(() => window.oldSample.dataset.eventReceived), undefined);
          assert.equal(await page.evaluate(() => App.socket.listeners("n6:probe").length), 1);
          // Fragment mounts before the departure overlay finishes its minimum display time.
          await page.waitForFunction(() => !document.body.classList.contains("page-loading"));
          await page.locator("[data-n6-dynamic-link]").click();
          await page.waitForFunction(
            () => location.search === "?panel=dynamic" && document.querySelector("[data-n6-dynamic-link]")
          );
          assert.equal(await page.evaluate(() => App.socket.listeners("n6:probe").length), 1);
          const beforeManager = await page.evaluate(() => window.n6Boot);
          await page.evaluate(() => App.navigate("/addons/manage"));
          await page.waitForFunction(
            () => location.pathname === "/addons/manage" && !document.querySelector("[data-addon-page]")
          );
          assert.equal(await page.evaluate(() => App.socket.listeners("n6:probe").length), 0);
          assert.notEqual(await page.evaluate(() => window.n6Boot), beforeManager);
          assert.equal(await page.evaluate(() => window.oldSample), undefined);
          await page.evaluate(() => App.navigate("/addons/navigation-sample"));
          await page.waitForSelector("[data-n6-dynamic-link]");
          boot = await page.evaluate(() => window.n6Boot);
          await page.evaluate(() => {
            window.oldSample = document.querySelector("[data-n6-sample]");
          });
          await manager.enabled("navigation-sample", false);
          await page.waitForFunction(
            () => location.pathname === "/addons/manage" && !document.querySelector("[data-addon-page]")
          );
          assert.equal(await page.evaluate(() => window.oldSample), undefined);
          assert.equal(await page.evaluate(() => App.socket.listeners("n6:probe").length), 0);
          await page.waitForFunction(() => !document.querySelector('[data-addon-shortcut="navigation-sample"]'));
          assert.equal((await client.request("/addons/navigation-sample")).status, 404);
          assert.equal((await client.request("/api/addons/navigation-sample/ui.js")).status, 404);
          await manager.enabled("navigation-sample", true);
          await page.waitForSelector('[data-addon-shortcut="navigation-sample"]');
          await page.evaluate(() => App.navigate("/addons/navigation-sample"));
          await page.waitForSelector("[data-n6-dynamic-link]");
          await manager.access("navigation-sample", "admin");
          await page.waitForFunction(() => location.pathname === "/addons/manage");
          assert.equal((await client.request("/api/addons/navigation-sample/run", "POST", {})).status, 404);
          result = await client.request("/api/addons");
          assert.equal(
            result.payload.data.some(item => item.id === "navigation-sample"),
            false
          );
          await manager.access("navigation-sample", "user");
          await page.evaluate(() => App.navigate("/addons/navigation-sample"));
          await page.waitForSelector("[data-n6-dynamic-link]");
          // A wrong fragment scope must trigger a document request, never hydrate the payload.
          await page.setRequestInterception(true);
          page.on("request", request => {
            if (request.url().includes("panel=bad") && request.headers()["x-requested-page"] === "ajax")
              return request.respond({
                status: 200,
                contentType: "text/html",
                headers: {
                  "x-app-page-mode": "fragment",
                  "x-app-page-version": "2",
                  "x-app-layout": "metronic",
                  "x-app-csp-scope": "protected",
                  "x-app-fragment-target": "#kt_app_content_container"
                },
                body: "<div data-n6-unsafe>Wrong scope</div>"
              });
            return request.continue();
          });
          await Promise.all([
            page.waitForNavigation({ waitUntil: "networkidle0" }),
            page.evaluate(() => App.navigate("/addons/navigation-sample?panel=bad"))
          ]);
          assert.notEqual(await page.evaluate(() => window.n6Boot), boot);
          assert.equal(await page.$("[data-n6-unsafe]"), null);
          await page.waitForSelector("[data-n6-dynamic-link]");
          const beforeProfile = await page.evaluate(() => window.n6Boot);
          await Promise.all([
            page.waitForNavigation({ waitUntil: "networkidle0" }),
            page.click('a[href="/profile?tab=security"]')
          ]);
          assert.notEqual(await page.evaluate(() => window.n6Boot), beforeProfile);
          assert.equal(
            await page.evaluate(() => document.querySelector('meta[name="app-csp-scope"]').content),
            "protected"
          );
          assert.deepEqual(await page.evaluate(() => window.n6Violations), []);
          await context.close();
        }
      // Uninstall with explicit data deletion: existing package/data/user-menu semantics.
      await AddonData.create({
        _id: "navigation-sample:" + users[1]._id,
        addon: "navigation-sample",
        owner: String(users[1]._id),
        values: { probe: "private" }
      });
      await manager.enabled("navigation-sample", false);
      await manager.uninstall("navigation-sample", { deleteData: true, confirmation: "navigation-sample" });
      assert.equal(await AddonData.countDocuments({ addon: "navigation-sample" }), 0);
      assert.equal(await UserAddon.countDocuments({ addon: "navigation-sample" }), 0);
      assert.equal((await client.request("/addons/navigation-sample")).status, 404);
      await assert.rejects(fs.access(path.join(root, "packages/navigation-sample")));
      await install();
      assert.equal((await client.request("/addons/navigation-sample")).status, 200);
      assert.deepEqual(errors, []);
    } catch (error) {
      console.log("N6 diagnostic", error.stack);
      throw error;
    } finally {
      await browser?.close();
      await native.stop();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(root, { recursive: true, force: true });
      if (previous.root === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = previous.root;
      if (previous.url === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previous.url;
    }
  }
);
