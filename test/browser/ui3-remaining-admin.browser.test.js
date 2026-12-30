"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  services = require("../../services"),
  User = require("../../models/User"),
  Config = require("../../models/Config"),
  Audit = require("../../models/AuditLog");
const { httpClient, until } = require("../helpers/core-client");
test(
  "UI3 remaining Admin: Updates/Smoke/Audit/Configs matrix and lifecycle",
  { timeout: 300000, skip: !process.env.UI3_COMPLETION_MONGO_URI && "dedicated UI3 replica required" },
  async t => {
    const uri = process.env.UI3_COMPLETION_MONGO_URI;
    assert.equal(uri, "mongodb://127.0.0.1:37179/app_ci?directConnection=true");
    await mongoose.connect(uri, { dbName: "app_ci_ui3_completion_admin" });
    let browser, server;
    const sha = "a".repeat(40),
      newer = "b".repeat(40);
    const snapshot = {
      available: true,
      current: { sha, version: "1.63.2" },
      latest: { sha: newer, version: "1.63.2" },
      updateAvailable: true,
      ci: { verified: true },
      checkedAt: new Date().toISOString(),
      behind: 1,
      state: null,
      versions: [
        { sha, version: "1.63.2", subject: "Current" },
        { sha: newer, version: "1.63.2", subject: "<img src=x> " + "LONG".repeat(60) }
      ],
      changes: [{ sha: newer, subject: "<img src=x> safe", date: new Date().toISOString() }],
      history: Array.from({ length: 30 }, (_, i) => ({
        id: "h" + i,
        action: "deploy",
        fromCommit: sha,
        toCommit: newer,
        status: "success",
        finishedAt: new Date().toISOString()
      })),
      fullCi: { available: true, sha, status: "not_run", jobs: [] }
    };
    const smoke = {
      release: { releaseSha: sha, coreVersion: "1.63.2" },
      state: "awaiting_evidence",
      ready: false,
      freshnessHours: 24,
      providers: [
        {
          id: "smtp",
          label: "SMTP",
          group: "provider",
          status: "stale",
          configured: true,
          enabled: true,
          external: false
        },
        {
          id: "browser_matrix",
          label: "Browser",
          group: "gate",
          status: "stale",
          configured: true,
          enabled: true,
          external: true
        }
      ]
    };
    let holdSnapshots = false,
      heldStatus,
      heldSubscribe;
    t.mock.method(services.systemUpdates, "status", async () =>
      holdSnapshots
        ? new Promise(resolve => {
            heldStatus = resolve;
          })
        : structuredClone(snapshot)
    );
    t.mock.method(services.systemUpdates, "subscribe", async () =>
      holdSnapshots
        ? new Promise(resolve => {
            heldSubscribe = resolve;
          })
        : structuredClone(snapshot)
    );
    t.mock.method(services.systemUpdates, "ciStatus", async () => ({ fullCi: snapshot.fullCi }));
    t.mock.method(services.releaseSmoke, "snapshot", async () => structuredClone(smoke));
    try {
      await mongoose.connection.dropDatabase();
      await Config.create(
        Object.entries({ setup_completed: true, analytics_enabled: false, single_login_session: false }).map(
          ([key, value]) => ({ key, value, type: "boolean" })
        )
      );
      await Config.create(
        Array.from({ length: 27 }, (_, i) => ({
          key: "ui3_final_" + String(i).padStart(2, "0"),
          value: "<img src=x> safe " + i,
          type: "string"
        }))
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
      const admin = await make("ui3_final_admin", "admin"),
        reader = await make("ui3_final_reader", "user", [
          "updates.read",
          "system.read",
          "audit.read",
          "settings.read",
          "analytics.read",
          "users.read"
        ]),
        outsider = await make("ui3_final_none", "user");
      await Audit.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          action: "ui3.final." + i,
          resource: "config",
          target: "<img src=x> " + "T".repeat(180),
          actor: admin._id,
          metadata: { safe: "<script>literal</script>" }
        }))
      );
      await User.insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          name: "UI3 final user " + i,
          username: "ui3_list_" + i,
          email: "ui3-list-" + i + "@example.invalid",
          passwordHash: "unused",
          role: "user"
        }))
      );
      await require("../../models/Visitor").create({
        visitorId: "ui3_final_visitor",
        ip: "192.0.2.40",
        lastPath: "/safe",
        lastSeen: new Date(),
        knownUserIds: [admin._id]
      });
      await require("../../models/Visit").insertMany(
        Array.from({ length: 27 }, (_, i) => ({
          visitorId: "ui3_final_visitor",
          ip: "192.0.2.40",
          path: "/safe/" + i,
          userId: admin._id,
          createdAt: new Date("2026-10-25T10:00:00Z"),
          source: { kind: "direct" }
        }))
      );
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(r => server.once("listening", r));
      const base = "http://127.0.0.1:" + server.address().port;
      services.realtime.init(server);
      const auth = await services.auth.createSession(admin, { get: () => "UI3 final", ip: "127.0.0.1" });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      const go = async (page, tab) => {
        require("../../middleware/rateLimit").reset();
        console.log("Admin stage " + tab + " " + page.viewport().width);
        await page.goto(base + "/admin?tab=" + tab, { waitUntil: "domcontentloaded" });
        await page.waitForSelector('[data-admin-view="' + tab + '"]', { timeout: 25000 });
      };
      const leave = async page => {
        await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
        await page.waitForSelector("[data-admin-users-body]");
      };
      const press = (page, key) =>
        page.evaluate(key => {
          const b = [...document.querySelectorAll("[data-admin-panel] button")].find(
            b => b.textContent.trim() === App.t(key)
          );
          if (!b) throw Error("button missing " + key);
          b.click();
        }, key);
      for (const lang of process.env.UI3_ADMIN_PILOT ? ["vi"] : ["vi", "en"])
        for (const theme of process.env.UI3_ADMIN_PILOT ? ["light"] : ["light", "dark"])
          for (const width of process.env.UI3_ADMIN_PILOT
            ? [Number(process.env.UI3_ADMIN_WIDTH) || 320]
            : [320, 390, 1280]) {
            const page = await browser.newPage();
            page.on("pageerror", e => errors.push(e.message));
            const pageSizes = [];
            page.on("response", async response => {
              const url = new URL(response.url());
              if (
                ["/api/admin/audit", "/api/admin/users", "/api/admin/configs"].includes(url.pathname) &&
                url.searchParams.get("limit") === "10"
              ) {
                const data = await response.json().catch(() => null);
                if (data?.data?.items) pageSizes.push({ path: url.pathname, length: data.data.items.length });
              }
            });
            await page.setViewport({ width, height: 850 });
            await page.setCookie(...(await sessionCookies(base, auth.token)), { name: "lang", value: lang, url: base });
            await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), theme);
            await go(page, "updates");
            await page.waitForFunction(() => document.querySelectorAll("[data-update-history-id]").length === 30);
            await page.waitForSelector("[data-rollback]");
            assert.equal(await page.$$(" [data-rollback]").then(x => x.length), 1);
            assert.equal(await page.evaluate(() => document.querySelector("[data-admin-panel] img") !== null), false);
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              "Updates overflow " + lang + theme + width
            );
            await go(page, "release-smoke");
            await page.waitForFunction(() =>
              document.querySelector("[data-admin-panel]")?.textContent.includes("SMTP")
            );
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              "Smoke overflow"
            );
            await go(page, "audit");
            const audit = "[data-ui3-audit] tbody";
            await page.waitForFunction(sel => document.querySelector(sel)?.children.length >= 10, {}, audit);
            await page.$eval(audit, el => el.scrollIntoView({ block: "end" }));
            await page.mouse.wheel({ deltaY: 1600 });
            await page.waitForFunction(sel => document.querySelector(sel)?.children.length > 10, {}, audit);
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              "Audit overflow"
            );
            await go(page, "users");
            await page.waitForFunction(() => document.querySelector("[data-admin-users-body]")?.children.length >= 10);
            await page.$eval("[data-admin-users-body]", el => el.scrollIntoView({ block: "end" }));
            await page.mouse.wheel({ deltaY: 1600 });
            await page.waitForFunction(() => document.querySelector("[data-admin-users-body]")?.children.length > 10);
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              "Users overflow"
            );
            await go(page, "configs");
            const config = "[data-admin-panel] table tbody";
            await page.waitForFunction(sel => document.querySelector(sel)?.children.length >= 10, {}, config);
            await page.$eval(config, el => el.scrollIntoView({ block: "end" }));
            await page.mouse.wheel({ deltaY: 1600 });
            await page.waitForFunction(sel => document.querySelector(sel)?.children.length > 10, {}, config);
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              "Configs overflow"
            );
            await go(page, "analytics");
            await page.waitForSelector("[data-analytics-visitors] tr button");
            await page.$eval("[data-analytics-visitors] tr:first-child button", el =>
              el.scrollIntoView({ block: "center", inline: "center" })
            );
            // Top Pages above can reveal a bounded second batch while the chart settles.
            // Scroll the actual target until its physical hit point is stable and reachable.
            await page.waitForFunction(
              () => {
                const el = document.querySelector("[data-analytics-visitors] tr:first-child button");
                if (!el) return false;
                el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
                const r = el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
              },
              { timeout: 10000, polling: 200 }
            );
            await page.locator("[data-analytics-visitors] tr:first-child button").click();
            const visits = "[data-analytics-visits] tbody";
            await page.waitForFunction(sel => document.querySelector(sel)?.children.length >= 10, {}, visits);
            await page.$eval(visits, el => el.scrollIntoView({ block: "end" }));
            await page.mouse.wheel({ deltaY: 1600 });
            await page.waitForFunction(sel => document.querySelector(sel)?.children.length > 10, {}, visits);
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              "Analytics overflow"
            );
            await leave(page);
            assert.equal(
              await page.$$("[data-app-infinite-sentinel]").then(x => x.length),
              1,
              "only Users pager survives"
            );
            for (const path of ["/api/admin/audit", "/api/admin/users", "/api/admin/configs"])
              assert.ok(
                pageSizes.some(p => p.path === path && p.length === 10),
                "real first response page size " + path
              );
            console.log(lang + "/" + theme + "/" + width + " Admin PASS");
            await page.close();
          }
      const adminClient = await httpClient(base, auth.token);
      const ids = [];
      for (const page of [1, 2, 3]) {
        const response = await adminClient.request(
          "/api/admin/analytics/ips/192.0.2.40/visits?page=" + page + "&limit=10"
        );
        assert.equal(response.status, 200);
        assert.equal(response.payload.data.total, 27);
        ids.push(...response.payload.data.items.map(x => x._id));
      }
      assert.equal(ids.length, 27);
      assert.equal(new Set(ids).size, 27, "stable tie sort across pages");
      assert.equal(
        (await adminClient.request("/api/admin/analytics/ips/192.0.2.40/visits?limit=200")).payload.data.length,
        27,
        "legacy array shape preserved"
      );
      const page = await browser.newPage();
      await page.setCookie(...(await sessionCookies(base, auth.token)));
      // Real Socket.IO events may precede both the HTTP snapshot and watch ACK.
      holdSnapshots = true;
      await go(page, "updates");
      await until(() => heldStatus && heldSubscribe);
      await page.waitForFunction(() => App.socket?.connected);
      const socketId = await page.evaluate(() => App.socket.id);
      const socket = services.realtime.io.sockets.sockets.get(socketId);
      assert.ok(socket);
      socket.emit("system:updates:state", {
        id: "live",
        target: "c".repeat(40),
        status: "running",
        progress: 42,
        message: "NEWER-LIVE"
      });
      socket.emit("system:updates:log", { jobId: "live", mode: "append", text: "NEWER-LOG" });
      await page.waitForFunction(
        () => document.body.textContent.includes("NEWER-LIVE") && document.body.textContent.includes("NEWER-LOG")
      );
      heldStatus(structuredClone(snapshot));
      await page.waitForSelector("[data-update-history-id]");
      heldSubscribe(structuredClone(snapshot));
      await page.waitForFunction(() => document.querySelectorAll("[data-update-history-id]").length === 30);
      assert.ok(
        await page.evaluate(
          () => document.body.textContent.includes("NEWER-LIVE") && document.body.textContent.includes("NEWER-LOG")
        ),
        "late snapshots preserve live job/log while initializing metadata/history"
      );
      holdSnapshots = false;
      await leave(page);
      // Read failures, Retry, abort on departure. No production/provider or Full CI action.
      for (const tab of ["updates", "release-smoke"]) {
        await go(page, tab);
        await page.evaluate(tab => {
          window.finalOriginal = App.request;
          window.finalSignals = [];
          window.finalLate = [];
          App.request = (url, options = {}) => {
            if (tab === "updates" ? url === "/api/admin/system/updates" : url === "/api/admin/system/release-smoke") {
              finalSignals.push(options.signal);
              if (!window.finalRetry) return Promise.reject(Error("UI3 fixture read failure"));
              return new Promise(resolve => finalLate.push(resolve));
            }
            return finalOriginal(url, options);
          };
          window.finalRetry = false;
          if (tab === "updates") {
            window.finalCleanup = renderSystemUpdates(document.querySelector("[data-admin-panel]"), false, {
              canWrite: true
            });
          } else
            window.finalCleanup = renderReleaseSmoke(document.querySelector("[data-admin-panel]"), false, {
              canWrite: true
            });
        }, tab);
        await page.waitForFunction(() =>
          document.querySelector("[data-admin-panel]")?.textContent.includes("UI3 fixture read failure")
        );
        await page.evaluate(() => {
          window.finalRetry = true;
          const b = [...document.querySelectorAll("[data-admin-panel] button")].find(
            x => x.textContent === App.t("login_security.refresh")
          );
          b.click();
        });
        await page.waitForFunction(() => finalLate.length > 0);
        await page.evaluate(() => finalCleanup());
        assert.equal(await page.evaluate(() => finalSignals.at(-1).aborted), true);
        await leave(page);
        await page.evaluate(() => {
          finalLate.forEach(r => r({ data: {} }));
          App.request = finalOriginal;
        });
      }
      await go(page, "updates");
      await page.waitForSelector("[data-rollback]");
      await page.evaluate(() => {
        window.finalPosts = 0;
        window.finalConfirm = null;
        window.originalConfirm = App.confirm;
        App.confirm = () => new Promise(r => (window.finalConfirm = r));
        window.finalRequest = App.request;
        App.request = (url, options) => {
          if (options?.method === "POST") finalPosts++;
          return finalRequest(url, options);
        };
        document.querySelector("[data-rollback]").click();
      });
      await page.waitForFunction(() => typeof finalConfirm === "function");
      await leave(page);
      await page.evaluate(() => {
        finalConfirm(true);
        App.confirm = originalConfirm;
      });
      await page.waitForNetworkIdle({ idleTime: 300 });
      assert.equal(await page.evaluate(() => finalPosts), 0, "departed confirmation cannot rollback");
      for (const [who, allowed] of [
        [reader, true],
        [outsider, false]
      ]) {
        const session = await services.auth.createSession(who, { get: () => "UI3 grants", ip: "127.0.0.1" });
        const c = await httpClient(base, session.token);
        for (const path of [
          "/api/admin/system/updates",
          "/api/admin/system/release-smoke",
          "/api/admin/configs?limit=10",
          "/api/admin/analytics/visitors?limit=10"
        ]) {
          require("../../middleware/rateLimit").reset();
          assert.equal((await c.request(path)).status, allowed ? 200 : 403);
        }
      }
      await page.goto(base + "/profile", { waitUntil: "networkidle0" });
      for (const [file, globalName, method] of [
        ["wallet", "WalletView", "refresh"],
        ["deposits", "DepositView", "init"],
        ["shop", "ShopView", "refresh"],
        ["affiliate", "AffiliateView", "refresh"]
      ]) {
        await page.addScriptTag({ url: base + "/js/" + file + ".js" });
        const signals = await page.evaluate(
          async ({ globalName, method }) => {
            const original = App.request,
              signals = [];
            App.request = (url, options = {}) => {
              if (["/api/wallet", "/api/shop", "/api/affiliate"].some(prefix => url.startsWith(prefix))) {
                signals.push(options.signal);
                return new Promise((resolve, reject) =>
                  options.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
                    once: true
                  })
                );
              }
              return original(url, options);
            };
            const host = document.createElement("div");
            document.body.append(host);
            const view = window[globalName].create(host, { userId: "fixture-owner" });
            const pending = view[method]().catch(() => {});
            view.cleanup();
            const result = signals.map(signal => !!signal?.aborted);
            await pending;
            host.remove();
            App.request = original;
            return result;
          },
          { globalName, method }
        );
        assert.ok(signals.length > 0, file + " read started");
        assert.ok(signals.every(Boolean), file + " cleanup aborts reads");
      }
      await page.close();
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server?.listening) await new Promise(r => server.close(r));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
