"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const SystemTask = require("../../models/SystemTask");
const services = require("../../services");
const cluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");

test(
  "UI3 unified Task Center v2: cursor paging, details, realtime progress and lifecycle cleanup",
  { skip: !process.env.MONGO_URI && "requires disposable MONGO_URI", timeout: 120000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_tasks" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const previous = process.env.APP_URL;
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.init();
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_language", value: "vi", type: "string" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const admin = await User.create({
        name: "UI3 Task Admin",
        username: "ui3_task_admin",
        email: "ui3-tasks-admin@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      await SystemTask.insertMany(
        Array.from({ length: 27 }, (_, index) => ({
          kind: "backup",
          category: "backup",
          title: index === 26 ? "X".repeat(170) : "<img src=x onerror=alert(1)>",
          status: index === 26 ? "running" : "success",
          progress: index === 26 ? 14 : 100,
          progressMode: "determinate",
          message: "<img src=x onerror=alert(2)>",
          actor: admin._id,
          startedAt: new Date(Date.now() - (27 - index) * 60000),
          finishedAt: index === 26 ? null : new Date()
        }))
      );
      const firstTask = await SystemTask.findOne({ title: "X".repeat(170) })
        .sort({ createdAt: -1, _id: -1 })
        .lean();
      await services.tasks.recordEvent(firstTask._id, {
        type: "task.log",
        safeMessage: "<img src=x onerror=alert(3)> fixture event"
      });

      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const urls = [];
      const summaryReads = () => urls.filter(url => new URL(url).pathname === "/api/admin/system/tasks/summary").length;
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("request", request => {
        if (request.url().includes("/api/admin/system/tasks")) urls.push(request.url());
      });
      await page.setViewport({ width: 390, height: 735 });
      const session = await services.auth.createSession(admin, {
        get: () => "UI3 Task Center fixture",
        ip: "127.0.0.1"
      });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=tasks", { waitUntil: "domcontentloaded" });

      const checkFilters = async github => {
        const filters = await page.$eval(".tc-filters", row => ({
          categoryHidden: row.children[2].hidden,
          archiveColumn: getComputedStyle(row.lastElementChild).gridColumn
        }));
        assert.equal(filters.categoryHidden, github);
        assert.equal(filters.archiveColumn, github ? "auto" : "1 / -1");
      };
      const badge = "[data-task-center-header-toggle] .badge";
      const waitForRunning = count =>
        page.waitForFunction(
          (selector, value) =>
            document.querySelector(selector)?.textContent === value &&
            document.querySelector('[data-task-center-metric="running"]')?.textContent === value,
          { timeout: 15000 },
          badge,
          String(count)
        );
      await waitForRunning(1);
      assert.equal(
        await page.$eval("[data-task-center-header-toggle]", button => button.getAttribute("aria-expanded")),
        "false"
      );
      const rows = "[data-task-center-row]";
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 20, { timeout: 24000 }, rows);
      await checkFilters(false);
      assert.equal(await page.$eval("[data-task-center-rows]", el => el.dataset.taskCenterRows), "1");
      assert.ok(urls.some(url => url.includes("/system/tasks/list?") && url.includes("limit=20")));
      assert.equal(summaryReads(), 0, "the initial header and page use the socket");
      assert.equal(await page.$eval(rows, el => el.dataset.taskCenterRow), String(firstTask._id));
      assert.equal(await page.$$eval("[data-task-center-row] img", elements => elements.length), 0);
      await page.$$eval(rows, elements => elements.at(-1)?.scrollIntoView({ block: "end" }));
      for (let index = 0; index < 3; index++) await page.mouse.wheel({ deltaY: 1100 });
      await page.waitForFunction(sel => document.querySelectorAll(sel).length === 27, { timeout: 16000 }, rows);
      await page.$$eval(rows, elements => (window.retainedTaskRow = elements[1]));
      assert.ok(urls.some(url => /system\/tasks\/list\?.*cursor=/.test(url)));
      assert.ok(
        urls.some(url => {
          const { pathname, searchParams } = new URL(url);
          return (
            pathname.endsWith("/system/tasks/list") &&
            searchParams.get("status") === "running" &&
            searchParams.get("limit") === "10"
          );
        })
      );
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 2);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);

      await page.click(rows + " [data-task-center-actions]");
      await page.click(rows + " [data-task-center-view]");
      await services.tasks.recordEvent(firstTask._id, { type: "task.started" });
      const eventsTab = await page.waitForSelector("dialog[open] .task-center-v2-tab:nth-child(2):not(:disabled)", {
        timeout: 12000
      });
      await eventsTab.click();
      await page.waitForFunction(
        () => {
          const dialog = document.querySelector("dialog[open]");
          return (
            dialog?.textContent.includes(App.t("frontend.task_center_v2.event_task_started")) &&
            dialog.textContent.includes(App.t("frontend.task_center_v2.event_task_log")) &&
            dialog.textContent.includes("fixture event")
          );
        },
        { timeout: 12000 }
      );
      assert.ok(urls.some(url => /system\/tasks\/.+\/events\?/.test(url)));
      assert.equal(await page.$$eval("dialog[open] img", elements => elements.length), 0);

      await page.evaluate(() => document.querySelector("dialog[open] .task-center-v2-tab")?.click());
      await SystemTask.updateOne(
        { _id: firstTask._id },
        {
          $set: {
            status: "running",
            isTerminal: false,
            progressMode: "determinate",
            progress: 57,
            message: "UI3 progress",
            stage: "UI3 progress",
            lastSeenAt: new Date()
          }
        }
      );
      await services.tasks.notify(firstTask._id, "updated");
      await page.waitForFunction(
        id =>
          document.querySelector('[data-task-center-row="' + id + '"] [aria-valuenow="57"]') &&
          document.querySelector("dialog[open]")?.textContent.includes("57%"),
        { timeout: 12000 },
        String(firstTask._id)
      );

      const next = await SystemTask.create({
        kind: "backup",
        category: "backup",
        title: "UI3 NEW TASK LIVE",
        status: "running",
        progress: 5,
        progressMode: "determinate",
        actor: admin._id
      });
      await services.tasks.notify(next._id, "created");
      await page.waitForFunction(
        id => document.querySelector("[data-task-center-row]")?.dataset.taskCenterRow === id,
        { timeout: 14000 },
        String(next._id)
      );
      assert.equal(await page.evaluate(() => window.retainedTaskRow.isConnected), true);
      assert.equal(await page.$$eval(rows, elements => elements.length), 28);

      await waitForRunning(2);
      assert.equal(summaryReads(), 0, "task changes update both counters without HTTP");
      await page.evaluate(() => {
        document.querySelector("dialog[open]")?.close();
        const insights = document.querySelector("details.card.mt-5");
        if (insights) insights.open = true;
      });
      await page.click('[data-task-center-insight="settings"]');
      await page.waitForSelector('[data-task-center-settings] select[name="successRetentionDays"]', {
        timeout: 12000
      });
      assert.match(
        await page.$eval("[data-task-center-settings]", element => element.textContent),
        /Task Center|thông báo|tác vụ/i
      );
      const pressButton = async selector => {
        await page.$eval(selector, button => button.focus());
        assert.equal(await page.evaluate(sel => document.activeElement.matches(sel), selector), true);
        await page.keyboard.press("Enter");
      };
      const [preview] = await Promise.all([
        page.waitForResponse(reply => reply.url().endsWith("/system/tasks/notifications/preview")),
        pressButton("[data-task-center-notification-preview]")
      ]);
      assert.equal(preview.status(), 200);
      await page.waitForFunction(
        () =>
          !document.querySelector("[data-task-center-notification-preview-result]")?.hidden &&
          document
            .querySelector("[data-task-center-notification-preview-result]")
            ?.textContent.includes(App.t("frontend.task_center_v2.notification_preview_only")),
        { timeout: 12000 }
      );
      assert.ok(urls.some(url => url.endsWith("/system/tasks/notifications/preview")));
      await page.select('[data-task-center-settings] select[name="successRetentionDays"]', "60");
      await page.select('[data-task-center-settings] select[name="notificationCooldownSeconds"]', "1800");
      await pressButton('[data-task-center-settings] button[type="submit"]');
      await page.waitForFunction(
        () =>
          document.querySelector('[data-task-center-settings] [role="status"]')?.textContent ===
          App.t("frontend.task_center_v2.settings_saved"),
        { timeout: 12000 }
      );
      const savedSettings = await services.tasks.settings.get();
      assert.equal(savedSettings.successRetentionDays, 60);
      assert.equal(savedSettings.notificationCooldownSeconds, 1800);
      assert.equal(savedSettings.notificationsEnabled, false);
      assert.equal(savedSettings.autoPurgeEnabled, false);
      assert.equal(savedSettings.protectActiveTasks, true);
      assert.deepEqual(errors, []);

      // Change the fixture silently so only the disconnected read, then the
      // reconnect snapshot, can bring both views up to date.
      await SystemTask.updateOne({ _id: next._id }, { $set: { status: "queued" } });
      await page.evaluate(() => {
        App.socket.disconnect();
        document.querySelector(".tc-refresh:not([data-task-center-header-refresh])").click();
      });
      await waitForRunning(1);
      assert.equal(summaryReads(), 1);
      await SystemTask.updateOne({ _id: next._id }, { $set: { status: "running" } });
      await page.evaluate(() => {
        App.socket.connect();
      });
      await waitForRunning(2);
      assert.equal(summaryReads(), 1, "reconnecting restores both counters through the socket");

      await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
      await page.waitForSelector("[data-admin-users-body]", { timeout: 14000 });
      await page.waitForSelector("[data-task-center-header]", { timeout: 14000 });
      assert.equal(await page.evaluate(() => App.socket.listeners("task-center:changed").length), 1);
      assert.deepEqual(errors, []);
      await SystemTask.updateMany(
        { _id: { $in: [firstTask._id, next._id] } },
        { $set: { status: "success", isTerminal: true } }
      );
      await services.tasks.notify(next._id, "updated");
      await page.waitForFunction(sel => document.querySelector(sel)?.textContent === "0", { timeout: 15000 }, badge);
      assert.equal(summaryReads(), 1, "the header keeps using the socket after leaving Task Center");
      const [original, retry, differentRepo] = await SystemTask.create([
        {
          kind: "github.workflow.run",
          category: "update",
          title: "CI attempt 1",
          sourceNamespace: "github-actions",
          sourceId: "542:69:1",
          status: "failed",
          isTerminal: true
        },
        {
          kind: "github.workflow.run",
          category: "update",
          title: "CI attempt 2",
          sourceNamespace: "github-actions",
          sourceId: "542:69:2",
          status: "success",
          isTerminal: true
        },
        {
          kind: "github.workflow.run",
          category: "update",
          title: "Other repository",
          sourceNamespace: "github-actions",
          sourceId: "541:69:3",
          status: "success",
          isTerminal: true
        }
      ]);
      const requestStart = urls.length;
      await page.goto(base + "/admin?tab=tasks&task=" + retry.id, { waitUntil: "domcontentloaded" });
      const view = '[data-task-center-view="' + retry.id + '"]';
      await page.waitForSelector(view);
      assert.equal(new URL(page.url()).searchParams.get("taskTab"), "github");
      await checkFilters(true);
      assert.equal(await page.$("dialog[open]"), null);
      assert.ok(urls.slice(requestStart).every(url => !url.includes("nativeProgress=true")));
      const toggle = '[data-task-center-actions="' + retry.id + '"]';
      await page.click(toggle);
      await page.click(view);
      await page.waitForSelector("dialog[data-task-center-fullscreen][open] .task-center-v2-tab:nth-child(4)");
      for (const width of [320, 1280, 390]) {
        await page.setViewport({ width, height: 735 });
        await page.waitForFunction(() => {
          const frame = document.querySelector("dialog[data-task-center-fullscreen][open]").getBoundingClientRect();
          return frame.width === innerWidth && frame.height === innerHeight;
        });
      }
      await page.click("dialog[open] .task-center-v2-tab:nth-child(4)");
      await page.waitForSelector('dialog[open] a[href$="task=' + original.id + '"]');
      assert.equal(await page.$('dialog[open] a[href$="task=' + differentRepo.id + '"]'), null);
      await page.keyboard.press("Escape");
      await page.waitForSelector("dialog[open]", { hidden: true });
      await page.waitForFunction(sel => document.activeElement.matches(sel), {}, toggle);
      await page.close();
    } finally {
      await browser?.close();
      await services.tasks.stop().catch(() => {});
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      if (previous === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previous;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
