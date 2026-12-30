const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Config = require("../../models/Config");
const Policy = require("../../models/IncidentPolicy");
test(
  "incident drawer, filters, evidence, owner preview and policy controls work in vi/en on mobile and desktop",
  { timeout: 240000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_incident_center_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const originalCheck = services.moduleRegistry.check;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base }
      ]);
      await services.config.load();
      services.realtime.init(server);
      services.moduleRegistry.check = async id =>
        id === "config" ? { status: "degraded", reason: "config_not_loaded" } : originalCheck(id);
      const user = await User.create({
        name: "Incident Browser",
        email: "incident-browser@example.invalid",
        passwordHash: "unused",
        role: "admin",
        emailVerification: { verified: true },
        settings: { loginAlerts: false }
      });
      const incident = await services.incidents.capture({
        message: "Incident <img src=x onerror=attack()> fixture",
        module: "config",
        level: "error",
        error: { code: "config_not_loaded" }
      });
      const rejection = await services.incidents.capture({
        message: "request.rejected",
        level: "warn",
        method: "POST",
        path: "/api/fixture",
        statusCode: 403,
        key: "errors.forbidden"
      });
      const session = await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "browser fixture" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      for (const lang of ["vi", "en"])
        for (const width of [320, 390, 768, 1280])
          for (const theme of ["light", "dark"]) {
            const context = await browser.createBrowserContext();
            const page = modalEditorInteractions(await context.newPage());
            const errors = [];
            page.on("pageerror", e => errors.push(e.message));
            await page.setViewport({ width, height: 900 });
            await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
            await page.setCookie(...(await sessionCookies(base, session.token)), {
              name: "lang",
              value: lang,
              url: base
            });
            await page.goto(base + "/admin?tab=core&coreTab=incidents&focus=" + incident._id, {
              waitUntil: "domcontentloaded"
            });
            await page.waitForSelector("#incident-detail-drawer h2");
            const rejectionRow = `[data-incident-id="${rejection._id}"]`;
            await page.waitForSelector(rejectionRow);
            const rowText = await page.$eval(rejectionRow, row => row.textContent);
            const dictionary = require(`../../locales/${lang}.json`);
            assert.ok(rowText.includes(dictionary.log_format.request_rejected));
            assert.ok(rowText.includes(dictionary.errors.forbidden));
            assert.ok(rowText.includes("POST /api/fixture"));
            assert.ok(rowText.includes("HTTP 403"));
            assert.doesNotMatch(rowText, /request\.rejected/);

            assert.match(await page.$eval("#incident-detail-drawer h2", e => e.textContent), /<img/);
            assert.equal(await page.$eval("#incident-detail-drawer", e => !!e.querySelector('img[src="x"]')), false);
            assert.equal(
              await page.$eval("[data-incident-copy]", button => button.title),
              dictionary.incidents_v2.copy_incident_link
            );
            assert.equal(
              await page.$$eval("[data-incident-id] td", cells =>
                cells.every(cell => cell.scrollWidth <= cell.clientWidth + 1)
              ),
              true,
              "list cells must wrap within their column"
            );
            await page.click('[data-bs-target="#incident-tab-timeline"]');
            await page.waitForSelector("#incident-tab-timeline.active li", { visible: true });
            assert.doesNotMatch(
              await page.$eval("#incident-tab-timeline", element => element.innerText),
              /incidents_v2\./
            );
            await page.click('[data-bs-target="#incident-tab-actions"]');
            await page.waitForSelector("[data-incident-preview]");
            await page.click("[data-incident-preview]");
            await page.waitForSelector("[data-incident-execute]");
            await new Promise(resolve => setTimeout(resolve, 900));
            assert.equal(
              await page.$$eval("[data-incident-execute]", nodes => nodes.length),
              1,
              "realtime preview event must not erase confirmation"
            );
            assert.equal(
              await page.$eval("#incident-detail-drawer", e => e.getBoundingClientRect().width <= innerWidth + 1),
              true
            );
            await page.screenshot({ path: "/tmp/incident-center-" + lang + "-" + width + "-" + theme + ".png" });
            assert.doesNotMatch(await page.$eval("#incident-detail-drawer", e => e.innerText), /incidents_v2\./);
            assert.equal(await page.$eval("html", e => e.dataset.bsTheme), theme);
            assert.deepEqual(errors, []);
            await context.close();
          }
      assert.equal(await Policy.countDocuments(), 0, "viewing policy does not mutate it");
    } finally {
      services.moduleRegistry.check = originalCheck;
      await browser?.close();
      await services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      delete globalThis.configs;
    }
  }
);
