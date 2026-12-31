"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  User = require("../../models/User"),
  Config = require("../../models/Config"),
  Log = require("../../models/SystemLog"),
  services = require("../../services"),
  health = require("../../services/systemHealth"),
  email = require("../../services/email");
const { httpClient, socketClient, until } = require("../helpers/core-client");

// Drive the same socket as the page, with a controlled clock for samples and gaps.
async function checkHealthControls(page, snapshot) {
  const socket = services.realtime.io.sockets.sockets.get(await page.evaluate(() => App.socket.id));
  health.unsubscribe(socket);
  const sample = structuredClone(snapshot);
  const start = Date.now() + 60000;
  const at = seconds => new Date(start + seconds * 1000).toISOString();
  sample.checkedAt = at(0);
  sample.cpu.usagePercent = 82;
  sample.cpu.status = "warning";
  sample.disk = { status: "unknown" };
  sample.socket.connections = 43;
  sample.recovery = { status: "stale", backupCount: 7, lastBackupAt: at(-60), drillFresh: false };
  sample.urlBlocklist = { status: "up" };
  sample.labDr = { status: "unchecked", enabled: false, reason: "ldr_observer_disabled" };
  const warning = { level: "warn", message: "Đường truyền chậm", requestId: "req-81", time: at(0), code: "SLOW" };
  sample.errors = {
    source: "memory",
    items: [warning, { ...snapshot.errors.items[0], requestId: "invalid&status=4xx" }]
  };
  socket.emit("system:health", sample);
  await page.waitForFunction(() =>
    document.querySelector('[data-health-component="socket"] small').textContent.includes("43")
  );
  assert.equal(await page.$eval('[data-health-component="disk"] strong', el => el.textContent), "—");
  await page.waitForFunction(() => document.querySelector(".health-peaks").textContent.includes("82%"));
  await page.click("[data-health-attention]");
  const visible = () =>
    page.$$eval(".health-services details:not([hidden])", rows => rows.map(row => row.dataset.healthComponent));
  assert.deepEqual(await visible(), ["smtp", "recovery"]);
  await page.click('[data-health-component="recovery"] summary');
  assert.ok(
    await page.$eval(
      '[data-health-component="recovery"]',
      (el, date) => el.innerText.includes(App.formatDateTime(date)),
      at(-60)
    )
  );
  await page.click('[data-health-component="smtp"] summary');
  await page.click("[data-health-history]");
  await page.waitForFunction(() =>
    document.querySelector("[data-smtp-history]")?.innerText.includes(App.t("nc.history_empty"))
  );
  await page.click('[data-health-level="warn"]');
  await page.type("[data-health-search]", "duong truyen");
  assert.equal(await page.$$eval("[data-health-error]", rows => rows.length), 1);
  assert.ok(
    await page.$eval("[data-health-count]", el =>
      el.textContent.includes(App.t("frontend.system_health.memory_source"))
    )
  );

  sample.checkedAt = at(5);
  sample.cpu.usagePercent = 20;
  sample.recovery.status = "up";
  socket.emit("system:health", sample);
  socket.emit("system:health", sample);
  socket.emit("system:log", { ...warning, time: at(6), requestId: "req-82" });
  await page.waitForFunction(() => document.querySelector("[data-health-errors]").textContent.includes("req-82"));
  assert.equal(await page.$eval("[data-health-trend]", el => el.dataset.healthTrend), "2");
  assert.deepEqual(await visible(), ["smtp"]);
  assert.ok(await page.$('[data-health-component="smtp"][open] [data-smtp-history]'));
  assert.equal(await page.$eval("[data-health-search]", el => el.value), "duong truyen");
  assert.match(await page.$eval("[data-health-errors]", el => el.textContent), /×2/);
  await page.$eval("[data-health-search]", el => {
    el.value = "req-82";
    el.dispatchEvent(new Event("input"));
  });
  assert.equal(await page.$$eval("[data-health-error]", rows => rows.length), 1);
  await page.click('[data-health-level="error"]');
  await page.click("[data-health-errors] button");
  assert.equal(await page.$$eval("[data-health-error]", rows => rows.length), 2);
  assert.equal(await page.$$eval("[data-health-errors] img", rows => rows.length), 0);
  sample.checkedAt = at(30);
  sample.smtp.status = "up";
  socket.emit("system:health", sample);
  await page.waitForFunction(
    () =>
      document.querySelector("[data-health-trend]").dataset.healthTrend === "1" &&
      document.querySelector(".health-peaks").textContent.includes("20%")
  );
  assert.deepEqual(await visible(), []);
  assert.ok(
    await page.$eval(".health-services", el => el.innerText.includes(App.t("frontend.system_health.all_clear")))
  );
  // The fixed site header can cover the switch after the filtered rows collapse.
  await page.$eval("[data-health-attention]", el => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.click("[data-health-attention]");
  assert.equal((await visible()).length, 6);
  await page.click("[data-health-history]");
  assert.equal(await page.$("[data-smtp-history]"), null);
  const links = await page.$$eval("[data-health-errors] a", els => els.map(el => el.getAttribute("href")));
  assert.deepEqual(links, ["/admin?tab=logs&requestId=req-81"]);
  await page.click("[data-health-errors] a");
  await page.waitForFunction(() => document.querySelector('input[name="requestId"]')?.value === "req-81");
  assert.equal(await page.$("[data-health-trend]"), null);
  assert.equal(await page.evaluate(() => App.socket.listeners("system:health").length), 0);
}

test(
  "UI3 Health bounded snapshots, scoped sockets, SMTP grants and read lifecycle matrix",
  { skip: !process.env.UI3_HEALTH_MONGO_URI && "requires disposable UI3_HEALTH_MONGO_URI", timeout: 240000 },
  async t => {
    assert.equal(process.env.UI3_HEALTH_MONGO_URI, "mongodb://127.0.0.1:37169/app_ci");
    await mongoose.connect(process.env.UI3_HEALTH_MONGO_URI, { dbName: "app_ci_ui3_health39" });
    let server,
      browser,
      resolveSmtp,
      verifyCalls = 0;
    const errors = [],
      sockets = [];
    t.mock.method(email, "smtpSettings", () => ({
      host: "smtp.fixture.invalid",
      port: 587,
      from: "health@example.invalid",
      username: "private-fixture-user",
      password: "private-fixture-password"
    }));
    t.mock.method(email, "verify", () => {
      verifyCalls++;
      return new Promise(resolve => (resolveSmtp = resolve));
    });
    try {
      await mongoose.connection.dropDatabase();
      await Config.create(
        Object.entries({ setup_completed: true, analytics_enabled: false, single_login_session: false }).map(
          ([key, value]) => ({ key, value, type: "boolean" })
        )
      );
      await services.config.load();
      const make = (name, role, grants = []) =>
        User.create({
          name,
          username: name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role,
          permissions: { admin: grants },
          settings: { loginAlerts: false }
        });
      const admin = await make("ui3_health_admin", "admin"),
        reader = await make("ui3_health_reader", "user", ["system.read"]),
        outsider = await make("ui3_health_none", "user");
      await Log.create(
        Array.from({ length: 11 }, (_, i) => ({
          level: "error",
          time: new Date(),
          message: "<img src=x onerror=alert(" + i + ")>",
          details: { error: { message: "X".repeat(170) } }
        }))
      );
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(r => server.once("listening", r));
      const base = "http://127.0.0.1:" + server.address().port;
      services.realtime.init(server);
      const auth = await services.auth.createSession(admin, { get: () => "UI3 Health", ip: "127.0.0.1" });
      const snapshot = await health.snapshot({ force: true });
      assert.equal(snapshot.errors.items.length, 8);
      assert.doesNotMatch(JSON.stringify(snapshot), /private-fixture|smtp.fixture.invalid/);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const press = (page, key) =>
        page.evaluate(key => {
          const el = [...document.querySelectorAll("[data-health-actions] button,[data-health-actions] a")].find(
            e => e.textContent.trim() === App.t(key)
          );
          if (!el) throw Error("Missing action " + key);
          el.click();
        }, key);
      const leave = async page => {
        await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
        await page.waitForSelector("[data-admin-users-body]");
      };
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext(),
              page = await context.newPage();
            page.on("pageerror", e => errors.push(e.message));
            await page.setViewport({ width, height: 844 });
            await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), theme);
            await page.setCookie(...(await sessionCookies(base, auth.token)), { name: "lang", value: lang, url: base });
            const reads = [];
            page.on("request", r => {
              if (r.url().includes("/system/health")) reads.push(r.url());
            });
            await page.goto(base + "/admin?tab=health", { waitUntil: "networkidle0" });
            await page.waitForSelector("[data-health-error]");
            await page.waitForFunction(() => App.socket?.connected);
            await page.evaluate(() => document.fonts.ready);
            await page.waitForFunction(() => {
              const chart = document.querySelector("[data-health-trend]");
              return (
                chart?.clientWidth > 0 && Math.abs(chart.clientWidth - chart.querySelector("svg")?.clientWidth) < 2
              );
            });
            assert.ok(
              await page.$eval(".health-center", el => !/frontend\.system_health\.|undefined|NaN/.test(el.innerText))
            );
            assert.equal(await page.$$eval("[data-health-error]", els => els.length), 8);
            assert.equal(await page.$$eval("[data-health-errors] img", els => els.length), 0);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
            await page.$eval("[data-health-errors]", el => el.scrollIntoView({ block: "start" }));
            await page.screenshot({ path: "/tmp/ui3-health39-" + lang + "-" + theme + "-" + width + ".png" });
            if (
              (lang === "vi" && theme === "dark" && width === 390) ||
              (lang === "en" && theme === "light" && width === 1280)
            ) {
              await checkHealthControls(page, snapshot);
            }
            if (lang === "vi" && theme === "light" && width === 1280) {
              await page.waitForNetworkIdle({ idleTime: 300 });
              const before = reads.length;
              await page.evaluate(() => {
                window.healthTicks = 0;
                App.socket.on("system:health", () => healthTicks++);
              });
              await page.waitForFunction(() => healthTicks > 0, { timeout: 8000 });
              assert.equal(reads.length, before, "server snapshots must not poll HTTP");
            }
            if (lang === "en" && theme === "dark" && width === 320) {
              await page.evaluate(() => {
                App.socket.disconnect();
                window.healthOriginal = App.request;
                App.request = (url, options) =>
                  url.includes("/system/health")
                    ? Promise.reject(new Error("Fixture Retry"))
                    : healthOriginal(url, options);
              });
              assert.ok(
                await page.$eval(
                  "[data-health-delayed]",
                  el => el.textContent === App.t("frontend.system_health.offline")
                )
              );
              await press(page, "login_security.refresh");
              await page.waitForSelector("[data-health-retry]");
              await page.evaluate(() => {
                App.request = healthOriginal;
                document.querySelector("[data-health-retry]").click();
              });
              await page.waitForFunction(() => !document.querySelector("[data-health-retry]"));
              await page.evaluate(() => App.socket.connect());
              await page.waitForFunction(() => App.socket.connected);
              await page.waitForNetworkIdle({ idleTime: 300 });
              await page.evaluate(() => {
                window.healthPending = [];
                App.request = (url, options = {}) =>
                  url.includes("/system/health")
                    ? new Promise(resolve => healthPending.push({ resolve, signal: options.signal }))
                    : healthOriginal(url, options);
              });
              await press(page, "login_security.refresh");
              await page.waitForFunction(() => healthPending.length === 1);
              const id = await page.evaluate(() => App.socket.id),
                socket = services.realtime.io.sockets.sockets.get(id),
                live = structuredClone(snapshot);
              live.runtime.version = "NEWER-LIVE";
              socket.emit("system:health", live);
              await page.waitForFunction(() =>
                document.querySelector("[data-health-runtime]").textContent.includes("NEWER-LIVE")
              );
              socket.emit("system:log", {
                time: new Date().toISOString(),
                level: "error",
                message: "LIVE-LOG-SAFE",
                details: { message: "<img src=x onerror=alert(9)>" }
              });
              await page.waitForFunction(() =>
                document.querySelector("[data-health-errors]").textContent.includes("LIVE-LOG-SAFE")
              );
              await page.evaluate(old => healthPending[0].resolve({ data: old }), snapshot);
              assert.equal(
                await page.$eval("[data-health-runtime]", el => el.textContent.includes("NEWER-LIVE")),
                true
              );
              assert.equal(
                await page.$eval("[data-health-errors]", el => el.textContent.includes("LIVE-LOG-SAFE")),
                true
              );
              await page.evaluate(() => {
                window.healthEmit = App.socket.emit;
                App.socket.emit = function (name, enabled, ack) {
                  if (name === "system:health-watch" && enabled === true) {
                    window.healthAck = ack;
                    return this;
                  }
                  return healthEmit.apply(this, arguments);
                };
                document.dispatchEvent(new Event("visibilitychange"));
              });
              await page.waitForFunction(() => typeof healthAck === "function");
              live.runtime.version = "NEWEST-LIVE";
              socket.emit("system:health", live);
              await page.waitForFunction(() =>
                document.querySelector("[data-health-runtime]").textContent.includes("NEWEST-LIVE")
              );
              await page.evaluate(old => healthAck(old), snapshot);
              assert.equal(
                await page.$eval("[data-health-runtime]", el => el.textContent.includes("NEWEST-LIVE")),
                true
              );
              await press(page, "login_security.refresh");
              await page.waitForFunction(() => healthPending.length === 2);
              await leave(page);
              assert.equal(await page.evaluate(() => healthPending[1].signal.aborted), true);
              await page.evaluate(old => {
                healthPending[1].resolve({ data: old });
                healthAck(old);
                App.request = healthOriginal;
                App.socket.emit = healthEmit;
              }, snapshot);
              assert.equal(await page.evaluate(() => App.socket.listeners("system:health").length), 0);
              assert.equal(await page.$$eval("[data-health-runtime]", els => els.length), 0);
            }
            await context.close();
            t.diagnostic(lang + "/" + theme + "/" + width + " PASS");
          }
      for (const user of [reader, outsider]) {
        const session = await services.auth.createSession(user, { get: () => "Health ACL", ip: "127.0.0.1" }),
          client = await httpClient(base, session.token);
        assert.equal((await client.request("/api/admin/system/health")).status, user === reader ? 200 : 403);
        assert.equal((await client.request("/api/admin/system/health/smtp", "POST", {})).status, 403);
        const socket = await socketClient(base, session.token, services.realtime);
        sockets.push(socket);
        const ack = await socket.request("system:health-watch", true);
        if (user === reader) {
          assert.ok(ack.runtime);
          await health.refresh();
          await until(() => socket.events.some(([name]) => name === "system:health"));
          const page = await browser.newPage();
          await page.setCookie(...(await sessionCookies(base, session.token)));
          await page.goto(base + "/admin?tab=health", { waitUntil: "networkidle0" });
          await page.waitForSelector("[data-health-runtime]");
          assert.equal(
            await page.$$eval("[data-health-actions] button,[data-health-actions] a", els =>
              els.some(el => el.textContent.trim() === App.t("frontend.system_health.check_smtp"))
            ),
            false
          );
          await page.close();
        } else {
          assert.equal(ack.error, "forbidden");
          await health.refresh();
          await new Promise(r => setTimeout(r, 100));
          assert.equal(
            socket.events.some(([name]) => name === "system:health"),
            false
          );
        }
      }
      // Real backend SMTP verify/audit uses controlled transport; departing the UI does not cancel its submitted action.
      const page = await browser.newPage();
      await page.setCookie(...(await sessionCookies(base, auth.token)));
      await page.goto(base + "/admin?tab=health", { waitUntil: "networkidle0" });
      await page.waitForSelector("[data-health-runtime]");
      const empty = structuredClone(snapshot);
      empty.errors.items = [];
      services.realtime.io.sockets.sockets.get(await page.evaluate(() => App.socket.id)).emit("system:health", empty);
      await page.waitForFunction(() =>
        document
          .querySelector("[data-health-errors]")
          .textContent.includes(App.t("frontend.system_health.no_recent_errors_or_warnings"))
      );
      await page.evaluate(() => {
        window.healthToasts = 0;
        App.toast = () => healthToasts++;
      });
      await press(page, "frontend.system_health.check_smtp");
      await until(() => verifyCalls === 1);
      await leave(page);
      const before = await page.evaluate(() => healthToasts);
      resolveSmtp(true);
      await until(
        async () => !!(await require("../../models/AuditLog").exists({ action: "system.health.smtp_check" }))
      );
      await page.waitForNetworkIdle({ idleTime: 300 });
      assert.equal(await page.evaluate(() => healthToasts), before);
      assert.equal(await page.$$eval("[data-health-runtime]", els => els.length), 0);
      const checked = await health.snapshot();
      assert.equal(checked.smtp.status, "up");
      assert.doesNotMatch(JSON.stringify(checked), /private-fixture|smtp.fixture.invalid/);
      await page.close();
      assert.deepEqual(errors, []);
    } finally {
      resolveSmtp?.(true);
      for (const s of sockets) s.ws.close();
      await browser?.close();
      health.stop();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server?.listening) await new Promise(r => server.close(r));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
