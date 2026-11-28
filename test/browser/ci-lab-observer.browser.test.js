"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { generateKeyPairSync, randomBytes } = require("node:crypto");
const { httpClient, sessionCookies } = require("../helpers/core-client");

test(
  "Signed lab reports reach System Health and Task Center without renewing stale evidence",
  { skip: !process.env.LDR_BROWSER_MONGO_URI && "requires disposable LDR_BROWSER_MONGO_URI", timeout: 90000 },
  async () => {
    assert.equal(process.env.LDR_BROWSER_MONGO_URI, "mongodb://127.0.0.1:37164/app_ci");
    const mongoose = require("mongoose");
    const puppeteer = require("puppeteer-core");
    const fixture = await fs.mkdtemp(path.join(os.tmpdir(), "qit-ldr-browser-"));
    const output = path.join(fixture, "observer");
    await fs.mkdir(output, { mode: 0o700 });
    const reportFile = path.join(output, "report.json");
    const journalFile = path.join(fixture, "task-journal.jsonl");
    const observer = generateKeyPairSync("ed25519");
    const restore = generateKeyPairSync("ed25519");
    const publicPin = key => key.export({ type: "spki", format: "der" }).toString("base64");
    const env = {
      LDR_OBSERVER_ENABLED: "true",
      LDR_OBSERVER_REPORT_FILE: reportFile,
      LDR_OBSERVER_PUBLIC_KEY: publicPin(observer.publicKey),
      TASK_JOURNAL_PATH: journalFile,
      TASK_JOURNAL_HMAC_KEY: randomBytes(32).toString("hex"),
      TASK_JOURNAL_EXTERNAL_VOLUME: "true"
    };
    const previous = Object.fromEntries([...Object.keys(env), "APP_URL"].map(key => [key, process.env[key]]));
    Object.assign(process.env, env);
    const createApp = require("../../app");
    const services = require("../../services");
    const cluster = require("../../services/realtimeCluster");
    const cache = require("../../services/cache");
    const reconcile = require("../../services/tasks/reconcile");
    const Checkpoint = require("../../models/TaskReconcileCheckpoint");
    const SystemTask = require("../../models/SystemTask");
    const TaskEvent = require("../../models/TaskEvent");
    const Config = require("../../models/Config");
    const User = require("../../models/User");
    const publisher = require("../../scripts/ci-lab-observer-publish.cjs");
    const adapter = reconcile.adapters.get("lab-dr-observer");
    let server, browser;
    try {
      await mongoose.connect(process.env.LDR_BROWSER_MONGO_URI, { dbName: "app_ci_ldr_observer_browser" });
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
      const admin = await makeUser("ldr_observer_admin", "admin");
      const scopedReader = await makeUser("ldr_observer_reader", "user", ["tasks.read", "jobs.read"]);
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      services.realtime.init(server);
      const sessionFor = user => services.auth.createSession(user, { get: () => "LDR fixture", ip: "127.0.0.1" });
      const adminSession = await sessionFor(admin);
      const adminApi = await httpClient(base, adminSession.token);
      const scopedApi = await httpClient(base, (await sessionFor(scopedReader)).token);
      const health = "/api/admin/system/health?refresh=1";
      const tasks = "/api/admin/system/tasks/list?kinds=lab.dr.restore";
      const adapterSummary = async () =>
        (await adminApi.request("/api/admin/system/tasks/summary")).payload.data.telemetry.adapters.find(
          item => item.id === adapter.id
        );

      await reconcile.init({ runOnStart: false, intervalMs: 300000 });
      assert.equal((await reconcile.reconcileAdapter(adapter)).available, false);
      assert.equal((await Checkpoint.findById(adapter.id).lean()).lastSuccessAt, null);
      assert.equal((await adminApi.request(health)).payload.data.labDr.status, "unknown");

      const makeReport = (now, status = "offline") => {
        const at = new Date(now).toISOString();
        return publisher.buildReport({
          now,
          key: observer.privateKey,
          restorePublicKey: publicPin(restore.publicKey),
          input: {
            schema: 1,
            repositoryId: 1414460988,
            observedAt: at,
            labStatus: status,
            backups: [],
            tasks: [
              {
                id: "disposable-ldr-restore",
                attempt: 1,
                operation: "restore",
                status: "blocked",
                stage: "preflight",
                updatedAt: at,
                progress: 10,
                code: "unavailable",
                result: "unverified"
              }
            ]
          }
        });
      };
      const fresh = await makeReport(Date.now());
      publisher.publishAtomic(output, fresh.raw, fresh.publicKey);
      const first = await reconcile.reconcileAdapter(adapter);
      assert.equal(first.applied, 1, first.reason);
      await reconcile.stop();
      await reconcile.init({ runOnStart: false, intervalMs: 300000 });
      const replay = await reconcile.reconcileAdapter(adapter);
      assert.equal(replay.applied, 0, replay.reason);
      const lastGood = (await Checkpoint.findById(adapter.id).lean()).lastSuccessAt;
      assert.ok(lastGood instanceof Date);
      assert.equal(await SystemTask.countDocuments({ kind: "lab.dr.restore" }), 1);
      const listed = (await adminApi.request(tasks)).payload.data.items;
      assert.equal(listed.length, 1);
      assert.equal(listed[0].status, "blocked");
      assert.equal(listed[0].capabilities.retry, false);
      assert.equal((await scopedApi.request(tasks)).payload.data.items.length, 0);
      assert.equal((await scopedApi.request(health)).status, 403);
      const eventCount = await TaskEvent.countDocuments({ taskId: listed[0].id });
      assert.ok(eventCount > 0);

      const card = '[data-health-component="labDr"]';
      const readHealth = async () => (await adminApi.request(health)).payload.data.labDr;
      const freshHealth = await readHealth();
      assert.equal(freshHealth.labStatus, "offline");
      assert.equal(freshHealth.readinessAuthorized, false);
      assert.equal(freshHealth.verifiedRecordCount, 0);
      assert.equal((await adapterSummary()).availability, "available");
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const errors = [],
        browserReads = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("response", response => {
        const url = new URL(response.url());
        if (url.pathname.startsWith("/api/admin/system/tasks")) browserReads.push([url.pathname, response.status()]);
      });
      await page.setViewport({ width: 390, height: 780 });
      await page.setCookie(...(await sessionCookies(base, adminSession.token)));
      const navigation = await page.goto(base + "/admin?tab=tasks", { waitUntil: "domcontentloaded" });
      const row = `[data-task-center-row="${listed[0].id}"]`;
      try {
        await page.waitForSelector(row, { timeout: 12000 });
      } catch (error) {
        const state = await page.evaluate(() => ({
          route: location.pathname + location.search,
          rows: [...document.querySelectorAll("[data-task-center-row]")].map(node => node.dataset.taskCenterRow),
          body: document.body.innerText.replace(/\s+/g, " ").slice(-420)
        }));
        throw new Error(JSON.stringify({ ...state, navigation: navigation.status(), browserReads, errors }), {
          cause: error
        });
      }
      assert.match(await page.$eval(row, element => element.textContent), /CI Lab: restore/);
      await page.goto(base + "/admin?tab=health", { waitUntil: "domcontentloaded" });
      await page.waitForFunction(
        selector => /Lab offline|Lab ngoại tuyến/.test(document.querySelector(selector)?.textContent),
        {},
        card
      );
      await page.waitForSelector("[data-health-connection].bg-success");

      const stale = await makeReport(Date.now() - 16 * 60 * 1000, "online");
      await fs.writeFile(reportFile, stale.raw);
      assert.equal((await reconcile.reconcileAdapter(adapter)).available, false);
      assert.equal((await readHealth()).status, "unknown");
      await page.waitForFunction(
        selector =>
          /Observer report missing or stale|Báo cáo giám sát thiếu hoặc đã cũ/.test(
            document.querySelector(selector)?.textContent
          ),
        {},
        card
      );
      assert.equal((await adapterSummary()).reason, "ldr_observer_unavailable_or_stale");
      assert.equal((await adapterSummary()).availability, "degraded");
      assert.deepEqual((await Checkpoint.findById(adapter.id).lean()).lastSuccessAt, lastGood);

      const invalid = JSON.parse(fresh.raw);
      invalid.signature = Buffer.alloc(64).toString("base64");
      await fs.writeFile(reportFile, JSON.stringify(invalid));
      assert.equal((await reconcile.reconcileAdapter(adapter)).available, false);
      assert.equal((await readHealth()).status, "unknown");
      assert.deepEqual((await Checkpoint.findById(adapter.id).lean()).lastSuccessAt, lastGood);
      assert.equal(await TaskEvent.countDocuments({ taskId: listed[0].id }), eventCount);
      assert.ok((await fs.stat(journalFile)).size > 0);
      assert.deepEqual(errors, []);
    } finally {
      await services.tasks.stop();
      await browser?.close();
      services.systemHealth.stop();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await fs.rm(fixture, { recursive: true, force: true });
    }
  }
);
