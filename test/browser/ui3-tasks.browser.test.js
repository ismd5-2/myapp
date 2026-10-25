"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  User = require("../../models/User"),
  Config = require("../../models/Config"),
  Task = require("../../models/SystemTask"),
  services = require("../../services"),
  tasks = services.systemTasks;
const { httpClient, socketClient, until } = require("../helpers/core-client");
test(
  "UI3 System Tasks cursor/realtime/lifecycle and grants matrix",
  { skip: !process.env.UI3_TASKS_MONGO_URI && "requires disposable UI3_TASKS_MONGO_URI", timeout: 240000 },
  async t => {
    assert.equal(process.env.UI3_TASKS_MONGO_URI, "mongodb://127.0.0.1:37159/app_ci");
    await mongoose.connect(process.env.UI3_TASKS_MONGO_URI, { dbName: "app_ci_ui3_tasks38" });
    let server, browser, handle;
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
      const admin = await make("ui3_tasks_admin", "admin"),
        reader = await make("ui3_tasks_reader", "user", ["system.read"]),
        outsider = await make("ui3_tasks_none", "user");
      await Task.create(
        Array.from({ length: 27 }, (_, i) => ({
          kind: "backup",
          title: i === 26 ? "X".repeat(170) : "<img src=x onerror=alert(1)>",
          status: "success",
          progress: 100,
          message: "<img src=x onerror=alert(2)>",
          actor: admin._id,
          finishedAt: new Date()
        }))
      );
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(r => server.once("listening", r));
      const base = "http://127.0.0.1:" + server.address().port;
      services.realtime.init(server);
      const auth = await services.auth.createSession(admin, { get: () => "UI3 Tasks", ip: "127.0.0.1" }),
        api = await httpClient(base, auth.token);
      const ids = [];
      let cursor;
      do {
        const r = await api.request("/api/admin/system/tasks/history?limit=10" + (cursor ? "&cursor=" + cursor : ""));
        assert.equal(r.status, 200);
        ids.push(...r.payload.data.items.map(x => x.id));
        cursor = r.payload.data.nextCursor;
      } while (cursor);
      assert.equal(new Set(ids).size, 27);
      assert.equal((await api.request("/api/admin/system/tasks/history?cursor=!!")).status, 400);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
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
            await page.setCookie(
              { name: "auth_token", value: auth.token, url: base, httpOnly: true },
              { name: "lang", value: lang, url: base }
            );
            const urls = [];
            page.on("request", r => {
              if (r.url().includes("/system/tasks")) urls.push(r.url());
            });
            const retry = lang === "en" && theme === "dark" && width === 320;
            let failed = false;
            if (retry) {
              await page.setRequestInterception(true);
              page.on("request", r => {
                if (!failed && r.url().includes("/tasks/history?")) {
                  failed = true;
                  void r.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ success: false, message: "Fixture retry" })
                  });
                } else void r.continue();
              });
            }
            await page.goto(base + "/admin?tab=tasks", { waitUntil: "networkidle0" });
            if (retry)
              await page.$eval("[data-ui3-system-tasks]", el =>
                el.parentElement.querySelector("[data-app-infinite-status] button").click()
              );
            await page.waitForSelector("[data-system-task-id]");
            await page.waitForFunction(() => App.socket?.connected);
            await page.$eval("[data-system-task-id]:last-child", el => el.scrollIntoView({ block: "end" }));
            for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1400 });
            await page.waitForFunction(() => document.querySelectorAll("[data-system-task-id]").length > 10);
            assert.ok(urls.some(x => x.includes("cursor=")));
            assert.equal(await page.$$eval("[data-ui3-system-tasks] img", els => els.length), 0);
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
              true,
              lang + theme + width
            );
            await page.$eval("[data-system-task-id]", el => el.scrollIntoView({ block: "start" }));
            await page.screenshot({ path: "/tmp/ui3-tasks38-" + lang + "-" + theme + "-" + width + ".png" });
            if (retry) {
              await page.evaluate(() => {
                App.socket.disconnect();
                window.tasksOriginal = App.request;
                App.request = (url, options) =>
                  url.includes("/tasks?")
                    ? Promise.reject(new Error("Fixture summary retry"))
                    : tasksOriginal(url, options);
                document.querySelector("[data-tasks-refresh]").click();
              });
              await page.waitForSelector("[data-tasks-retry]");
              await page.evaluate(() => {
                App.request = tasksOriginal;
                document.querySelector("[data-tasks-retry]").click();
              });
              await page.waitForFunction(() => !document.querySelector("[data-tasks-retry]"));
              await page.evaluate(() => App.socket.connect());
              await page.waitForFunction(() => App.socket.connected);
              await page.waitForNetworkIdle({ idleTime: 300 });
              const oldSummary = await tasks.snapshot(1),
                oldPage = await tasks.history({ limit: 10 });
              await page.evaluate(() => {
                window.tasksPending = [];
                App.request = (url, options = {}) =>
                  url.includes("/system/tasks")
                    ? new Promise(resolve => tasksPending.push({ url, resolve, signal: options.signal }))
                    : tasksOriginal(url, options);
                document.querySelector("[data-tasks-refresh]").click();
              });
              await page.waitForFunction(() => tasksPending.length === 2);
              handle = await tasks.start({ kind: "admin_export", title: "UI3 real lease worker", actor: admin._id });
              await page.waitForFunction(
                () => document.querySelector('[data-tasks-metric="running"]').textContent === "1"
              );
              await page.evaluate(
                ({ summary, page }) => {
                  tasksPending.find(x => x.url.includes("/tasks?")).resolve({ data: summary });
                  tasksPending.find(x => x.url.includes("/history?")).resolve({ data: page });
                },
                { summary: oldSummary, page: oldPage }
              );
              await page.waitForFunction(() => tasksPending.length === 3);
              await page.evaluate(data => tasksPending[2].resolve({ data }), await tasks.history({ limit: 10 }));
              await page.waitForFunction(
                id => document.querySelector("[data-system-task-id]")?.dataset.systemTaskId === id,
                {},
                handle.id
              );
              assert.equal(await page.$eval('[data-tasks-metric="running"]', el => el.textContent), "1");
              await page.evaluate(() => (App.request = tasksOriginal));
              const before = urls.length;
              await handle.update(33, "real progress");
              await page.waitForFunction(
                id =>
                  document
                    .querySelector('[data-system-task-id="' + id + '"] [role="progressbar"]')
                    ?.getAttribute("aria-valuenow") === "33",
                {},
                handle.id
              );
              assert.equal(urls.length, before, "same-head progress must not reset cursor");
              await handle.success("done");
              handle = null;
              await page.evaluate(() => {
                window.tasksPending = [];
                App.request = (url, options = {}) =>
                  url.includes("/system/tasks")
                    ? new Promise(resolve => tasksPending.push({ url, resolve, signal: options.signal }))
                    : tasksOriginal(url, options);
                document.querySelector("[data-tasks-refresh]").click();
              });
              await page.waitForFunction(() => tasksPending.length === 2);
              await leave(page);
              assert.equal(await page.evaluate(() => tasksPending.every(x => x.signal.aborted)), true);
              await page.evaluate(
                ({ summary, page }) => {
                  for (const p of tasksPending) p.resolve({ data: p.url.includes("/history?") ? page : summary });
                  App.request = tasksOriginal;
                },
                { summary: oldSummary, page: oldPage }
              );
              assert.equal(await page.evaluate(() => App.socket.listeners("system:tasks").length), 0);
              assert.equal(await page.$$eval("[data-system-task-id]", els => els.length), 0);
            }
            await context.close();
            t.diagnostic(lang + "/" + theme + "/" + width + " PASS");
          }
      for (const user of [reader, outsider]) {
        const session = await services.auth.createSession(user, { get: () => "UI3 tasks ACL", ip: "127.0.0.1" }),
          client = await httpClient(base, session.token);
        for (const url of ["/api/admin/system/tasks?limit=1", "/api/admin/system/tasks/history?limit=10"])
          assert.equal((await client.request(url)).status, user === reader ? 200 : 403);
        const socket = await socketClient(base, session.token, services.realtime);
        sockets.push(socket);
        const ack = await socket.request("system:tasks-watch", true);
        if (user === reader) {
          assert.ok(ack.summary);
          await tasks.notifyLocal();
          await until(() => socket.events.some(([name]) => name === "system:tasks"));
        } else {
          assert.equal(ack.error, "forbidden");
          await tasks.notifyLocal();
          await new Promise(r => setTimeout(r, 100));
          assert.equal(
            socket.events.some(([name]) => name === "system:tasks"),
            false
          );
        }
      }
      await Task.deleteMany({});
      const page = await browser.newPage();
      await page.setCookie({ name: "auth_token", value: auth.token, url: base, httpOnly: true });
      await page.goto(base + "/admin?tab=tasks", { waitUntil: "networkidle0" });
      await page.waitForFunction(() =>
        document
          .querySelector("[data-ui3-system-tasks]")
          ?.textContent.includes(App.t("frontend.system_tasks.no_background_tasks_have_been_recorded_yet"))
      );
      handle = await tasks.start({ kind: "admin_export", title: "first task after empty", actor: admin._id });
      await page.waitForSelector('[data-system-task-id="' + handle.id + '"]');
      await handle.success("done");
      handle = null;
      await page.close();
      assert.deepEqual(errors, []);
    } finally {
      await handle?.success("cleanup").catch(() => {});
      for (const s of sockets) s.ws.close();
      await browser?.close();
      await tasks.stop();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server?.listening) await new Promise(r => server.close(r));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
