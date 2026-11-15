"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const CronJob = require("../../models/CronJob");
const CronRun = require("../../models/CronRun");
const EmailLog = require("../../models/EmailLog");
const DockerOperation = require("../../models/DockerOperation");
const DockerBuildJob = require("../../models/DockerBuildJob");
const services = require("../../services");
const cluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");

test(
  "UI3 System Cron/Email and Docker histories cursor pagination uses one owner and cleans on tab change",
  { timeout: 120000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_system" });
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
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_language", value: "vi", type: "string" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const admin = await User.create({
        name: "UI3 System Admin",
        username: "ui3_system_admin",
        email: "ui3-system-admin@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      const jobs = await CronJob.insertMany(
        Array.from({ length: 26 }, (_, i) => ({
          name: "UI3 Cron " + String(i + 1).padStart(2, "0"),
          task: "backup",
          enabled: false,
          schedule: { type: "daily", time: "03:00", timezone: "UTC" }
        }))
      );
      const now = Date.now();
      await CronRun.insertMany(
        Array.from({ length: 26 }, (_, i) => ({
          job: jobs[0]._id,
          jobName: jobs[0].name,
          task: "backup",
          status: "success",
          startedAt: new Date(now - i * 60000),
          finishedAt: new Date(now - i * 60000 + 300),
          createdAt: new Date(now - i * 60000)
        }))
      );
      await EmailLog.insertMany(
        Array.from({ length: 26 }, (_, i) => ({
          status: "sent",
          to: ["ui3-" + i + "@example.invalid"],
          subject: "UI3 mail " + i,
          text: "Test fixture"
        }))
      );
      const dockerHistory = Array.from({ length: 26 }, (_, i) => ({
        owner: admin._id,
        releaseSha: "a".repeat(40),
        preview: { host: "fixture", name: "ui3-docker-" + i, project: "ci", service: "app" },
        expiresAt: new Date(now + 300000),
        status: "succeeded"
      }));
      await DockerOperation.insertMany(dockerHistory.map(job => ({ ...job, action: "restart" })));
      await DockerBuildJob.insertMany(dockerHistory.map(job => ({ ...job, mode: "build" })));
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const urls = [];
      const errors = [];
      page.on("request", request => {
        if (/\/api\/admin\/(?:cron|emails|core\/docker\/(?:operations|build\/jobs))\?/.test(request.url()))
          urls.push(request.url());
      });
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width: 390, height: 720 });
      const session = await services.auth.createSession(admin, { get: () => "UI3 System fixture", ip: "127.0.0.1" });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=cron", { waitUntil: "domcontentloaded" });
      await page.waitForSelector('table[data-app-infinite-remote="1"] tbody tr', { timeout: 20000 });
      assert.ok(urls.some(url => url.includes("/api/admin/cron?") && url.includes("limit=10")));
      const first = await page.evaluate(() => ({
        rows: document.querySelectorAll('table[data-app-infinite-remote="1"] tbody tr').length,
        owners: document.querySelectorAll('table[data-app-infinite-remote="1"]').length
      }));
      assert.equal(first.owners, 1);
      assert.ok(first.rows >= 10 && first.rows <= 20);
      await page.$eval('table[data-app-infinite-remote="1"] tbody tr:last-child', el =>
        el.scrollIntoView({ block: "end" })
      );
      await page.mouse.wheel({ deltaY: 1200 });
      await page.waitForFunction(
        () => document.querySelectorAll('table[data-app-infinite-remote="1"] tbody tr').length > 10,
        { timeout: 15000 }
      );
      assert.ok(urls.some(url => /\/api\/admin\/cron\?.*cursor=/.test(url)));

      await page.locator('[data-admin-tab="system"]').click();
      await page.waitForSelector('[data-admin-subtab="emails"]', { timeout: 12000 });
      await page.locator('[data-admin-subtab="emails"]').click();
      await page.waitForFunction(() => new URL(location.href).searchParams.get("tab") === "emails");
      await page.waitForSelector('table[data-app-infinite-remote="1"] tbody tr', { timeout: 12000 });
      assert.ok(urls.some(url => url.includes("/api/admin/emails?") && url.includes("limit=10")));
      assert.equal(
        await page.evaluate(() => document.querySelectorAll('table[data-app-infinite-remote="1"]').length),
        1
      );
      await page.$eval('table[data-app-infinite-remote="1"] tbody tr:last-child', el =>
        el.scrollIntoView({ block: "end" })
      );
      await page.mouse.wheel({ deltaY: 1200 });
      await page.waitForFunction(
        () => document.querySelectorAll('table[data-app-infinite-remote="1"] tbody tr').length > 10,
        { timeout: 60000 }
      );
      assert.ok(urls.some(url => /\/api\/admin\/emails\?.*before=/.test(url)));
      await page.locator('[data-admin-subtab="docker"]').click();
      await page.waitForFunction(() => new URL(location.href).searchParams.get("tab") === "docker", { timeout: 60000 });
      await page.waitForFunction(() => document.querySelectorAll("table[data-ui3-docker-history]").length === 2, {
        timeout: 60000
      });
      assert.ok(urls.some(url => url.includes("/core/docker/operations?") && url.includes("limit=10")));
      assert.ok(urls.some(url => url.includes("/core/docker/build/jobs?") && url.includes("limit=10")));
      for (const [index, endpoint] of [
        [0, "/core/docker/operations?"],
        [1, "/core/docker/build/jobs?"]
      ]) {
        await page.waitForFunction(
          index => document.querySelectorAll("table[data-ui3-docker-history]")[index]?.querySelector("tbody tr"),
          { timeout: 60000 },
          index
        );
        await page.evaluate(index => {
          document
            .querySelectorAll("table[data-ui3-docker-history]")
            [index].querySelector("tbody tr:last-child")
            .scrollIntoView({ block: "end" });
        }, index);
        for (let scroll = 0; scroll < 3; scroll++) {
          await page.mouse.wheel({ deltaY: 1200 });
          await new Promise(resolve => setTimeout(resolve, 260));
        }
        await page.waitForFunction(
          index =>
            document.querySelectorAll("table[data-ui3-docker-history]")[index]?.querySelectorAll("tbody tr").length >
            10,
          { timeout: 60000 },
          index
        );
        assert.ok(urls.some(url => url.includes(endpoint) && url.includes("cursor=")));
      }
      await page.locator('[data-admin-tab="users"]').click();
      await page.waitForFunction(() => new URL(location.href).searchParams.get("tab") === "users", { timeout: 60000 });
      await page.waitForSelector('table[data-app-infinite-remote="1"]', { timeout: 60000 });
      assert.equal(
        await page.evaluate(() => document.querySelectorAll('table[data-app-infinite-remote="1"]').length),
        1
      );
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      process.env.APP_URL = previous;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
