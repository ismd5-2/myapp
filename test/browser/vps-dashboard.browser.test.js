"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  services = require("../../services");
const ops = require("../../services/adminOperations"),
  capacity = require("../../services/adminCapacity");
const bridge = require("../../services/adminHostBridge"),
  fleet = require("../../services/vpsFleet");
const Node = require("../../models/VpsNode");
const { sessionCookies } = require("../helpers/core-client");
const uri = process.env.VPS_DASHBOARD_TEST_MONGO_URI;
if (uri && !/\/vps_dashboard_test(?:[?]|$)/.test(uri)) throw new Error("dedicated_vps_dashboard_database_required");
test(
  "Overview automatically adds, renames and removes VPS options through live snapshots",
  { skip: !uri, timeout: 180000 },
  async t => {
    await mongoose.connect(uri, { dbName: "vps_dashboard_browser" });
    let browser, server;
    const pageErrors = [];
    try {
      await mongoose.connection.dropDatabase();
      await services.config.setMany([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" }
      ]);
      const user = await require("../../models/User").create({
        name: "Dashboard browser",
        username: "vps_dashboard_browser",
        email: "vps-dashboard@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      t.mock.method(require("../../services/systemUpdates"), "available", async () => false);
      let ticks = 0;
      t.mock.method(bridge, "run", async (_id, action) => {
        if (action !== "snapshot") throw new Error("fixture_read_only");
        return {
          state: "available",
          identity: "fixture-physical-host",
          bootId: "fixture-boot",
          measuredAt: new Date().toISOString(),
          cpu: { counters: ["cpu", 10 + ticks++ * 5, 0, 10, 80 + ticks * 20] },
          memory: { MemAvailableBytes: 2 * 1024 ** 3 },
          mounts: [{ state: "available", data: { availableBytes: 3 * 1024 ** 3 } }]
        };
      });
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await services.config.set("site_url", base, "string", "", true);
      services.realtime.init(server);
      ops.start();
      const token = (await services.auth.createSession(user, { ip: "127.0.0.1", get: () => "VPS Dashboard browser" }))
        .token;
      const cookies = await sessionCookies(base, token);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"]
      });
      const req = { user: user.toObject(), ip: "127.0.0.1", get: () => "VPS Dashboard browser fixture" };
      for (const [index, [lang, theme, width]] of [
        ["vi", "light", 390],
        ["vi", "dark", 1280],
        ["en", "dark", 390],
        ["en", "light", 1280]
      ].entries()) {
        require("../../middleware/rateLimit").reset();
        const context = await browser.createBrowserContext(),
          page = await context.newPage();
        page.on("pageerror", error => pageErrors.push(error.message));
        await page.setViewport({ width, height: 900 });
        await context.setCookie(...cookies, { name: "lang", value: lang, url: base });
        let reads = 0;
        page.on("request", request => {
          if (new URL(request.url()).pathname === "/api/bff/v1/admin/dashboard") reads++;
        });
        await page.goto(base + "/admin?lang=" + lang, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("[data-operation-node]", { timeout: 30000 });
        await page.waitForSelector("[data-operation-kpi=cpu]", { timeout: 30000 });
        await page.waitForFunction(() => window.App?.socket?.connected);
        await page.evaluate(theme => document.documentElement.setAttribute("data-bs-theme", theme), theme);
        const label = "VPS mới <img src=x onerror=window.__vpsXss=1> " + index;
        const created = await fleet.create(
          req,
          {
            label,
            environment: "test",
            address: "192.0.2." + (40 + index),
            port: 22,
            username: "root",
            fingerprint: "SHA256:" + "a".repeat(43),
            password: "isolated-browser-password"
          },
          "browser_vps_create_request_" + index
        );
        await fleet.operation(req, created.id, "cancel");
        const id = String(created.node),
          host = (await bridge.list({ includeFleet: true })).find(item => item.id === id);
        await capacity.collectHost(host);
        await capacity.collectHost(host);
        const before = reads;
        ops.invalidateHosts();
        await ops.sample();
        await page.waitForFunction(
          (id, label) =>
            [...document.querySelector("[data-operation-node]").options].some(
              option => option.value === id && option.textContent === label
            ),
          { timeout: 15000 },
          id,
          label
        );
        assert.equal(reads, before, "VPS appearance must arrive over the existing socket without HTTP polling");
        await page.select("[data-operation-node]", id);
        await page.waitForFunction(() =>
          document.querySelector("[data-operation-kpi=ram]")?.textContent.includes("2.00 GiB")
        );
        assert.equal(await page.evaluate(() => window.__vpsXss), undefined);
        assert.equal(await page.$$eval("[data-admin-panel] img[src=x]", items => items.length), 0);
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          true,
          "long labels must fit the viewport"
        );
        await fleet.edit(
          req,
          id,
          { revision: 1, label: "VPS renamed " + index },
          "browser_vps_rename_request_" + index
        );
        ops.invalidateHosts();
        await ops.sample();
        await page.waitForFunction(
          (id, label) =>
            [...document.querySelector("[data-operation-node]").options].some(
              option => option.value === id && option.textContent === label
            ),
          { timeout: 15000 },
          id,
          "VPS renamed " + index
        );
        await Node.updateOne({ _id: id }, { $set: { activeRegistration: false, state: "removed" } });
        ops.invalidateHosts();
        await ops.sample();
        await page.waitForFunction(
          id =>
            ![...document.querySelector("[data-operation-node]").options].some(option => option.value === id) &&
            document.querySelector("[data-operation-node]").value === "local",
          { timeout: 15000 },
          id
        );
        await context.close();
      }
      assert.deepEqual(pageErrors, []);
    } finally {
      ops.stop();
      await browser?.close();
      if (services.realtime.io) await new Promise(resolve => services.realtime.io.close(resolve));
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
