const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const realtimeCluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");

test(
  "strict CSP keeps login, register and admin usable without unsafe script execution",
  { timeout: 90000 },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_csp_hardening" });
    await mongoose.connection.dropDatabase();
    services.cspReports.clear();

    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;

      await Config.init();
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_language", value: "vi", type: "string" },
        { key: "login_captcha_enabled", value: false, type: "boolean" }
      ]);
      await services.config.load();

      const admin = await User.create({
        name: "CSP Admin",
        username: "csp_admin",
        email: "csp-admin@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });

      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });

      const page = await browser.newPage();
      const pageErrors = [];
      await page.evaluateOnNewDocument(() => {
        window.__cspViolations = [];
        document.addEventListener("securitypolicyviolation", event => {
          window.__cspViolations.push({
            disposition: event.disposition,
            directive: event.effectiveDirective,
            blocked: event.blockedURI
          });
        });
      });
      page.on("pageerror", error => pageErrors.push(error.message));

      const assertStrictPage = async (path, selector) => {
        const response = await page.goto(base + path, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(selector);
        await page.waitForNetworkIdle({ idleTime: 300 });

        const policy = response.headers()["content-security-policy"] || "";
        assert.match(policy, /script-src [^;]*'nonce-[^']+'/);
        assert.match(policy, /script-src-attr 'none'/);
        assert.doesNotMatch(policy, /'unsafe-eval'/);
        assert.doesNotMatch(policy, /script-src [^;]*'unsafe-inline'/);

        const inlineScripts = await page.$$eval("script:not([src])", scripts =>
          scripts
            .filter(script => !script.type || /javascript|ecmascript/i.test(script.type))
            .map(script => ({ nonce: script.nonce, text: script.textContent.trim().slice(0, 40) }))
        );
        assert.ok(inlineScripts.length > 0);
        assert.ok(
          inlineScripts.every(script => Boolean(script.nonce)),
          JSON.stringify(inlineScripts)
        );

        const enforced = await page.evaluate(() =>
          (window.__cspViolations || []).filter(item => item.disposition === "enforce")
        );
        assert.deepEqual(enforced, []);
      };

      await assertStrictPage("/auth/login", "#kt_sign_in_form");
      await assertStrictPage("/auth/register", "#kt_sign_up_form");

      const session = await services.auth.createSession(admin, {
        ip: "127.0.0.1",
        get: () => "CSP browser"
      });
      await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: "vi", url: base });
      await assertStrictPage("/admin?tab=users", "[data-admin-users-body]");

      assert.deepEqual(pageErrors, []);

      const reportResponse = await fetch(base + "/api/security/csp-report", {
        method: "POST",
        headers: { "content-type": "application/csp-report" },
        body: JSON.stringify({
          "csp-report": {
            "document-uri": base + "/auth/login?token=hidden",
            "effective-directive": "script-src-elem",
            "blocked-uri": "inline",
            disposition: "report",
            "status-code": 200
          }
        })
      });
      assert.equal(reportResponse.status, 204);
      const reportSnapshot = services.cspReports.snapshot();
      assert.equal(reportSnapshot.violations, 1);
      assert.equal(reportSnapshot.items[0].document, base + "/auth/login");
    } finally {
      await browser?.close();
      services.realtime.close();
      await realtimeCluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
