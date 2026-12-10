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
        { key: "site_language", value: "vi", type: "string" },
        { key: "table_presentation", type: "object", value: { global: { mode: "scroll", batchSize: 10 } } }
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
          task: "http",
          enabled: false,
          schedule: { type: "interval", intervalSeconds: 60 },
          request: { url: "https://example.com/fixture", method: "GET" }
        }))
      );
      const now = Date.now();
      await CronRun.insertMany(
        Array.from({ length: 26 }, (_, i) => ({
          job: jobs[0]._id,
          jobName: jobs[0].name,
          task: "http",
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
      const cron = "[data-cron-job]";
      const emails = "[data-email-rows] > tr";
      const waitRows = (selector, minimum) =>
        page.waitForFunction(
          (selector, minimum) => document.querySelectorAll(selector).length >= minimum,
          { timeout: 20000 },
          selector,
          minimum
        );
      const loadNext = async (id, selector) => {
        await page.waitForFunction(
          (id, selector) => {
            if (document.querySelectorAll(selector).length > 10) return true;
            const more = document.querySelector('[data-table-id="' + id + '"] > button:not([hidden]):not(:disabled)');
            if (!more) return false;
            more.click();
            return true;
          },
          {},
          id,
          selector
        );
        await waitRows(selector, 11);
      };
      await page.goto(base + "/admin?tab=cron", { waitUntil: "networkidle0" });
      await waitRows(cron, 10);
      assert.ok(urls.some(url => url.includes("/api/admin/cron?") && url.includes("limit=10")));
      assert.equal(await page.$$eval('[data-table-id="admin.cron"]', nodes => nodes.length), 1);
      await loadNext("admin.cron", cron);
      assert.ok(urls.some(url => /\/api\/admin\/cron\?.*cursor=/.test(url)));

      await page.evaluate(() => App.navigate("/admin?tab=emails"));

      await page.waitForFunction(() => new URL(location.href).searchParams.get("tab") === "emails");
      await waitRows(emails, 10);
      assert.ok(urls.some(url => url.includes("/api/admin/emails?") && url.includes("limit=10")));
      assert.equal(await page.$('[data-table-id="admin.cron"]'), null);
      assert.equal(await page.$$eval('[data-table-id="admin.email-logs"]', nodes => nodes.length), 1);
      await loadNext("admin.email-logs", emails);
      assert.ok(urls.some(url => /\/api\/admin\/emails\?.*before=/.test(url)));
      await page.evaluate(() => App.navigate("/admin?tab=core&coreTab=docker"));
      await page.waitForFunction(
        () =>
          new URL(location.href).searchParams.get("tab") === "core" &&
          new URL(location.href).searchParams.get("coreTab") === "docker"
      );
      await page.waitForFunction(() => document.querySelectorAll("table[data-ui3-docker-history]").length === 2, {
        timeout: 14000
      });
      for (const [id, table, endpoint] of [
        ["admin.docker-operations", 'table[data-ui3-docker-history="operations"] tbody tr', "/core/docker/operations?"],
        ["admin.docker-builds", 'table[data-ui3-docker-history="build"] tbody tr', "/core/docker/build/jobs?"]
      ]) {
        await waitRows(table, 10);
        assert.ok(urls.some(url => url.includes(endpoint) && url.includes("limit=10")));
        await loadNext(id, table);
        assert.ok(urls.some(url => url.includes(endpoint) && url.includes("cursor=")));
      }
      await page.evaluate(() => App.navigate("/admin?tab=users"));
      await page.waitForFunction(() => new URL(location.href).searchParams.get("tab") === "users");
      await page.waitForSelector('[data-table-id="admin.users"]', { timeout: 14000 });
      assert.equal(await page.$$eval('[data-table-id^="admin.docker-"]', nodes => nodes.length), 0);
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
