"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path"),
  os = require("node:os"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const { sessionCookies } = require("../helpers/core-client");
test(
  "real 260 MiB backup upload with delegated access keeps CSRF/device/permission gates and resumes after the dynamic quota",
  { timeout: 420000 },
  async () => {
    assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
    const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "app-nc-admin-transfer-")),
      previous = process.env.BACKUP_ROOT,
      previousUrl = process.env.APP_URL;
    process.env.BACKUP_ROOT = path.join(temporary, "backups");
    await fs.mkdir(process.env.BACKUP_ROOT);
    const file = path.join(temporary, "invalid-fixture.tar.gz"),
      bytes = 260 * 1024 ** 2 + 17;
    await fs.writeFile(file, "");
    await fs.truncate(file, bytes);
    const services = require("../../services"),
      Config = require("../../models/Config"),
      User = require("../../models/User");
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_nc_admin_transfer" });
    let server,
      browser,
      created = 0,
      finalOffset = 0,
      limited = null,
      firstSuccessAfterLimit = null;
    try {
      await mongoose.connection.dropDatabase();
      await Config.create([
        { key: "setup_completed", type: "boolean", value: true },
        { key: "analytics_enabled", type: "boolean", value: false }
      ]);
      await services.config.load();
      const user = await User.create({
        username: "nc_backup_operator",
        name: "Backup operator fixture",
        email: "nc-backup-operator@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["backups.read", "backups.upload"] },
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(user, {
        get: () => "real upload quota fixture",
        ip: "127.0.0.1"
      });
      server = require("../../app")().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      services.realtime.init(server);
      require("../../services/backupUploadJobs").start();
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage(),
        errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width: 390, height: 900 });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      page.on("response", async response => {
        const request = response.request(),
          url = new URL(response.url());
        if (request.method() === "POST" && url.pathname === "/api/admin/backups/uploads" && response.status() === 201)
          created++;
        if (request.method() === "PUT" && url.pathname.startsWith("/api/admin/backups/uploads/")) {
          if (response.status() === 429 && !limited)
            limited = { at: Date.now(), retryAfter: Number(response.headers()["retry-after"]) };
          if (response.status() === 200) {
            if (limited && !firstSuccessAfterLimit) firstSuccessAfterLimit = Date.now();
            try {
              finalOffset = Math.max(finalOffset, (await response.json()).data.offset);
            } catch {}
          }
        }
      });
      await page.goto(base + "/admin?tab=backups", { waitUntil: "networkidle0" });
      await page.waitForSelector('[data-backup-upload] input[type="file"]');
      // Consume the real shared quota in this isolated app so the transport contract is
      // exercised even on slower runners; do not relax/reset any production middleware.
      await page.evaluate(async () => {
        const responses = await Promise.all(
          Array.from({ length: 290 }, (_, index) =>
            fetch("/api/system/config?nc-quota-fixture=" + index, { cache: "no-store" })
          )
        );
        await Promise.all(responses.map(response => response.arrayBuffer()));
      });
      await (await page.$('[data-backup-upload] input[type="file"]')).uploadFile(file);
      await page.$eval("[data-backup-upload]", zone => zone.closest("form").requestSubmit());
      await page.waitForFunction(() => document.querySelector("[data-backup-upload] progress")?.value === 100, {
        timeout: 300000
      });
      await page.waitForFunction(
        () => document.querySelector("[data-admin-panel]").textContent.includes(App.t("backup_recovery.import_failed")),
        { timeout: 30000 }
      );
      assert.equal(created, 1);
      assert.equal(finalOffset, bytes);
      assert.ok(limited && limited.retryAfter > 0, "the actual quota returned a cooldown");
      assert.ok(
        firstSuccessAfterLimit - limited.at >= limited.retryAfter * 1000 - 300,
        "no early retry exhausts the quota window"
      );
      assert.equal((await Config.findOne({ key: "setup_completed" })).value, true);
      assert.equal(
        (await require("../../services/backupControl").jobs()).length,
        0,
        "invalid payload cannot start restore"
      );
      assert.deepEqual(errors, []);
      const report = {
        scope: "real-backup-operator-browser-csrf-device-grants-and-quota",
        bytes,
        creates: created,
        acknowledgedBytes: finalOffset,
        retryAfterSeconds: limited.retryAfter,
        observedWaitMs: firstSuccessAfterLimit - limited.at,
        invalidArchiveRejected: true,
        restoreStarted: false
      };
      console.log("ADMIN_UPLOAD_EVIDENCE " + JSON.stringify(report));
    } finally {
      await browser?.close();
      await require("../../services/backupUploadJobs").stop();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await require("../../services/cache").stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await require("../../services/backgroundWrites").drain({ assertLease() {} });
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(temporary, { recursive: true, force: true });
      if (previous === undefined) delete process.env.BACKUP_ROOT;
      else process.env.BACKUP_ROOT = previous;
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
    }
  }
);
