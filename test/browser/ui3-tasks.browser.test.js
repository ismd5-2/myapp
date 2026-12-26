"use strict";
const { sessionCookies, httpClient, socketClient } = require("../helpers/core-client");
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
  "UI3 Task Center v2 enforces category scopes, log grants and realtime access",
  { skip: !process.env.UI3_TASKS_MONGO_URI && "requires disposable UI3_TASKS_MONGO_URI", timeout: 120000 },
  async t => {
    assert.ok(
      ["mongodb://127.0.0.1:37159/app_ci", "mongodb://127.0.0.1:37109/app_ci"].includes(
        process.env.UI3_TASKS_MONGO_URI
      ),
      "requires a designated disposable MongoDB fixture"
    );
    await mongoose.connect(process.env.UI3_TASKS_MONGO_URI, { dbName: "app_ci_ui3_tasks38" });
    let server;
    let browser;
    let previousConfigs;
    const previousUrl = process.env.APP_URL;
    const sockets = [];
    try {
      await mongoose.connection.dropDatabase();
      await Config.create(
        Object.entries({ setup_completed: true, analytics_enabled: false, single_login_session: false }).map(
          ([key, value]) => ({ key, value, type: "boolean" })
        )
      );
      await services.config.load();
      previousConfigs = globalThis.configs;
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
      const admin = await makeUser("ui3_tasks_admin", "admin");
      const scopedReader = await makeUser("ui3_tasks_reader", "user", ["tasks.read", "jobs.read", "users.read"]);
      const tasksOnly = await makeUser("ui3_tasks_only", "user", ["tasks.read"]);
      const settingsOnly = await makeUser("ui3_tasks_settings", "user", ["tasks.read", "tasks.settings"]);
      const outsider = await makeUser("ui3_tasks_none", "user");
      const coreTasks = await SystemTask.create([
        {
          kind: "core.job",
          category: "application",
          source: "core-job",
          sourceNamespace: "core-job",
          sourceId: "native-job-a",
          sourceVersion: 1,
          title: "<img src=x onerror=alert(1)>",
          status: "running",
          progress: 37,
          progressMode: "determinate",
          actor: admin._id
        },
        {
          kind: "core.job",
          category: "application",
          source: "core-job",
          sourceNamespace: "core-job",
          sourceId: "native-job-b",
          sourceVersion: 1,
          title: "Scoped success job",
          status: "success",
          isTerminal: true,
          progress: 100,
          progressMode: "determinate",
          actor: admin._id,
          finishedAt: new Date()
        }
      ]);
      const backupTasks = await SystemTask.create([
        {
          kind: "backup.restore.full",
          category: "backup",
          source: "system",
          title: "Hidden backup task",
          status: "failed",
          isTerminal: true,
          actor: admin._id,
          finishedAt: new Date()
        },
        {
          kind: "backup.restore.full",
          category: "backup",
          source: "system",
          title: "Hidden active backup task",
          status: "running",
          progress: null,
          progressMode: "indeterminate",
          actor: admin._id
        }
      ]);
      const checkFinishedAt = new Date("2026-12-09T17:23:26Z");
      const [legacyCheck, blockedDeploy] = await SystemTask.create([
        {
          kind: "update.check",
          category: "update",
          source: "host",
          sourceNamespace: "updates",
          sourceId: "analysis:" + "a".repeat(64) + ":4",
          sourceVersion: checkFinishedAt.getTime(),
          title: "Historical release check",
          status: "blocked",
          nativeStatus: "drift",
          blockedReason: "primary_runtime_unhealthy"
        },
        {
          kind: "update.deploy.auto",
          category: "update",
          title: "Blocked deployment",
          status: "blocked",
          isTerminal: false
        }
      ]);
      const migration = require("../../migrations/20261209_001_finish_release_checks");
      await migration.up({ db: mongoose.connection.db });
      await migration.up({ db: mongoose.connection.db });
      const migratedCheck = await SystemTask.findById(legacyCheck.id).lean();
      assert.equal(migratedCheck.isTerminal, true);
      assert.deepEqual(migratedCheck.finishedAt, checkFinishedAt);
      assert.equal(migratedCheck.status, "blocked");
      assert.equal(migratedCheck.blockedReason, legacyCheck.blockedReason);
      assert.equal(migratedCheck.version, legacyCheck.version + 1);
      assert.equal((await SystemTask.findById(blockedDeploy.id).lean()).isTerminal, false);
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      // The admin template renders absolute asset URLs. In CI APP_URL points
      // elsewhere, so align it with this disposable server and its CSP origin.
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({ ...globalThis.configs, site_url: base });
      services.realtime.init(server);

      const scopedSession = await services.auth.createSession(scopedReader, { get: () => "UTC ACL", ip: "127.0.0.1" });
      const scopedApi = await httpClient(base, scopedSession.token);
      const list = await scopedApi.request("/api/admin/system/tasks/list?limit=20");
      assert.equal(list.status, 200);
      assert.deepEqual(
        list.payload.data.items.map(item => item.kind),
        ["core.job", "core.job"]
      );
      const initialSummary = (await scopedApi.request("/api/admin/system/tasks/summary")).payload.data;
      assert.equal(initialSummary.total, 2);
      assert.equal(initialSummary.restoreReviewRequired, false);
      assert.equal((await scopedApi.request("/api/admin/system/tasks/" + backupTasks[0]._id)).status, 404);
      assert.equal((await scopedApi.request("/api/admin/system/tasks/" + coreTasks[0]._id + "/events")).status, 403);
      assert.equal((await scopedApi.request("/api/admin/system/tasks/locks")).status, 403);
      assert.equal((await scopedApi.request("/api/admin/system/tasks/settings")).status, 403);
      assert.equal(
        (await scopedApi.request("/api/admin/system/tasks/settings", "PUT", { successRetentionDays: 60 })).status,
        403
      );
      assert.equal((await scopedApi.request("/api/admin/system/tasks?limit=1")).status, 403);
      assert.equal((await scopedApi.request("/api/admin/system/tasks/history?limit=10")).status, 403);
      assert.equal((await scopedApi.request("/api/admin/system/tasks/" + backupTasks[0]._id, "DELETE")).status, 403);

      const tasksOnlySession = await services.auth.createSession(tasksOnly, {
        get: () => "UTC no-domain",
        ip: "127.0.0.1"
      });
      const tasksOnlyApi = await httpClient(base, tasksOnlySession.token);
      const empty = await tasksOnlyApi.request("/api/admin/system/tasks/list?limit=20");
      assert.equal(empty.status, 200);
      assert.equal(empty.payload.data.items.length, 0);
      assert.equal((await tasksOnlyApi.request("/api/admin/system/tasks/summary")).payload.data.total, 0);
      assert.equal((await tasksOnlyApi.request("/api/admin/system/tasks/notifications/preview")).status, 403);

      // The integration restore lab separately proves this marker and stale
      // flag are written by an actual database restore. Here they travel through
      // the real scoped HTTP summary and the actual Dashboard, not a stub API.
      await mongoose.connection.db.collection("taskcentersettings").insertOne({
        _id: require("../../services/backupFormat").TASK_CENTER_RESTORE_NOTICE_ID,
        policy: require("../../services/backupFormat").DATABASE_RESTORE_POLICY,
        lastAttemptAt: new Date()
      });
      await SystemTask.updateOne({ _id: coreTasks[0]._id }, { $set: { stale: true } });
      const flaggedSummary = (await scopedApi.request("/api/admin/system/tasks/summary")).payload.data;
      assert.equal(flaggedSummary.restoreReviewRequired, true);
      assert.equal(flaggedSummary.stale, 1);
      assert.equal(
        (await tasksOnlyApi.request("/api/admin/system/tasks/summary")).payload.data.restoreReviewRequired,
        true
      );

      const settingsOnlySession = await services.auth.createSession(settingsOnly, {
        get: () => "UTC Task Center settings",
        ip: "127.0.0.1"
      });
      const settingsOnlyApi = await httpClient(base, settingsOnlySession.token);
      const beforeSettings = await settingsOnlyApi.request("/api/admin/system/tasks/settings");
      assert.equal(beforeSettings.status, 200);
      assert.equal(beforeSettings.payload.data.notificationsEnabled, false);
      const notificationPreview = await settingsOnlyApi.request("/api/admin/system/tasks/notifications/preview");
      assert.equal(notificationPreview.status, 200);
      assert.equal(notificationPreview.payload.data.previewOnly, true);
      assert.equal(notificationPreview.payload.data.sent, false);
      assert.equal(notificationPreview.payload.data.deliveryAvailable, false);
      const changedSettings = await settingsOnlyApi.request("/api/admin/system/tasks/settings", "PUT", {
        successRetentionDays: 60
      });
      assert.equal(changedSettings.status, 200);
      assert.equal(changedSettings.payload.data.successRetentionDays, 60);
      assert.equal(changedSettings.payload.data.notificationsEnabled, false);
      assert.equal(changedSettings.payload.data.autoPurgeEnabled, false);
      assert.equal(changedSettings.payload.data.protectActiveTasks, true);
      const enabledSettings = await settingsOnlyApi.request("/api/admin/system/tasks/settings", "PUT", {
        notificationsEnabled: true
      });
      assert.equal(enabledSettings.status, 200);
      assert.equal(enabledSettings.payload.data.notificationsEnabled, true);

      const outsiderSession = await services.auth.createSession(outsider, {
        get: () => "UTC no grants",
        ip: "127.0.0.1"
      });
      const outsiderApi = await httpClient(base, outsiderSession.token);
      assert.equal((await outsiderApi.request("/api/admin/system/tasks/list?limit=20")).status, 403);
      for (const [user, token, expected] of [
        [scopedReader, scopedSession.token, 2],
        [outsider, outsiderSession.token, 0]
      ]) {
        const socket = await socketClient(base, token, services.realtime);
        sockets.push(socket);
        const ack = await socket.request("task-center:watch", true);
        if (expected) {
          assert.equal(ack.items.length, expected);
          assert.ok(ack.items.every(item => item.kind === "core.job"));
        } else assert.equal(ack.error, "forbidden");
      }

      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const errors = [];
      let summaryReads = 0;
      page.on("request", request => {
        if (new URL(request.url()).pathname === "/api/admin/system/tasks/summary") summaryReads++;
      });
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width: 390, height: 735 });
      await page.setCookie(...(await sessionCookies(base, scopedSession.token)));
      await page.goto(base + "/admin?tab=tasks", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("[data-task-center-header-toggle]", { timeout: 20000 });
      await page.click("[data-task-center-header-toggle]");
      await page.waitForFunction(
        () =>
          document.querySelectorAll("[data-task-center-header-row]").length === 1 &&
          document.querySelector("[data-task-center-header-toggle] .badge")?.textContent === "1",
        { timeout: 12000 }
      );
      assert.equal(
        await page.$$eval("[data-task-center-header-row]", elements =>
          elements.some(el => el.textContent.includes("Hidden"))
        ),
        false
      );
      // Close the floating summary before operating the page underneath it on mobile.
      assert.deepEqual(
        await page.$$eval(".task-center-header-panel .tc-metric strong", values => values.map(el => el.textContent)),
        ["1", "0", "0", "1", "0"]
      );
      assert.equal(await page.$eval("[data-task-center-header-row] .tc-amount", el => el.textContent), "37%");
      await page.keyboard.press("Escape");
      assert.equal(
        await page.$eval(
          "[data-task-center-header-toggle]",
          el => document.activeElement === el && el.getAttribute("aria-expanded") === "false"
        ),
        true
      );
      await page.waitForFunction(() => document.querySelectorAll("[data-task-center-row]").length === 2, {
        timeout: 20000
      });
      await page.waitForFunction(() => document.querySelectorAll("[data-task-center-running-row]").length === 1);
      assert.equal(
        await page.$eval(
          "[data-task-center-running-row] .progress-bar",
          bar => bar.classList.contains("bg-primary") && bar.getAttribute("aria-valuenow") === "37"
        ),
        true
      );
      assert.equal(
        await page.$$eval("[data-task-center-row] .progress-bar", bars =>
          bars.some(bar => bar.classList.contains("bg-success") && bar.getAttribute("aria-valuenow") === "100")
        ),
        true
      );
      await page.waitForFunction(() => {
        const warning = document.querySelector("[data-task-center-restore-warning]");
        return warning && !warning.hidden;
      });
      assert.deepEqual(await page.$$eval("[data-task-center-metric]", values => values.map(el => el.textContent)), [
        "1",
        "0",
        "0",
        "1",
        "0"
      ]);
      for (const [metric, expected] of [
        ["blocked", 0],
        ["queued", 0],
        ["failed24h", 0],
        ["stale", 1],
        ["running", 1]
      ]) {
        const selector = '[data-task-center-metric="' + metric + '"]';
        const received = page.waitForResponse(response =>
          response.url().includes("/system/tasks/list?metric=" + metric + "&")
        );
        await page.click(selector);
        // Returning to a previously loaded metric can revalidate its ETag.
        assert.ok([200, 304].includes((await received).status()));
        await page.waitForFunction(
          count =>
            document.querySelectorAll("[data-task-center-running-row]").length === count &&
            (count > 0 || !!document.querySelector("[data-task-center-running] .tc-empty")),
          {},
          expected
        );
        assert.equal(await page.$eval(selector, el => el.closest("button").getAttribute("aria-pressed")), "true");
      }
      assert.equal(await page.$eval("[data-task-center-running-row] .tc-amount", el => el.textContent), "37%");
      const translations = [require("../../locales/en.json"), require("../../locales/vi.json")];
      const warningText = await page.$eval("[data-task-center-restore-warning]", element => element.textContent);
      assert.ok(
        translations.some(dictionary => dictionary.frontend.task_center_v2.restore_boundary_warning === warningText)
      );
      const staleText = await page.$eval(
        '[data-task-center-row="' + String(coreTasks[0]._id) + '"]',
        element => element.textContent
      );
      assert.ok(translations.some(dictionary => staleText.includes(dictionary.frontend.task_center_v2.stale_badge)));
      assert.equal(summaryReads, 0);
      // A manual refresh must fetch a fresh, scoped socket summary even if no change event was sent.
      await SystemTask.updateOne({ _id: coreTasks[0]._id }, { $set: { stale: false } });
      await page.$eval("[data-task-center-restore-warning]", element => {
        element.hidden = true;
        element.previousElementSibling.querySelector("button").click();
      });
      await page.waitForFunction(() => {
        const warning = document.querySelector("[data-task-center-restore-warning]");
        return (
          warning &&
          !warning.hidden &&
          document.querySelector('[data-task-center-metric="stale"]')?.textContent === "0" &&
          document.querySelector('.task-center-header-panel [data-task-filter="stale"] strong')?.textContent === "0"
        );
      });
      assert.equal(summaryReads, 0, "manual refresh must stay on the shared socket");
      await page.$eval("details.card.mt-5", element => (element.open = true));
      assert.equal(await page.$('[data-task-center-insight="settings"]'), null);
      assert.equal(await page.$$eval("[data-task-center-row] img", elements => elements.length), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.click("[data-task-center-row] [data-task-center-actions]");
      await page.click("[data-task-center-row] [data-task-center-view]");
      // The dialog opens with a loading state before its detail request builds
      // the tabs; an open dialog alone is not evidence that the tabs exist.
      await page.waitForFunction(() => document.querySelectorAll("dialog[open] .task-center-v2-tab").length === 4, {
        timeout: 12000
      });
      assert.equal(await page.$$eval(".task-center-v2-tab", buttons => buttons[1]?.disabled), true);
      await page.evaluate(() => document.querySelector('[data-admin-tab="users"]')?.click());
      await page.waitForSelector("[data-admin-users-body]", { timeout: 12000 });
      // Navigation replaces the Admin root. The users body can appear before
      // its renderer finishes and the shared header subscribes again.
      await page.waitForFunction(
        () =>
          document.querySelector("[data-admin-root]")?.dataset.adminView === "users" &&
          document.querySelector("[data-task-center-header-toggle]") &&
          window.App?.socket?.listeners("task-center:changed").length === 1,
        { timeout: 12000 }
      );
      assert.equal(await page.evaluate(() => App.socket.listeners("task-center:changed").length), 1);

      const headerFixtures = await SystemTask.insertMany([
        ...Array.from({ length: 10 }, (_, index) => ({
          kind: "core.job",
          category: "application",
          source: "core-job",
          title: `Running header fixture ${index}`,
          status: "running",
          startedAt: new Date()
        })),
        { kind: "core.job", category: "application", title: "Queued header fixture", status: "queued" },
        { kind: "core.job", category: "application", title: "Blocked header fixture", status: "blocked" }
      ]);
      const usersUrl = page.url();
      const headerRows = "[data-task-center-header-row]";
      const headerDetail = "[data-task-center-header-detail]";
      await page.click("[data-task-center-header-toggle]");
      await page.waitForFunction(
        selector =>
          document.querySelectorAll(selector).length === 10 &&
          document.querySelector("[data-task-center-header-toggle] .badge")?.textContent === "11",
        {},
        headerRows
      );
      assert.ok(
        await page.$$eval(headerRows, rows => rows.every(row => row.textContent.includes("Running header fixture")))
      );
      const openedId = await page.$eval(headerRows, row => row.dataset.taskCenterHeaderRow);
      await page.click(headerRows + " [data-task-center-actions]");
      assert.equal(
        await page.$$eval(headerRows + " .dropdown-menu.show [data-task-action]", items =>
          items.map(item => item.dataset.taskAction).join()
        ),
        "details"
      );
      await services.tasks.update(openedId, { progress: { completed: 3, total: 8 } });
      await page.waitForFunction(
        id => {
          const row = document.querySelector('[data-task-center-header-row="' + id + '"]');
          return (
            row?.textContent.includes("37.5%") &&
            row.querySelector(".dropdown-menu.show") &&
            row.querySelector('[aria-valuenow="37.5"]')
          );
        },
        { timeout: 10000 },
        openedId
      );
      const [detailResponse] = await Promise.all([
        page.waitForResponse(response => response.url().endsWith(`/system/tasks/${openedId}?nativeProgress=true`)),
        page.click(headerRows + " [data-task-center-view]")
      ]);
      assert.equal(detailResponse.status(), 200);
      await page.waitForSelector(headerDetail, { visible: true });
      assert.equal(page.url(), usersUrl);
      assert.ok(await page.$("[data-admin-users-body]"));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await services.tasks.transition(openedId, "success");
      await page.waitForFunction(
        selector =>
          document.querySelector(selector)?.textContent.includes(App.t("frontend.task_center_v2.status_success")),
        { timeout: 12000 },
        headerDetail
      );
      assert.ok(await page.$(headerDetail + ' [aria-pressed="true"]'));
      await page.keyboard.press("Escape");
      await page.waitForSelector(headerDetail + "[open]", { hidden: true });
      await page.waitForFunction(id => !document.querySelector(`[data-task-center-header-row="${id}"]`), {}, openedId);
      assert.equal(page.url(), usersUrl);
      assert.equal(summaryReads, 0, "the scoped header stays on the socket after navigation and progress updates");
      assert.deepEqual(errors, []);
      await page.close();
      await SystemTask.deleteMany({ _id: { $in: headerFixtures.map(task => task._id) } });

      const waiting = await SystemTask.create({
        kind: "core.job",
        category: "application",
        status: "waiting",
        title: "Waiting for fixture",
        progress: 20,
        progressMode: "determinate"
      });
      await SystemTask.updateOne({ _id: backupTasks[0]._id }, { $set: { progress: 41, progressMode: "determinate" } });
      const adminSession = await services.auth.createSession(admin, { get: () => "UTC notice", ip: "127.0.0.1" });
      const oldNotice = await services.notification.create({
        userId: admin.id,
        title: "Earlier result",
        skipEmail: true,
        skipPush: true
      });
      await services.notification.markRead(admin.id, oldNotice.id, admin);
      const notice = await services.notification.create({
        userId: admin.id,
        taskScope: "backup",
        titleKey: "notifications.task_backup_failed",
        messageKey: "notifications.task_result_message",
        data: { url: "/admin?tab=tasks&task=" + backupTasks[0].id },
        skipEmail: true,
        skipPush: true
      });
      const personal = await browser.newPage();
      await personal.setViewport({ width: 1280, height: 820 });
      await personal.setCookie(...(await sessionCookies(base, adminSession.token)));
      await personal.goto(base + "/profile", { waitUntil: "domcontentloaded" });
      await personal.waitForSelector("[data-notification-toggle]", { visible: true });
      await personal.click("[data-notification-toggle]");
      await personal.waitForSelector('[data-notification-id="' + oldNotice.id + '"]', { visible: true });
      await personal.click("[data-notification-unread-only]");
      await personal.waitForSelector('[data-notification-id="' + oldNotice.id + '"]', { hidden: true });
      await personal.click('[data-notification-id="' + notice.id + '"]');
      await personal.waitForFunction(
        id =>
          new URLSearchParams(location.search).get("task") === id &&
          document.querySelector("dialog[open]")?.textContent.includes("Hidden backup task"),
        { timeout: 15000 },
        backupTasks[0].id
      );
      for (const [id, color, percent] of [
        [waiting.id, "warning", "20"],
        [backupTasks[0].id, "danger", "41"]
      ]) {
        const selector = '[data-task-center-row="' + id + '"] .progress-bar';
        await personal.waitForSelector(selector);
        assert.equal(
          await personal.$eval(
            selector,
            (bar, color, percent) =>
              bar.classList.contains("bg-" + color) && bar.getAttribute("aria-valuenow") === percent,
            color,
            percent
          ),
          true
        );
      }
      await personal.keyboard.press("Escape");
      await personal.waitForSelector("dialog[open]", { hidden: true });
      await personal.click("[data-task-center-header-toggle]");
      const headerTask = '[data-task-center-header-row="' + coreTasks[0].id + '"]';
      await personal.locator(headerTask + " [data-task-center-actions]").click();
      assert.equal(
        await personal.$eval(
          '[data-task-center-header-row="' + backupTasks[1].id + '"]',
          row =>
            row.textContent.includes(App.t("frontend.task_center_v2.unknown")) && !row.querySelector("[aria-valuenow]")
        ),
        true
      );
      assert.deepEqual(
        await personal.$$eval(headerTask + " .dropdown-menu.show [data-task-action]", buttons =>
          buttons.map(button => button.dataset.taskAction)
        ),
        ["details", "retry", "cancel", "delete"]
      );
      assert.equal(await personal.$eval(headerTask, row => row.textContent.includes("37%")), true);
      await personal.locator(headerTask + " [data-task-record-delete]").click();
      await personal.waitForSelector(".swal2-cancel", { visible: true });
      await personal.click(".swal2-cancel");
      await personal.waitForSelector(".swal2-container", { hidden: true });
      assert.ok(await SystemTask.exists({ _id: coreTasks[0]._id, erasedAt: null }));
      const deleteUrl = "/api/admin/system/tasks/delete-records";
      const confirmation = "DELETE_TASK_RECORDS";
      const ids = coreTasks.map(row => row.id);
      assert.equal((await scopedApi.request(deleteUrl, "POST", { ids, confirmation })).status, 403);
      if ((await mongoose.connection.db.admin().command({ hello: 1 })).setName) {
        const CoreJob = require("../../models/CoreJob");
        const source = await CoreJob.create({ name: "fixture.projection", status: "running", createdBy: admin._id });
        await SystemTask.updateOne({ _id: ids[0] }, { $set: { sourceId: source.id } });
        const adminApi = await httpClient(base, adminSession.token);
        assert.equal((await adminApi.request(deleteUrl, "POST", { ids })).status, 400);
        await personal.goto(base + "/admin?tab=tasks", { waitUntil: "domcontentloaded" });
        const single = '[data-task-record-delete="' + waiting.id + '"]';
        const actions = '[data-task-center-row="' + waiting.id + '"] [data-task-center-actions]';
        await personal.locator(actions).click();
        await personal.waitForSelector(single, { visible: true });
        await personal.click(single);
        await personal.waitForSelector(".swal2-cancel", { visible: true });
        await personal.click(".swal2-cancel");
        await personal.waitForSelector(".swal2-container", { hidden: true });
        assert.equal((await adminApi.request("/api/admin/system/tasks/" + waiting.id)).status, 200);
        async function confirmDeletion(selector) {
          await personal.locator(selector).click();
          await personal.waitForSelector(".swal2-confirm", { visible: true });
          const [response] = await Promise.all([
            personal.waitForResponse(res => res.url() === base + deleteUrl && res.request().method() === "POST"),
            personal.locator(".swal2-confirm").click()
          ]);
          assert.equal(response.status(), 200, await response.text());
          await personal.waitForSelector(".swal2-container", { hidden: true });
          return (await response.json()).data;
        }
        await personal.locator(actions).click();
        assert.equal((await confirmDeletion(single)).deferred, 1);
        await personal.waitForSelector(single, { hidden: true });
        for (const id of ids) await personal.locator('[data-task-record-selection="' + id + '"]').click();
        await personal.waitForFunction(
          selectedIds =>
            selectedIds.every(id => document.querySelector(`[data-task-record-selection="${id}"]`)?.checked),
          {},
          ids
        );
        const bulk = await confirmDeletion("[data-task-record-delete-selected]");
        assert.equal(bulk.deleted, 1);
        assert.equal(bulk.deferred, 1);
        for (const id of ids) assert.equal((await adminApi.request("/api/admin/system/tasks/" + id)).status, 404);
        assert.equal((await SystemTask.findById(ids[0]).lean()).status, "running");
        assert.ok((await SystemTask.findById(ids[1]).lean()).erasedAt);
        const projector = require("../../services/tasks/projector");
        const coreAdapter = require("../../services/tasks/adapters/coreJob");
        assert.equal((await CoreJob.findById(source.id).lean()).status, "running");
        await CoreJob.updateOne({ _id: source.id }, { $set: { status: "completed", result: { rows: 3 } } });
        const observation = await coreAdapter.get(source.id);
        await projector.apply(coreAdapter.id, observation);
        await require("../../services/tasks/deletion").finalize();
        const tombstone = await SystemTask.findById(ids[0]).lean();
        assert.ok(tombstone.erasedAt);
        assert.equal(tombstone.sourceId, source.id);
        assert.equal((await projector.apply(coreAdapter.id, observation)).deleted, true);
        assert.deepEqual((await CoreJob.findById(source.id).lean()).result, { rows: 3 });
        assert.equal(
          await require("../../models/AuditLog").countDocuments({ action: "task_center.delete_records" }),
          2
        );
      }
      const makeCopy = leaseUntil =>
        SystemTask.create({
          kind: "storage.copy",
          category: "storage",
          sourceNamespace: "system-task",
          title: "Storage copy fixture",
          status: "running",
          leaseUntil,
          capabilities: { cooperativeCancel: true }
        });
      const activeCopy = await makeCopy(new Date(Date.now() + 60000));
      const expiredCopy = await makeCopy(new Date(Date.now() - 60000));
      const adminApi = await httpClient(base, adminSession.token);
      const taskUrl = row => "/api/admin/system/tasks/" + row.id;
      assert.equal((await adminApi.request(taskUrl(activeCopy))).payload.data.task.capabilities.cancel, true);
      const stop = row => adminApi.request(taskUrl(row) + "/actions/cancel", "POST");
      assert.equal((await stop(expiredCopy)).status, 409);
      assert.equal((await stop(activeCopy)).status, 202);
      assert.equal((await stop(activeCopy)).status, 409);
      const stopping = await SystemTask.findById(activeCopy.id).lean();
      assert.equal(stopping.status, "running");
      assert.ok(stopping.cancelRequestedAt);
      assert.equal((await SystemTask.findById(expiredCopy.id).lean()).cancelRequestedAt, null);
      const retryCopy = await SystemTask.create({
        kind: "storage.copy",
        category: "storage",
        sourceNamespace: "system-task",
        title: "Failed Storage copy fixture",
        status: "failed",
        metadata: { storageVersion: "fixture-version" }
      });
      const enqueue = t.mock.method(require("../../services/storageManagement"), "enqueue", async () => ({
        status: "queued"
      }));
      const retry = () => adminApi.request(taskUrl(retryCopy) + "/actions/retry", "POST");
      const retries = await Promise.all([retry(), retry()]);
      assert.deepEqual(retries.map(result => result.status).sort(), [202, 409]);
      assert.equal(enqueue.mock.callCount(), 1);
      assert.equal((await retry()).status, 409);
      assert.equal((await SystemTask.findById(retryCopy.id).lean()).status, "failed");
      await personal.close();
      t.diagnostic("Scoped rows: " + coreTasks.length + "; excluded category rows: " + backupTasks.length);
    } finally {
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
      if (previousConfigs !== undefined) globalThis.configs = previousConfigs;
      for (const socket of sockets) socket.ws.close();
      await browser?.close();
      await services.tasks.stop().catch(() => {});
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
