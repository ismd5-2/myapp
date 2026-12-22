"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const Node = require("../../models/ClusterCapacityNode");
const Sample = require("../../models/SloCapacitySample");
const services = require("../../services");
const capacity = services.sloCapacity;
const { httpClient, socketClient, until } = require("../helpers/core-client");

test(
  "UI3 capacity bounded snapshots, save/reload, real sockets and lifecycle matrix",
  {
    skip: !process.env.UI3_CAPACITY_MONGO_URI && "requires disposable UI3_CAPACITY_MONGO_URI",
    timeout: 240000
  },
  async t => {
    assert.match(process.env.UI3_CAPACITY_MONGO_URI, /^mongodb:\/\/127\.0\.0\.1:37139\/app_ci$/);
    await mongoose.connect(process.env.UI3_CAPACITY_MONGO_URI, { dbName: "app_ci_ui3_capacity36" });
    let server, browser;
    const previousUrl = process.env.APP_URL;
    const sockets = [],
      errors = [];
    try {
      await mongoose.connection.dropDatabase();
      await Config.create(
        Object.entries({ setup_completed: true, analytics_enabled: false, single_login_session: false }).map(
          ([key, value]) => ({ key, value, type: "boolean" })
        )
      );
      await services.config.load();
      const makeUser = (name, role, grants = []) =>
        User.create({
          name,
          username: name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role,
          permissions: { admin: grants },
          settings: { loginAlerts: false }
        });
      const admin = await makeUser("ui3_capacity_admin", "admin");
      const reader = await makeUser("ui3_capacity_reader", "user", ["system.read"]);
      const outsider = await makeUser("ui3_capacity_none", "user");
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      services.realtime.init(server);
      const fourHoursAgo = new Date(Date.now() - 4 * 3600000);
      await Sample.create({
        bucket: fourHoursAgo,
        measuredAt: fourHoursAgo,
        summary: { capacity: { requestRatePerSecond: 12, jobs: { backlog: null }, webhooks: { backlog: 3 } } }
      });
      await capacity.init();
      const value = await capacity.snapshot({ force: true });
      const summary = {
        ...value,
        label: "<img src=x onerror=alert(1)>",
        release: { coreVersion: "fixture", releaseSha: "f".repeat(40) },
        clusterTransport: { configured: false }
      };
      await Node.create(
        Array.from({ length: 65 }, (_, i) => ({
          _id: "ui3-node-" + i,
          measuredAt: new Date(Date.now() - 1000 - i),
          summary
        }))
      );
      const snapshot = await capacity.snapshot({ force: true });
      assert.equal(snapshot.cluster.nodes.length, 64);
      assert.equal(snapshot.cluster.limited, true);
      const auth = await services.auth.createSession(admin, { get: () => "UI3 capacity", ip: "127.0.0.1" });
      const client = await httpClient(base, auth.token);
      assert.equal((await client.request("/api/admin/system/capacity?hours=24")).status, 200);
      const [hour, day] = await Promise.all([capacity.snapshot({ historyHours: 1 }), capacity.snapshot()]);
      assert.equal(day.baseline.samples, hour.baseline.samples + 1);
      assert.equal(day.baseline.items.find(item => +item.measuredAt === +fourHoursAgo).jobBacklog, null);
      assert.equal(day.baseline.summary.peakWebhookBacklog, 3);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext(),
              page = await context.newPage();
            page.on("pageerror", error => errors.push(error.message));
            await page.setViewport({ width, height: 844 });
            await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), theme);
            await page.setCookie(...(await sessionCookies(base, auth.token)), { name: "lang", value: lang, url: base });
            const reads = [];
            page.on("request", req => {
              if (req.url().includes("/api/admin/system/capacity?")) reads.push(req.url());
            });
            await page.goto(base + "/admin?tab=capacity", { waitUntil: "networkidle0" });
            try {
              await page.waitForFunction(() => document.querySelectorAll("[data-cluster-nodes] tr").length === 50, {
                timeout: 15000
              });
            } catch (error) {
              t.diagnostic(
                JSON.stringify(
                  await page.evaluate(() => ({
                    rows: document.querySelectorAll("[data-cluster-nodes] tr").length,
                    status: document.querySelector('[data-table-id="admin.slo-nodes"] [role="status"]')?.textContent,
                    capacity: document.querySelector("[data-capacity-status]")?.textContent
                  }))
                )
              );
              throw error;
            }
            if (lang === "vi" && theme === "light" && width === 1280) {
              await page.waitForSelector("[data-capacity-trend] .apexcharts-canvas");
              assert.equal(await page.$$eval('[data-error-budget-state="incomplete"]', nodes => nodes.length), 3);
              await page.select("[data-capacity-trend-metric]", "webhookBacklog");
              await page.waitForSelector("[data-capacity-trend] .apexcharts-canvas");
              const jump = '[data-table-id="admin.slo-nodes"] input[type="number"]';
              await page.$eval(jump, input => {
                input.value = "2";
                input.form.requestSubmit();
              });
              await page.waitForFunction(() => document.querySelectorAll("[data-cluster-nodes] tr").length === 14);
              await page.select("[data-capacity-baseline-range]", "1");
              await page.waitForFunction(
                () => document.querySelector("[data-capacity-baseline-status]")?.dataset.hours === "1"
              );
              await page.select("[data-capacity-baseline-range]", "24");
              await page.waitForFunction(
                () => document.querySelector("[data-capacity-baseline-status]")?.dataset.hours === "24"
              );
            }
            await page.waitForFunction(() => App.socket?.connected);
            assert.equal(await page.$$eval("[data-slo-groups] tr", rows => rows.length), 8);
            assert.equal(await page.$$eval("[data-cluster-nodes] img", rows => rows.length), 0);
            assert.equal(await page.$eval("[data-cluster-nodes]", el => el.textContent.includes("<img")), true);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
            assert.equal(await page.$eval("[data-capacity-settings] input", el => el.disabled), false);
            await page.$eval('[data-setting="capacity.requestRps"]', el => (el.value = "987"));
            await page.evaluate(() => document.querySelector("[data-capacity-settings]").scrollIntoView());
            await page.screenshot({ path: "/tmp/ui3-capacity36-" + lang + "-" + theme + "-" + width + ".png" });
            await page.evaluate(() => document.querySelector("[data-admin-panel] button.btn-light-primary").click());
            await page.waitForNetworkIdle({ idleTime: 300 });
            assert.equal(await page.$eval('[data-setting="capacity.requestRps"]', el => el.value), "987");
            if (lang === "vi" && theme === "light" && width === 1280) {
              const before = reads.length;
              await page.evaluate(() => document.querySelector("[data-capacity-settings] button").click());
              await until(() => capacity.settings().capacity.requestRps === 987);
              assert.equal((await Config.findOne({ key: "slo_capacity_settings" }).lean()).type, "object");
              await page.waitForNetworkIdle({ idleTime: 300 });
              assert.ok(reads.length > before, "successful save must reload snapshot");
              assert.equal(
                (await require("../../models/AuditLog").exists({ action: "system.capacity_settings" })) !== null,
                true
              );
            }
            if (lang === "en" && theme === "dark" && width === 320) {
              await page.evaluate(() => {
                App.socket.disconnect();
                window.capacityOriginal = App.request;
                App.request = (url, options) =>
                  url.includes("/capacity?")
                    ? Promise.reject(new Error("Fixture retry"))
                    : capacityOriginal(url, options);
                document.querySelector("[data-admin-panel] button.btn-light-primary").click();
              });
              await page.waitForSelector("[data-capacity-retry]");
              await page.evaluate(() => {
                App.request = capacityOriginal;
                document.querySelector("[data-capacity-retry]").click();
              });
              await page.waitForFunction(() => !document.querySelector("[data-capacity-retry]"));
              await page.evaluate(() => App.socket.connect());
              await page.waitForFunction(() => App.socket.connected);
              await page.waitForNetworkIdle({ idleTime: 300 });
              await page.evaluate(() => {
                window.capacityPending = [];
                App.request = (url, options = {}) =>
                  url.includes("/capacity?")
                    ? new Promise(resolve => capacityPending.push({ resolve, signal: options.signal }))
                    : capacityOriginal(url, options);
                document.querySelector("[data-admin-panel] button.btn-light-primary").click();
              });
              await page.waitForFunction(() => capacityPending.length === 1);
              const id = await page.evaluate(() => App.socket.id);
              const live = structuredClone(snapshot);
              live.capacity.requestRatePerSecond = 777;
              services.realtime.io.sockets.sockets.get(id).emit("system:capacity", live);
              await page.waitForFunction(() =>
                document.querySelector("[data-admin-panel]").textContent.includes("777")
              );
              await page.evaluate(old => capacityPending[0].resolve({ data: old }), snapshot);
              await page.waitForFunction(
                () => !document.querySelector("[data-admin-panel] button.btn-light-primary").disabled
              );
              assert.equal(
                await page.evaluate(() => document.querySelector("[data-admin-panel]").textContent.includes("777")),
                true
              );
              assert.equal(await page.$eval('[data-setting="capacity.requestRps"]', el => el.value), "987");
              // Hold a watch acknowledgement, then deliver a newer real socket event.
              await page.evaluate(() => {
                window.capacityEmit = App.socket.emit;
                App.socket.emit = function (name, enabled, ack) {
                  if (name === "system:capacity-watch" && enabled === true) {
                    window.capacityAck = ack;
                    return this;
                  }
                  return capacityEmit.apply(this, arguments);
                };
                document.dispatchEvent(new Event("visibilitychange"));
              });
              await page.waitForFunction(() => typeof capacityAck === "function");
              live.capacity.requestRatePerSecond = 888;
              services.realtime.io.sockets.sockets.get(id).emit("system:capacity", live);
              await page.waitForFunction(() =>
                document.querySelector("[data-admin-panel]").textContent.includes("888")
              );
              await page.evaluate(old => capacityAck(old), snapshot);
              assert.equal(
                await page.evaluate(() => document.querySelector("[data-admin-panel]").textContent.includes("888")),
                true
              );
              await page.evaluate(() => document.querySelector("[data-admin-panel] button.btn-light-primary").click());
              await page.waitForFunction(() => capacityPending.length === 2);
              await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
              await page.waitForSelector("[data-admin-users-body]");
              assert.equal(await page.evaluate(() => capacityPending[1].signal.aborted), true);
              await page.evaluate(old => {
                capacityPending[1].resolve({ data: old });
                capacityAck(old);
                App.request = capacityOriginal;
                App.socket.emit = capacityEmit;
              }, snapshot);
              assert.equal(await page.evaluate(() => App.socket.listeners("system:capacity").length), 0);
              assert.equal(await page.$$eval("[data-capacity-settings]", els => els.length), 0);
            }
            await context.close();
            t.diagnostic(lang + "/" + theme + "/" + width + " PASS");
          }
      for (const user of [reader, outsider]) {
        require("../../middleware/rateLimit").reset();
        const session = await services.auth.createSession(user, { get: () => "UI3 capacity ACL", ip: "127.0.0.1" });
        const api = await httpClient(base, session.token);
        assert.equal((await api.request("/api/admin/system/capacity?hours=24")).status, user === reader ? 200 : 403);
        assert.equal(
          (await api.request("/api/admin/system/capacity/settings", "PUT", { capacity: { requestRps: 12 } })).status,
          403
        );
        const socket = await socketClient(base, session.token, services.realtime);
        sockets.push(socket);
        const ack = await socket.request("system:capacity-watch", true);
        if (user === reader) {
          assert.ok(ack.capacity);
          await capacity.refresh();
          await until(() => socket.events.some(([name]) => name === "system:capacity"));
          socket.send("system:capacity-watch", false);
          const page = await browser.newPage();
          await page.setCookie(...(await sessionCookies(base, session.token)));
          await page.goto(base + "/admin?tab=capacity", { waitUntil: "networkidle0" });
          await page.waitForSelector("[data-slo-groups] tr");
          assert.equal(await page.$$eval("[data-capacity-settings] input", els => els.every(el => el.disabled)), true);
          assert.equal(await page.$$eval("[data-capacity-settings] button", els => els.length), 0);
          await page.close();
        } else {
          assert.equal(ack.error, "forbidden");
          await capacity.refresh();
          // An ordered reply proves the socket consumed the preceding refresh.
          assert.equal((await socket.request("system:capacity-watch", true)).error, "forbidden");
          assert.equal(
            socket.events.some(([name]) => name === "system:capacity"),
            false
          );
        }
      }
      assert.deepEqual(errors, []);
    } finally {
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
      for (const client of sockets) client.ws.close();
      await browser?.close();
      capacity.stop();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
