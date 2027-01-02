"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const auth = require("../../services/auth");
const realtime = require("../../services/realtime");
const limiter = require("../../middleware/rateLimit");
const { sessionCookies } = require("../helpers/core-client");

test(
  "Admin entry trust: inline verification, familiar devices, real browser Passkey and legacy Docker navigation",
  { timeout: 180000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:\d+\/app_ci(?:\?directConnection=true)?$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_admin_device_browser" });
    await mongoose.connection.dropDatabase();
    const oldUrl = process.env.APP_URL;
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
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
      realtime.init(server);
      const password = "admin-device-browser-password";
      const user = await User.create({
        name: "Device Admin",
        username: "admin_device_browser",
        email: "device-admin@example.invalid",
        passwordHash: bcrypt.hashSync(password, 8),
        role: "admin",
        settings: { loginAlerts: false }
      });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      await page.setCookie({ name: "qit_cookie_consent", value: "v1_necessary", url: base });
      const errors = [],
        privateReads = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("request", request => {
        if (
          request.url().includes("/api/admin/") &&
          !/\/api\/admin\/assets\/(?:js\/admin-access\.js|css\/admin-navigation\.css)(?:\?|$)/.test(request.url())
        )
          privateReads.push(request.url());
      });
      const adminEntry = "/api/admin/assets/js/admin-access.js";
      const adminMain = "/api/admin/assets/js/admin.js";
      const unauthed = await fetch(base + adminEntry);
      assert.equal(unauthed.status, 401);
      assert.match(unauthed.headers.get("cache-control"), /no-store/);
      for (const path of ["/js/admin.js", "/js/admin/users.js", "/default/js/admin.js", "/admin-assets/js/admin.js"]) {
        assert.equal((await fetch(base + path)).status, 404, path);
      }
      const member = await User.create({
        name: "Regular User",
        username: "admin_asset_regular_user",
        email: "admin-asset-user@example.invalid",
        passwordHash: "fixture",
        role: "user"
      });
      const memberSession = await auth.createSession(member, { get: () => "fixture", ip: "127.0.0.1" });
      const memberOptions = { headers: { authorization: "Bearer " + memberSession.token } };
      for (const path of [adminEntry, adminMain, "/API/ADMIN/ASSETS/js/admin.js"])
        assert.equal((await fetch(base + path, memberOptions)).status, 403, path);
      const login = async (fresh = false) => {
        const session = await auth.createSession(
          user,
          { get: () => "browser fixture", ip: "127.0.0.1" },
          { credentialVerified: fresh }
        );
        await page.setCookie({ name: "auth_token", value: session.token, url: base, httpOnly: true });
        return session;
      };
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            // Stop the previous authenticated page's polling before switching sessions.
            await page.goto("about:blank");
            limiter.reset();
            const cookies = await page.cookies(base);
            for (const cookie of cookies.filter(item => item.name.startsWith("admin_device_")))
              await page.deleteCookie({ name: cookie.name, url: base });
            await page.setCookie({ name: "lang", value: lang, url: base });
            await page.evaluateOnNewDocument(mode => {
              if (window === window.top && location.href !== "about:blank") localStorage.setItem("data-bs-theme", mode);
            }, theme);
            await page.setViewport({ width, height: 850 });
            await login();
            if (lang === "vi" && theme === "light" && width === 320) {
              const before = await page.cookies(base);
              const cookie = before.map(item => item.name + "=" + item.value).join("; ");
              const options = { headers: { cookie } };
              assert.equal((await fetch(base + adminEntry, options)).status, 200);
              assert.equal((await fetch(base + adminMain, options)).status, 403);
            }
            privateReads.length = 0;
            await page.goto(base + "/admin?tab=core&coreTab=tracing", { waitUntil: "domcontentloaded" });
            await page.waitForSelector("#admin-device-password");
            assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-bs-theme")), theme);
            assert.equal(privateReads.length, 0, "no Admin feature data before entry verification");
            if (lang === "vi" && theme === "light" && width === 320)
              assert.equal(
                await page.evaluate(async () => (await fetch("/api/admin/assets/js/admin/commerce.js")).status),
                403
              );
            assert.equal(await page.$eval("[data-admin-content]", el => el.classList.contains("d-none")), true);
            assert.equal(await page.$(".swal2-popup"), null);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            await page.type("#admin-device-password", password);
            await page.$eval("#admin-device-password", input => input.form.requestSubmit());
            await page.waitForSelector("[data-ui3-tracing-alerts]");
            if (lang === "vi" && theme === "light" && width === 320) {
              const cookies = await page.cookies(base);
              const cookie = cookies.map(item => item.name + "=" + item.value).join("; ");
              const options = { headers: { cookie } };
              const allowed = await fetch(base + adminMain, options);
              assert.equal(allowed.status, 200);
              assert.match(allowed.headers.get("content-type"), /javascript/);
              assert.match(allowed.headers.get("cache-control"), /private, no-store/);
              assert.equal((await fetch(base + adminMain + ".map", options)).status, 404);
              assert.equal((await fetch(base + adminMain, memberOptions)).status, 403);
              assert.equal((await fetch(base + adminMain)).status, 401);
            }
            assert.equal(await page.$eval('[data-admin-tab="system"]', el => el.classList.contains("active")), true);
            assert.equal(await page.$$eval(".admin-group-menu details", el => el.length), 7);
            assert.ok(await page.$('.admin-group-menu [data-admin-subtab="siteTime"]'));
            if (width < 992) {
              await page.click(".admin-group-sidebar > button");
              await page.waitForSelector(".admin-group-menu.show");
              await page.click(".admin-group-menu > button");
              await page.waitForFunction(() => !document.querySelector(".offcanvas-backdrop"));
            }
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            if (lang === "vi" && theme === "light" && width === 320) {
              await page.click("[data-admin-mobile-toggle]");
              await page.waitForSelector("[data-admin-mobile-drawer].show");
              assert.equal(await page.$eval("[data-admin-mobile-toggle]", button => button.ariaExpanded), "true");
              assert.equal(
                await page.$eval('[data-admin-mobile-view="tracing"]', link => link.getAttribute("aria-current")),
                "page"
              );
              const usersLink = '[data-admin-mobile-view="users"]';
              await page.$eval(usersLink, link => (link.closest("details").open = true));
              await page.$eval(usersLink, link => link.scrollIntoView({ block: "center" }));
              await page.click(usersLink);
              await page.waitForSelector("[data-admin-users-body]");
              await page.waitForFunction(() => !document.querySelector(".offcanvas-backdrop"));
              await page.goBack({ waitUntil: "domcontentloaded" });
              await page.waitForSelector("[data-ui3-tracing-alerts]");
              await page.click(".admin-group-sidebar > button");
              await page.waitForSelector(".admin-group-menu.show");
              await page.click('.admin-group-menu [data-admin-subtab="health"]');
              await page.waitForFunction(
                () =>
                  new URL(location.href).searchParams.get("tab") === "health" &&
                  !document.querySelector(".offcanvas-backdrop")
              );
              await page.goto(base + "/admin?tab=core&coreTab=tracing", { waitUntil: "networkidle0" });
              await page.waitForSelector("[data-ui3-tracing-alerts]");
            }
            assert.equal(await page.$eval("[data-admin-access]", el => el.classList.contains("d-none")), true);
            assert.ok(
              (await page.cookies()).some(
                item => item.name.startsWith("admin_device_") && item.httpOnly && item.sameSite === "Strict"
              )
            );
          }
      // A new session on the familiar browser enters without another password prompt.
      await login();
      await page.goto(base + "/admin?tab=docker", { waitUntil: "domcontentloaded" });
      try {
        await page.waitForFunction(
          () =>
            new URL(location.href).searchParams.get("coreTab") === "docker" &&
            !document.querySelector("[data-admin-content]").classList.contains("d-none")
        );
      } catch (error) {
        const cookies = await page.cookies();
        const proof = cookies.find(item => item.name.startsWith("admin_device_"))?.value;
        console.error(
          "Familiar diagnostic",
          JSON.stringify({
            url: page.url(),
            cookieNames: cookies.map(item => item.name),
            status: await page.evaluate(async () => (await App.request("/api/auth/admin-access/status")).data),
            known: proof
              ? await require("../../models/AdminTrustedDevice").countDocuments({
                  user: user._id,
                  tokenHash: require("node:crypto").createHash("sha256").update(proof).digest("hex"),
                  revokedAt: null,
                  expiresAt: { $gt: new Date() }
                })
              : 0,
            gate: await page.$eval("[data-admin-access]", el => el.textContent)
          })
        );
        throw error;
      }
      assert.equal(await page.$("#admin-device-password"), null);
      // A separate browser with the same account/IP/UA must still verify at entry.
      const secondContext = await browser.createBrowserContext();
      try {
        const secondPage = await secondContext.newPage();
        const secondReads = [];
        secondPage.on("request", request => {
          if (
            request.url().includes("/api/admin/") &&
            !/\/api\/admin\/assets\/(?:js\/admin-access\.js|css\/admin-navigation\.css)(?:\?|$)/.test(request.url())
          )
            secondReads.push(request.url());
        });
        await secondPage.goto(base + "/login", { waitUntil: "networkidle0" });
        await secondPage.evaluate(
          async (identifier, password) => {
            await App.request("/api/auth/login", { method: "POST", body: { identifier, password } });
          },
          user.username,
          password
        );
        assert.equal(
          (await secondPage.cookies()).some(item => item.name.startsWith("admin_device_")),
          false
        );
        await secondPage.goto(base + "/admin?tab=core&coreTab=tracing", { waitUntil: "networkidle0" });
        await secondPage.waitForSelector("#admin-device-password");
        assert.equal(secondReads.length, 0, "trust on the first browser never unlocks the second browser");
        assert.equal(await secondPage.$eval("[data-admin-content]", el => el.classList.contains("d-none")), true);
        assert.equal(await page.$("#admin-device-password"), null, "first browser remains trusted");
        await secondPage.type("#admin-device-password", password);
        await secondPage.$eval("#admin-device-password", input => input.form.requestSubmit());
        await secondPage.waitForSelector("[data-ui3-tracing-alerts]");
        const firstProof = (await page.cookies()).find(item => item.name.startsWith("admin_device_"));
        const secondProof = (await secondPage.cookies()).find(item => item.name.startsWith("admin_device_"));
        assert.ok(firstProof && secondProof);
        assert.notEqual(firstProof.value, secondProof.value, "each verified browser holds its own proof");
      } finally {
        await secondContext.close();
      }
      await page.waitForSelector('[data-core-tab="docker"]');
      assert.equal(await page.$('[data-admin-subtab="docker"]'), null);
      await page.goto(base + "/admin?tab=core", { waitUntil: "networkidle0" });
      assert.equal(await page.$(".monaco-editor"), null);
      assert.equal(await page.$('script[src*="/api/admin/assets/js/admin/code-editor.js"]'), null);
      assert.equal(await page.$$eval(".admin-group-menu details", nodes => nodes.length), 6);
      await page.goto(base + "/admin?tab=core&coreTab=permissions", { waitUntil: "networkidle0" });
      assert.equal(await page.$eval('[data-admin-tab="users"]', el => el.classList.contains("active")), true);
      await page.goto(base + "/admin?tab=mobileApp", { waitUntil: "networkidle0" });
      assert.equal(await page.$eval('[data-admin-tab="site"]', el => el.classList.contains("active")), true);
      assert.equal(
        await page.$eval("[data-admin-panel]", el =>
          Boolean(document.getElementById(el.getAttribute("aria-labelledby")))
        ),
        true
      );
      for (const [target, parent, renderer] of [
        ["core&coreTab=apiMonitor", "core", "renderApiMonitor"],
        ["core&coreTab=cache", "core", "renderAdminCacheMonitor"],
        ["errorPages", "site", "renderErrorPageManager"]
      ]) {
        await page.goto(base + "/admin?tab=" + target, { waitUntil: "networkidle0" });
        assert.equal(
          await page.$eval('[data-admin-tab="' + parent + '"]', el => el.classList.contains("active")),
          true
        );
        assert.equal(await page.evaluate(name => typeof window[name], renderer), "function");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      }
      await page.goto(base + "/admin?tab=core&coreTab=docker", { waitUntil: "networkidle0" });
      await page.click('[data-admin-tab="core"]');
      await page.waitForFunction(
        () =>
          new URL(location.href).searchParams.get("tab") === "core" &&
          !new URL(location.href).searchParams.has("coreTab") &&
          document.querySelector(".admin-group-menu")
      );
      assert.equal(await page.$(".monaco-editor"), null);

      const reader = await User.create({
        name: "P0 delegated reader",
        username: "p0_delegated_reader",
        email: "p0-reader@example.invalid",
        passwordHash: "fixture",
        permissions: { admin: ["users.read", "system.read", "updates.read"] },
        emailVerification: { verified: true }
      });
      const readerSession = await auth.createSession(reader, { get: () => "fixture", ip: "127.0.0.1" });
      const readerContext = await browser.createBrowserContext();
      try {
        const record = await readerContext.newPage();
        record.on("pageerror", error => errors.push(error.message));
        await record.setViewport({ width: 390, height: 850 });
        await record.setCookie(...(await sessionCookies(base, readerSession.token)));
        limiter.reset();
        await record.goto(base + "/admin?tab=users", { waitUntil: "domcontentloaded" });
        await record.waitForSelector("[data-admin-users-body] tr");
        assert.equal(await record.$('[data-admin-mobile-view="commerce"]'), null);
        assert.equal(await record.$('[data-admin-mobile-view="siteTime"]'), null);
        await record.select('[data-user-filter="role"]', "user");
        await record.locator("[data-admin-search]").fill("P0 delegated reader");
        await record.waitForFunction(
          () =>
            document.querySelector("[data-admin-users-body]").textContent.includes("P0 delegated reader") &&
            document.querySelectorAll("[data-admin-users-body] tr").length === 1
        );
        await record.waitForFunction(() => history.state?.adminUsersFilters?.search === "P0 delegated reader");
        await record.click('[data-admin-users-body] tr [data-bs-toggle="dropdown"]');
        await record.locator("[data-admin-users-body] tr .dropdown-menu.show .dropdown-item").click();
        await record.waitForSelector(".app-editor-modal.show #admin-user-panel-activity");
        assert.equal(await record.$("#admin-user-tab-security"), null);
        assert.match(await record.$eval(".app-editor-modal.show", el => el.textContent), /P0 delegated reader/);
        await record.keyboard.press("Escape");
        await record.waitForSelector(".app-editor-modal", { hidden: true });
        await record.reload({ waitUntil: "domcontentloaded" });
        await record.waitForSelector("[data-admin-users-body] tr");
        assert.equal(await record.$eval('[data-user-filter="role"]', el => el.value), "user");
        assert.equal(await record.$eval("[data-admin-search]", el => el.value), "P0 delegated reader");

        await require("../../models/SystemLog").create([
          { level: "warn", message: "p0.warning", statusCode: 422 },
          { level: "error", message: "p0.error", statusCode: 503 }
        ]);
        await record.goto(base + "/admin?tab=logs", { waitUntil: "domcontentloaded" });
        const logs = "[data-admin-system-logs]";
        await record.waitForSelector(logs + " [data-log-key]");
        const toolbar = "[data-admin-panel] form.admin-operation-toolbar";
        await record.select(toolbar + ' [name="level"]', "warn");
        await record.select(toolbar + ' [name="status"]', "4xx");
        const filtered = record.waitForResponse(response => {
          const url = new URL(response.url());
          return (
            url.pathname === "/api/admin/system/logs" &&
            url.searchParams.get("level") === "warn" &&
            url.searchParams.get("status") === "4xx"
          );
        });
        const apply = toolbar + ' button[type="submit"]';
        await record.$eval(apply, el => el.scrollIntoView({ block: "center" }));
        await record.locator(apply).click();
        assert.equal((await filtered).status(), 200);
        await record.waitForFunction(
          selector => {
            const text = document.querySelector(selector)?.textContent || "";
            return text.includes("p0.warning") && !text.includes("p0.error");
          },
          {},
          logs
        );
        assert.doesNotMatch(await record.$eval(logs, el => el.textContent), /p0\.error/);
        const details = logs + " [data-log-key] button";
        await record.$eval(details, el => el.scrollIntoView({ block: "center" }));
        await record.locator(details).click();
        await record.waitForSelector(".app-editor-modal.show pre");
        assert.match(await record.$eval(".app-editor-modal.show pre", el => el.textContent), /p0\.warning/);
        await record.keyboard.press("Escape");
        await record.waitForSelector(".app-editor-modal", { hidden: true });
        assert.equal(await record.$eval(toolbar + ' [name="level"]', el => el.value), "warn");

        const updates = require("../../services/systemUpdates");
        const originalStatus = updates.status;
        const originalSubscribe = updates.subscribe;
        const sha = "b".repeat(40);
        const deploymentFixture = async () => ({
          available: true,
          current: { sha, version: "1.0.0" },
          production: {
            runs: [124, 123].map(runId => ({
              runId,
              repository: "previous-user/widget",
              attempt: 1,
              sha,
              status: "completed",
              conclusion: "success",
              source: runId === 124 ? "auto" : "admin",
              startedAt: "2026-01-01T12:00:00Z",
              updatedAt: "2026-01-01T12:01:00Z",
              url: "https://github.com/previous-user/widget/actions/runs/" + runId,
              steps: [{ name: "P0 deployment step", status: "completed", conclusion: "success" }]
            }))
          }
        });
        // The page hydrates over HTTP and Socket.IO. Both must return the same
        // synthetic history, independent of which reply arrives first.
        updates.status = deploymentFixture;
        updates.subscribe = deploymentFixture;
        try {
          const older = '[data-production-run="123-1"]';
          await record.goto(base + "/admin?tab=updates", { waitUntil: "domcontentloaded" });
          await record.waitForSelector(older);
          await record.$eval(older + " summary", el => el.click());
          await record.waitForFunction(() => new URL(location.href).searchParams.get("deployRun") === "123-1");
          await record.reload({ waitUntil: "domcontentloaded" });
          await record.waitForSelector(older + "[open] a");
          assert.match(await record.$eval(older, el => el.textContent), /P0 deployment step/);
          assert.equal(
            await record.$eval(older + " a", el => el.href),
            "https://github.com/previous-user/widget/actions/runs/123"
          );
        } finally {
          updates.status = originalStatus;
          updates.subscribe = originalSubscribe;
        }
      } finally {
        await readerContext.close();
      }
      limiter.reset();
      // Enroll and exercise a real resident credential using Chromium's CTAP2 authenticator.
      const cdp = await page.createCDPSession();
      await cdp.send("WebAuthn.enable");
      await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true
        }
      });
      await page.evaluate(async password => {
        const data = (
          await App.request("/api/auth/passkeys/options", {
            method: "POST",
            body: { name: "Admin browser key", currentPassword: password }
          })
        ).data;
        const response = await SimpleWebAuthnBrowser.startRegistration({ optionsJSON: data.options });
        await App.request("/api/auth/passkeys/verify", {
          method: "POST",
          body: { challengeId: data.challengeId, response }
        });
      }, password);
      for (const cookie of (await page.cookies()).filter(item => item.name.startsWith("admin_device_")))
        await page.deleteCookie({ name: cookie.name, url: base });
      const passkeySession = await login();
      limiter.reset();
      await page.goto(base + "/admin?tab=core&coreTab=tracing", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#admin-device-password");
      await page.$eval('[data-admin-access] button[type="button"]', button => button.click());
      await page.waitForSelector("[data-ui3-tracing-alerts]");
      assert.equal(await page.$("#admin-device-password"), null);
      // Device enrollment alone cannot authorize a sensitive action.
      const actionStatus = () =>
        page.evaluate(async () => (await App.request("/api/auth/admin-access/action/status")).data);
      assert.equal((await actionStatus()).recent, false);
      const verification = page.evaluate(() => App.ensureRecentAuth({ sensitive: true }));
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await page.click(".swal2-confirm");
      assert.equal(await verification, true);
      assert.equal((await actionStatus()).recent, true);
      await page.waitForSelector(".swal2-popup", { hidden: true });
      await page.waitForSelector("[data-admin-reauth]:not([disabled])");
      await page.click("[data-admin-reauth]");
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await page.click(".swal2-confirm");
      await page.waitForFunction(() => document.querySelector("[data-admin-reauth]").ariaPressed === "false");
      await require("../../models/AuthSession").updateOne(
        { _id: passkeySession.sessionId },
        { $set: { adminActionAt: null, reauthenticatedAt: null, credentialVerifiedAt: null } }
      );
      const checkAllActions = async () => {
        assert.equal(await page.evaluate(() => App.ensureRecentAuth()), true);
        assert.equal(await page.evaluate(() => App.ensureRecentAuth({ sensitive: true, strict: true })), true);
        assert.equal(await page.evaluate(() => App.ensureRecentAuth({ sensitive: true, force: true })), true);
        assert.equal(await page.$(".recent-auth-dialog"), null);
      };
      await checkAllActions();
      assert.equal((await actionStatus()).recent, false);
      await page.click("[data-admin-reauth]");
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await page.click(".swal2-confirm");
      await page.waitForFunction(() => document.querySelector("[data-admin-reauth]").ariaPressed === "true");
      const standardCheck = page.evaluate(() => App.ensureRecentAuth());
      await page.waitForSelector("[data-recent-auth-method]", { visible: true });
      assert.equal(await page.$eval("[data-recent-auth-method]", input => input.value), "passkey");
      await page.click(".swal2-confirm");
      assert.equal(await standardCheck, true);
      assert.equal((await actionStatus()).recent, true);
      await page.waitForSelector(".swal2-popup", { hidden: true });
      await checkAllActions();
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-admin-reauth]:not([disabled])");
      await checkAllActions();
      // The library lives outside /admin but its mutations use the same Admin action policy.
      await require("../../models/AuthSession").updateOne(
        { _id: passkeySession.sessionId },
        { $set: { adminActionAt: new Date(Date.now() - 300000), reauthenticatedAt: null, credentialVerifiedAt: null } }
      );
      await page.setViewport({ width: 390, height: 844 });
      await page.goto(base + "/addons/examples", { waitUntil: "domcontentloaded" });
      const installButton = ".addon-library-entry button.btn-primary:not(:disabled)";
      await page.waitForSelector(installButton);
      await page.$eval(installButton, button => button.click());
      await page.waitForSelector("[data-recent-auth-method]", { visible: true });
      assert.equal(await page.$eval("[data-recent-auth-method]", input => input.value), "passkey");
      assert.equal(await page.evaluate(() => App.ensureRecentAuth()), false, "second Admin action cannot join");
      await page.click(".swal2-cancel");
      await page.waitForSelector(".swal2-popup", { hidden: true });
      assert.equal((await actionStatus()).recent, false);
      const libraryCheck = page.evaluate(() => App.ensureRecentAuth());
      await page.waitForSelector("[data-recent-auth-method]", { visible: true });
      await page.click(".swal2-confirm");
      assert.equal(await libraryCheck, true);
      assert.equal((await actionStatus()).recent, true);
      await page.goto(base + "/admin?tab=core&coreTab=tracing", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-admin-forget]", { visible: true });
      await page.click("[data-admin-forget]");
      await page.waitForSelector(".swal2-confirm");
      await page.click(".swal2-confirm");
      await page.waitForSelector("#admin-device-password");
      assert.equal(
        new URL(page.url()).pathname,
        "/admin",
        "forgetting trust returns to entry verification without logging out"
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      process.env.APP_URL = oldUrl;
    }
  }
);
