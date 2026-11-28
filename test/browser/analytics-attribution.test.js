const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core"),
  fs = require("fs"),
  crypto = require("crypto");
const createApp = require("../../app"),
  User = require("../../models/User"),
  Account = require("../../models/AffiliateAccount"),
  services = require("../../services"),
  writer = require("../../services/analyticsWriter");
const { COOKIE_NAME, ANALYTICS_VALUE } = require("../../services/cookieConsent");
test(
  "analytics vi/en mobile/desktop shows authenticated identities and affiliate sources live with safe text",
  { timeout: 600000 },
  async () => {
    const uri = process.env.UI3_COMPLETION_MONGO_URI || process.env.WALLET_MONGO_URI || "";
    if (process.env.UI3_COMPLETION_MONGO_URI)
      assert.equal(uri, "mongodb://127.0.0.1:37179/app_ci?directConnection=true");
    else assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci(?:_wallet)?$/);
    await mongoose.connect(uri, { dbName: "app_ci_analytics_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser, activeAdmin;
    const oldUrl = process.env.APP_URL;
    try {
      await new Promise(r => server.once("listening", r));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: true,
        single_login_session: false,
        site_url: base,
        site_language: "vi"
      });
      services.realtime.init(server);
      const users = await User.create(
        ["Known Admin", "Known Member", "Sender <img onerror=attack()>", "Viewer"].map((name, i) => ({
          name,
          username: "analytics_browser_" + i,
          email: "analytics" + i + "@example.invalid",
          passwordHash: "unused",
          role: i === 0 ? "admin" : "user",
          permissions: { admin: i === 3 ? ["analytics.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      const sessions = [];
      for (const u of users)
        sessions.push(await services.auth.createSession(u, { get: () => "Analytics browser", ip: "127.0.0.1" }));
      const account = await Account.create({ user: users[2]._id, code: crypto.randomBytes(12).toString("hex") });
      browser = await puppeteer.launch({
        executablePath:
          process.env.BANKING_CHROMIUM_PATH || process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      fs.mkdirSync("/tmp/analytics-shots", { recursive: true });
      async function pageFor(context, index, lang, width, matrixTheme = "light") {
        const page = await context.newPage();
        await page.setBypassServiceWorker(true);
        await page.setViewport({ width, height: 850 });
        await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), matrixTheme);
        await page.setUserAgent("Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36");
        await page.setCookie(
          ...(await sessionCookies(base, sessions[index].token)),
          { name: "lang", value: lang, url: base },
          { name: COOKIE_NAME, value: ANALYTICS_VALUE, url: base }
        );
        return page;
      }
      for (const lang of ["vi", "en"])
        for (const [matrixTheme, width] of process.env.UI3_COMPLETION_MONGO_URI
          ? ["light", "dark"].flatMap(theme => [390, 320, 1280].map(width => [theme, width]))
          : [
              ["light", 390],
              ["light", 1280]
            ]) {
          require("../../middleware/rateLimit").reset();
          const ac = await browser.createBrowserContext(),
            mc = await browser.createBrowserContext(),
            gc = await browser.createBrowserContext(),
            errors = [];
          const admin = await pageFor(ac, 0, lang, width, matrixTheme),
            member = await pageFor(mc, 1, lang, width, matrixTheme);
          activeAdmin = admin;
          admin.on("pageerror", e => errors.push(e.message));
          member.on("pageerror", e => errors.push(e.message));
          await member.goto(base + "/?utm_source=google&utm_campaign=qa", { waitUntil: "domcontentloaded" });
          await member.waitForFunction(() => App.socket?.connected);
          await admin.goto(base + "/admin?tab=analytics", { waitUntil: "domcontentloaded" });
          await admin.waitForSelector("[data-analytics-sources]");
          await admin.waitForFunction(() =>
            document.querySelector("[data-admin-panel]")?.textContent.includes("Known Member")
          );
          const guest = await gc.newPage();
          await guest.setBypassServiceWorker(true);
          await guest.setViewport({ width, height: 850 });
          await guest.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), matrixTheme);
          await guest.setUserAgent("Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36");
          await guest.setCookie({ name: COOKIE_NAME, value: ANALYTICS_VALUE, url: base });
          await guest.goto(base + "/r/" + account.code, { waitUntil: "domcontentloaded" });
          await admin.waitForFunction(() =>
            document.querySelector("[data-analytics-sources]")?.textContent.includes("Sender <img onerror=attack()>")
          );
          assert.equal(await admin.$("[data-analytics-sources] img"), null);
          // Actual admin public page must be recognized; dashboard/API pages stay excluded.
          await admin.goto(base + "/?utm_source=facebook", { waitUntil: "domcontentloaded" });
          await admin.waitForFunction(() => App.socket?.connected);
          await admin.goto(base + "/admin?tab=analytics", { waitUntil: "domcontentloaded" });
          await admin.waitForSelector("[data-analytics-sources]");
          await admin.waitForFunction(() =>
            document.querySelector("[data-admin-panel]")?.textContent.includes("Known Admin")
          );
          const details = await admin.$$("button");
          let opened = false;
          for (const b of details) {
            const text = await b.evaluate(e => e.textContent);
            const expected = await admin.evaluate(() => App.t("login_security.details"));
            if (text === expected) {
              await b.click();
              opened = true;
              break;
            }
          }
          assert.equal(opened, true);
          await admin.waitForFunction(() =>
            document.querySelector("[data-admin-panel]")?.textContent.includes(App.t("analytics_v2.current_account"))
          );
          assert.ok((await admin.$eval("[data-admin-panel]", e => e.textContent)).includes("Known Member"));
          await admin.screenshot({
            path: "/tmp/analytics-shots/" + lang + "-" + matrixTheme + "-" + width + ".png",
            fullPage: true
          });
          assert.deepEqual(errors, []);
          await ac.close();
          await mc.close();
          await gc.close();
        }
    } catch (error) {
      console.log(
        JSON.stringify({
          body: await activeAdmin?.evaluate(() => document.querySelector("[data-admin-panel]")?.textContent),
          visitors: await require("../../models/Visitor")
            .find()
            .select("visitorId userId knownUserIds lastPath isBot")
            .lean(),
          visits: await require("../../models/Visit").find().select("visitorId userId path source.kind").lean()
        })
      );
      await activeAdmin?.screenshot({ path: "/tmp/analytics-failure.png", fullPage: true });
      throw error;
    } finally {
      await browser?.close();
      services.realtime.close();
      for (let i = 0; i < 300 && writer.stats().active; i++) await new Promise(r => setTimeout(r, 10));
      await new Promise(r => server.close(r));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
