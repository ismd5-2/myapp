const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const services = require("../../services");
const { sessionCookies, httpClient } = require("../helpers/core-client");
const uri = process.env.ISMD5_MANAGEMENT_BROWSER_URI;
test(
  "Management: authenticated API, reader permissions, vi/en light/dark 320/390/1280 and modal lifecycle",
  { skip: !uri, timeout: 240000 },
  async t => {
    assert.equal(uri, "mongodb://127.0.0.1:27177/app_ci_qmanagement_browser");
    await mongoose.connect(uri);
    await mongoose.connection.dropDatabase();
    let server, browser;
    try {
      await services.config.setMany([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" }
      ]);
      const User = require("../../models/User");
      const admin = await User.create({
        name: "Q browser",
        email: "q-browser@example.invalid",
        passwordHash: "unused",
        role: "admin",
        emailVerification: { verified: true },
        settings: { loginAlerts: false }
      });
      const reader = await User.create({
        name: "Q reader",
        email: "q-reader@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["modules.read"] },
        emailVerification: { verified: true },
        settings: { loginAlerts: false }
      });
      server = require("../../app")().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      services.realtime.init(server);
      await require("../../services/managementNodes").heartbeat();
      const token = (await services.auth.createSession(admin, { ip: "127.0.0.1", get: () => "q browser" })).token;
      const readerToken = (await services.auth.createSession(reader, { ip: "127.0.0.1", get: () => "q reader" })).token;
      const read = await httpClient(base, readerToken),
        guest = await httpClient(base);
      assert.equal((await guest.request("/api/admin/management/nodes")).status, 401);
      assert.equal((await read.request("/api/admin/management/nodes")).status, 200);
      assert.equal(
        (
          await read.request("/api/admin/management/rules/dry-run", "POST", {
            ruleId: "redis_unavailable",
            targetNode: require("../../services/runtimeIdentity").nodeId()
          })
        ).status,
        200
      );
      assert.equal((await read.request("/api/admin/management/rules", "PUT", {})).status, 403);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN,
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const cookies = await sessionCookies(base, token);
      const errors = [];
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext(),
              page = await context.newPage();
            await page.setViewport({ width, height: 900 });
            await context.setCookie(...cookies, { name: "lang", value: lang, url: base });
            page.on("pageerror", error => errors.push(error.message));
            await page.goto(base + "/admin?tab=core&coreTab=management&lang=" + lang, {
              waitUntil: "domcontentloaded"
            });
            await page.waitForSelector("[data-management] table tbody tr", { timeout: 30000 });
            await page.evaluate(theme => document.documentElement.setAttribute("data-bs-theme", theme), theme);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
            assert.equal(await page.$$eval("[data-management] table", rows => rows.length), 2);
            await page.evaluate(() =>
              [...document.querySelectorAll("[data-management] button")]
                .find(x => x.textContent.includes(App.t("management.actions")))
                .click()
            );
            await page.evaluate(() =>
              [...document.querySelectorAll("[data-management] a,[data-management] button")]
                .find(x => x.textContent.trim() === App.t("management.rules"))
                .click()
            );
            await page.waitForSelector(".modal.show");
            assert.equal(await page.$$eval(".modal.show section", rows => rows.length), 3);
            assert.equal(await page.$$eval('.modal.show input[type="number"]', rows => rows.length), 1);
            await page.evaluate(() =>
              [...document.querySelectorAll(".modal.show button")]
                .find(x => x.textContent.trim() === App.t("management.dry_run"))
                .click()
            );
            await page.waitForFunction(() =>
              document.querySelector(".modal.show pre")?.textContent.includes("conditions")
            );
            await page.waitForFunction(
              () => !bootstrap.Modal.getInstance(document.querySelector(".modal.show"))?._isTransitioning
            );
            await page.click(".modal.show .btn-close");
            await page.waitForFunction(() => !document.querySelector(".modal.show"));
            if (lang === "vi" && theme === "light" && width === 320) {
              await t.waitFor(() => assert.ok(services.realtime.managementWatching()));
              const calls = [];
              page.on("request", req => {
                const match = new URL(req.url()).pathname.match(/^\/api\/admin\/management\/(nodes|runs)$/);
                if (match) calls.push(match[1]);
              });
              const nodes = require("../../services/managementNodes");
              await nodes.heartbeat();
              await nodes.heartbeat();
              const next = key =>
                page.waitForResponse(res => new URL(res.url()).pathname === "/api/admin/management/" + key);
              const runs = next("runs");
              services.realtime.managementChanged({ nodes: false, runs: true });
              assert.equal((await runs).status(), 200);
              assert.deepEqual(calls, ["runs"]);
              const peers = next("nodes");
              services.realtime.managementChanged({ nodes: true, runs: false });
              assert.equal((await peers).status(), 200);
              assert.deepEqual(calls, ["runs", "nodes"]);
              const both = Promise.all([next("runs"), next("nodes")]);
              services.realtime.managementChanged({});
              await both;
              assert.deepEqual(calls.sort(), ["nodes", "nodes", "runs", "runs"]);
            }
            await context.close();
          }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.realtime.close();
      await new Promise(resolve => (server ? server.close(resolve) : resolve()));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
