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

test("UI3 tasks: 27 history records by server cursor, 80% scroll and live progress", { timeout: 120000 }, async () => {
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
    const tasks = await SystemTask.insertMany(
      Array.from({ length: 27 }, (_, i) => ({
        kind: "backup",
        title: "UI3 Task " + String(i).padStart(2, "0"),
        status: "success",
        progress: 100,
        actor: admin._id,
        startedAt: new Date(Date.now() - (27 - i) * 60000)
      }))
    );
    const firstId = String(tasks.at(-1)._id);
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const page = await browser.newPage();
    const urls = [],
      errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => {
      if (request.url().includes("/api/admin/system/tasks")) urls.push(request.url());
    });
    await page.setViewport({ width: 390, height: 735 });
    const session = await services.auth.createSession(admin, { get: () => "UI3 fixture", ip: "127.0.0.1" });
    await page.setCookie(...(await sessionCookies(base, session.token)));
    await page.goto(base + "/admin?tab=tasks", { waitUntil: "domcontentloaded" });
    const rows = "[data-ui3-system-tasks] [data-system-task-id]";
    await page.waitForFunction(sel => document.querySelectorAll(sel).length === 10, { timeout: 24000 }, rows);
    assert.equal(await page.$eval("[data-ui3-system-tasks]", el => el.dataset.ui3SystemTasks), "1");
    assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 1);
    assert.ok(urls.some(url => url.includes("/system/tasks/history?limit=10")));
    assert.equal(await page.$eval(rows, el => el.dataset.systemTaskId), firstId);
    await page.$eval(rows + ":last-child", el => el.scrollIntoView({ block: "end" }));
    for (let i = 0; i < 3; i++) await page.mouse.wheel({ deltaY: 1100 });
    await page.waitForFunction(sel => document.querySelectorAll(sel).length > 10, { timeout: 14000 }, rows);
    assert.ok(urls.some(url => /system\/tasks\/history\?.*cursor=/.test(url)));
    assert.equal(await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);

    await page.waitForFunction(() => window.App?.socket?.connected, { timeout: 12000 });
    await page.waitForFunction(() => window.App.socket.listeners("system:tasks").length === 1, { timeout: 12000 });
    await SystemTask.updateOne(
      { _id: firstId },
      { $set: { status: "running", progress: 57, message: "UI3 progress" } }
    );
    await services.systemTasks.notifyLocal();
    await page.waitForFunction(
      id => document.querySelector('[data-system-task-id="' + id + '"] [aria-valuenow="57"]'),
      { timeout: 12000 },
      firstId
    );
    assert.ok(await page.evaluate(sel => document.querySelectorAll(sel).length > 10, rows));

    const next = await SystemTask.create({
      kind: "backup",
      title: "UI3 NEW TASK LIVE",
      status: "running",
      progress: 5,
      actor: admin._id
    });
    await services.systemTasks.notifyLocal();
    await page.waitForFunction(
      id => document.querySelector("[data-ui3-system-tasks] [data-system-task-id]")?.dataset.systemTaskId === id,
      { timeout: 14000 },
      String(next._id)
    );
    await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
    await page.waitForSelector("[data-admin-users-body]", { timeout: 14000 });
    assert.equal(await page.evaluate(() => App.socket.listeners("system:tasks").length), 0);
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser?.close();
    services.realtime.close();
    await cluster.stop();
    await cache.stop();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = previous;
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  }
});
