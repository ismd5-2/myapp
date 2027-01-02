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
  async t => {
    const lookups = [];
    t.mock.method(require("../../services/cronHttp"), "runHttp", async ({ url }) => {
      lookups.push(url);
      return { response: JSON.stringify({ ip: "8.8.8.8", org: "Example <img onerror=attack()>", country: "US" }) };
    });
    const uri = process.env.UI3_COMPLETION_MONGO_URI || process.env.WALLET_MONGO_URI || "";
    if (process.env.UI3_COMPLETION_MONGO_URI)
      assert.equal(uri, "mongodb://127.0.0.1:37179/app_ci?directConnection=true");
    else assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci(?:_wallet)?$/);
    await mongoose.connect(uri, { dbName: "app_ci_analytics_browser" });
    await mongoose.connection.dropDatabase();
    const fixture = require("express")();
    fixture.get("/analytics-native-test", require("../../middleware/analytics"), async (req, res) => {
      const data = require("../../services/view").commonData(req);
      const html = await require("../../services/standaloneCookieUi").decorate(
        '<!doctype html><html><head><title>Standalone</title></head><body><footer><nav class="footer-legal-links"></nav></footer></body></html>',
        data
      );
      res.send(require("../../services/frontendI18n").finalize(html, req));
    });
    const server = fixture.use(createApp()).listen(0, "127.0.0.1");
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
        await page.setUserAgent(
          index === 1
            ? "Mozilla/5.0 (Linux; Android 16; SM-A576B) AppleWebKit/537.36 Chrome/159.0.0.0 Mobile Safari/537.36"
            : "Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36"
        );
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
          if (lang === "vi" && matrixTheme === "light" && width === 390) {
            const status = await member.evaluate(() =>
              App.request("/api/admin/analytics/ip-info", { method: "POST", body: { ip: "8.8.8.8" } }).catch(
                error => error.status
              )
            );
            assert.equal(status, 403);
            assert.equal(lookups.length, 0);
          }
          await admin.goto(base + "/admin?tab=analytics", { waitUntil: "domcontentloaded" });
          await admin.waitForSelector("[data-analytics-sources]");
          await admin.waitForFunction(() =>
            document.querySelector("[data-admin-panel]")?.textContent.includes("Known Member")
          );
          await admin.waitForSelector("[data-analytics-reports] button[title]", { timeout: 15000 });
          const network = await admin.waitForSelector('[data-network-kind="local"]');
          assert.equal(await network.evaluate(el => el.textContent), lang === "vi" ? "Mạng nội bộ" : "Private network");
          assert.ok(await admin.$eval("[data-network-warning]", el => el.hidden));
          assert.deepEqual(
            await admin.evaluate(() => {
              const snapshot = kind => {
                const detail = { visitors: 1, items: [{ visitorId: "network-fixture", network: { kind } }] };
                window.dispatchEvent(new CustomEvent("analytics:online", { detail }));
                return document.querySelector("[data-network-warning]").hidden;
              };
              return [snapshot("warp"), snapshot("edge"), snapshot("client")];
            }),
            [true, false, true]
          );
          const inspector = () =>
            admin.evaluate(() => {
              const r = document.querySelector("[data-analytics-reports]");
              return {
                fits: document.documentElement.scrollWidth <= innerWidth + 1,
                translated: !r.textContent.includes("analytics_v3.")
              };
            });
          assert.deepEqual(await inspector(), { fits: true, translated: true });
          if (matrixTheme === "light" && width === 390) {
            const open = async (key, selector) => {
              await admin.click('[data-analytics-view="' + key + '"]');
              await admin.waitForSelector("[data-analytics-reports] " + selector, { timeout: 15000 });
              assert.deepEqual(await inspector(), { fits: true, translated: true });
            };
            await open("channels", "input[type=search]");
            await open("journeys", "input[type=search]");
            await open("heat", "table tr");
            await open("reports", "[name=frequency]");
            await open("overview", "button[title]");
            await admin.click("[data-analytics-reports] button[title]");
            await admin.waitForSelector("[data-analytics-reports] input[type=search]");
            await admin.click('[data-analytics-view="classic"]');
          }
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
          await admin.waitForFunction(() =>
            document.querySelector("[data-analytics-visits]")?.textContent.includes("Samsung Galaxy A57")
          );
          await admin.evaluate(() => {
            const row = [...document.querySelectorAll("[data-analytics-visits] tbody tr")].find(row =>
              row.textContent.includes("Samsung Galaxy A57")
            );
            row.querySelector("button").click();
          });
          const detailText = await admin.$eval("[data-visit-detail]", row => row.textContent);
          assert.match(detailText, /Samsung Galaxy A57/);
          assert.match(detailText, /Android 16/);
          assert.doesNotMatch(detailText, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
          assert.doesNotMatch(await admin.$eval("[data-admin-panel]", el => el.textContent), /Mozilla\/5\.0/);
          assert.ok(await admin.$("[data-analytics-ip-info]:disabled"));
          assert.equal(lookups.length, 0);
          await admin.evaluate(() => {
            const item = { visitorId: "ip-fixture", ip: "8.8.8.8", network: { kind: "client" } };
            const detail = { visitors: 1, items: [item] };
            window.dispatchEvent(new CustomEvent("analytics:online", { detail }));
          });
          const ipButton = await admin.waitForSelector("[data-analytics-ip-info]:enabled");
          assert.equal(
            await ipButton.evaluate(el => el.textContent),
            lang === "vi" ? "Xem thông tin IP" : "View IP info"
          );
          assert.equal(lookups.length, 0);
          await ipButton.evaluate(button => {
            button.click();
            button.click();
          });
          await admin.waitForFunction(() =>
            document.querySelector(".swal2-html-container")?.textContent.includes("Example <img onerror=attack()>")
          );
          assert.deepEqual(lookups.splice(0), ["https://ipinfo.io/8.8.8.8/json"]);
          assert.equal(await admin.$(".swal2-html-container img"), null);
          await admin.click(".swal2-confirm");
          await admin.waitForSelector(".swal2-popup", { hidden: true });
          await admin.screenshot({
            path: "/tmp/analytics-shots/" + lang + "-" + matrixTheme + "-" + width + ".png",
            fullPage: true
          });
          if (lang === "vi" && matrixTheme === "light" && width === 390) {
            const second = await pageFor(mc, 1, lang, width, matrixTheme);
            await second.goto(base + "/", { waitUntil: "domcontentloaded" });
            await second.waitForFunction(() => App.socket?.connected);
            const visitorId = (await mc.cookies()).find(c => c.name === "visitor_id").value;
            const active = () => services.analytics.onlineSnapshot().items.find(v => v.visitorId === visitorId);
            for (let i = 0; i < 120 && active()?.connections !== 2; i++) await new Promise(r => setTimeout(r, 50));
            assert.equal(active()?.connections, 2);
            await member.evaluate(() => {
              document.cookie = "qit_cookie_consent=v1_necessary; path=/";
              window.dispatchEvent(
                new CustomEvent("app:cookie-preference", { detail: { analytics: false, changed: true } })
              );
            });
            for (let i = 0; i < 120 && active(); i++) await new Promise(r => setTimeout(r, 50));
            assert.equal(active(), undefined);
            await second.waitForFunction(() => App.socket?.connected);
            assert.equal(
              await second.evaluate(async () => (await fetch("/")).headers.get("X-Analytics-Visit-Id")),
              null
            );
            await second.close();
          }
          if (lang === "vi" && matrixTheme === "light" && width === 390) {
            await guest.goto(base + "/", { waitUntil: "domcontentloaded" });
            await guest.waitForFunction(() => App.socket?.connected);
            const second = await gc.newPage();
            await second.setUserAgent("Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36");
            await second.setViewport({ width, height: 850 });
            await second.setBypassServiceWorker(true);
            second.on("pageerror", e => errors.push(e.message));
            await second.goto(base + "/analytics-native-test", { waitUntil: "domcontentloaded" });
            await second.waitForSelector("script[data-qit-standalone-visit]");
            const visitorId = (await gc.cookies()).find(c => c.name === "visitor_id").value;
            const active = () => services.analytics.onlineSnapshot().items.find(v => v.visitorId === visitorId);
            for (let i = 0; i < 120 && active()?.connections !== 2; i++) await new Promise(r => setTimeout(r, 50));
            assert.equal(active()?.connections, 2);
            await second.click("[data-cookie-settings]");
            await second.click('[data-cookie-action="necessary"]');
            for (let i = 0; i < 120 && active(); i++) await new Promise(r => setTimeout(r, 50));
            assert.equal(active(), undefined);
            await guest.waitForFunction(() => App.socket?.connected);
            await second.reload({ waitUntil: "domcontentloaded" });
            assert.equal(await second.$("script[data-qit-standalone-visit]"), null);
            assert.equal(
              await second.evaluate(async () => (await fetch("/")).headers.get("X-Analytics-Visit-Id")),
              null
            );
            await second.close();
          }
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
