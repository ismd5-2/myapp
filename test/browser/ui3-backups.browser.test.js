"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const fixtureRoot = require("node:fs").mkdtempSync(path.join(require("node:os").tmpdir(), "qit-ui3-backup-trash-"));
process.env.BACKUP_ROOT = fixtureRoot;
process.env.BACKUP_TRASH_LOCAL_MODE = "off";
process.env.BACKUP_TRASH_LOCAL_DAYS = "90";
test.after(() => fs.rm(fixtureRoot, { recursive: true, force: true }));
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Config = require("../../models/Config");
const services = require("../../services");
const backup = require("../../services/backup");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");
const { httpClient } = require("../helpers/core-client");
test(
  "UI3 local backup inventory/DR matrix, server cursors, readers and cancellation",
  {
    skip: !process.env.UI3_BACKUP_MONGO_URI && "requires disposable UI3_BACKUP_MONGO_URI",
    timeout: 240000
  },
  async t => {
    const uri = process.env.UI3_BACKUP_MONGO_URI;
    const localFixture = uri === "mongodb://127.0.0.1:37109/app_ci";
    const labFixture = uri === "mongodb://127.0.0.1:37186/trash_ci?directConnection=true&replicaSet=qit-ci-pr328-rs";
    assert.ok(localFixture || labFixture, "requires a designated disposable MongoDB fixture");
    await mongoose.connect(uri, { dbName: "app_ci_ui3_backup33" });
    if (labFixture) {
      const hello = await mongoose.connection.db.admin().command({ hello: 1 });
      assert.equal(hello.setName, "qit-ci-pr328-rs");
      assert.equal(hello.isWritablePrimary, true);
    }
    let browser,
      server,
      drills = 0,
      replacementVerified = false;
    const previousUrl = process.env.APP_URL;
    const ids = Array.from(
      { length: 27 },
      (_, i) => "2033-01-" + String(i + 1).padStart(2, "0") + "T00-00-00-000Z"
    ).reverse();
    const recoveryIds = [1, 2, 3].map(value => "b".repeat(24) + value.toString(16).padStart(8, "0"));
    t.mock.method(services.disasterRecovery, "status", async () => ({
      targets: { rpoHours: 24, rtoMinutes: 120 },
      local: {},
      offsite: { configured: false },
      operations: { blockers: ["full_service_rto_not_measured"] }
    }));
    t.mock.method(services.disasterRecovery, "drill", async () => {
      drills++;
      return { durationMs: 1000 };
    });
    const inspect = t.mock.method(backup, "inspect", async id => ({
      exists: true,
      restorable: true,
      recoveryReady: true,
      collections: [{ name: "fixture_collection", documents: 3 }],
      confirmation: "RESTORE " + id
    }));
    const verify = t.mock.method(require("../../services/backupControl"), "verification", async id =>
      id === ids[0] ? { result: { success: true } } : null
    );
    t.mock.method(
      require("../../services/backupControl"),
      "canReplaceArchivedBackup",
      async id => id === ids[0] && replacementVerified
    );
    t.mock.method(services.backupVerification, "verify", async id => {
      assert.equal(id, ids[0]);
      replacementVerified = true;
      return { id, success: true, recoveryReady: true };
    });
    t.mock.method(backup, "inspectDirectory", async dir => {
      const valid = (await fs.readFile(path.join(dir, "payload.txt"), "utf8")) === "UI3_BACKUP_FIXTURE";
      return { restorable: valid, recoveryReady: valid };
    });
    t.mock.method(backup, "archive", async id => ({
      id,
      path: path.join(backup.BACKUP_ROOT, id, "payload.txt"),
      filename: id + ".txt",
      async cleanup() {}
    }));
    try {
      await mongoose.connection.dropDatabase();
      for (const [index, id] of recoveryIds.entries())
        await require("../../services/backupControl").atomic(
          path.join(require("../../services/backupControl").root(), "jobs", id + ".json"),
          {
            backupId: ids[index],
            rollbackId: ids[index + 1],
            scope: "full",
            status: ["success", "rolled_back", "rejected"][index],
            step: "complete",
            progress: 100,
            error: index === 2 ? "backup_source_image_mismatch" : "",
            createdAt: new Date(Date.UTC(2033, 0, 27 - index)).toISOString()
          }
        );
      for (const [i, id] of ids.entries()) {
        const dir = path.join(backup.BACKUP_ROOT, id);
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(
          path.join(dir, "backup.json"),
          JSON.stringify({
            id,
            createdAt: new Date(Date.UTC(2033, 0, 27 - i)),
            reason: i === 0 ? "<img src=x onerror=alert(1)>" : "fixture"
          })
        );
        await fs.writeFile(path.join(dir, "payload.txt"), "UI3_BACKUP_FIXTURE");
      }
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
      const admin = await makeUser("ui3_backup_admin", "admin");
      // A durable import can lose its response after publishing a backup. The
      // real page-scoped translation bundle must show its ID and warning.
      const uncertainId = "2033-02-01T00-00-00-000Z-123456";
      const uploadDirectory = path.join(backup.BACKUP_ROOT, ".control", "uploads", "a".repeat(32));
      await fs.mkdir(uploadDirectory, { recursive: true });
      await fs.writeFile(path.join(uploadDirectory, "payload"), "fixture");
      const now = new Date().toISOString();
      await require("../../services/backupControl").atomic(path.join(uploadDirectory, "upload.json"), {
        id: "a".repeat(32),
        actor: String(admin._id),
        bytes: 7,
        sha256: "a".repeat(64),
        scheme: "sha256",
        kind: "source",
        createdAt: now,
        lastActivityAt: now,
        import: {
          state: "failed",
          errorKey: "admin.backup_publish_unconfirmed",
          result: { id: uncertainId, publicationUnconfirmed: true, requiresVerification: true }
        }
      });
      const reader = await makeUser("ui3_backup_reader", "user", ["backups.read"]);
      const outsider = await makeUser("ui3_backup_none", "user");
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "table_presentation", value: { global: { mode: "scroll", batchSize: 10 } }, type: "object" }
      ]);
      await services.config.load();
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      // Templates render absolute asset URLs. Keep the configured origin aligned
      // with this ephemeral server rather than the test environment's localhost.
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({ ...globalThis.configs, site_url: base });
      services.realtime.init(server);
      const session = await services.auth.createSession(admin, { get: () => "UI3 backup", ip: "127.0.0.1" });
      const client = await httpClient(base, session.token);
      const legacy = await client.request("/api/admin/backups");
      assert.equal(legacy.payload.data.length, 27);
      const all = [];
      let cursor;
      do {
        const result = await client.request("/api/admin/backups?limit=10" + (cursor ? "&cursor=" + cursor : ""));
        all.push(...result.payload.data.items.map(item => item.id));
        cursor = result.payload.data.nextCursor;
      } while (cursor);
      assert.deepEqual(all, ids);
      const invalid = await client.request("/api/admin/backups?limit=10&cursor=..%2Fsecret");
      assert.equal(invalid.status, 400);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      const rows = "[data-backup-item]";
      const click = async (page, selector, key) =>
        page.evaluate(
          (selector, key) => {
            const entry = [...document.querySelectorAll(selector)].find(el => el.textContent === App.t(key));
            if (!entry) throw new Error("Missing action " + key);
            entry.click();
          },
          selector,
          key
        );
      const leave = async page => {
        await page.evaluate(() => document.querySelector('[data-admin-tab="users"]').click());
        await page.waitForSelector("[data-admin-users-body]");
      };
      const sampleTrash = path.join(
        fixtureRoot,
        ".backup-trash-" + Date.now() + "-" + require("node:crypto").randomUUID() + "-" + ids[20]
      );
      await fs.mkdir(sampleTrash);
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            require("../../middleware/rateLimit").reset();
            const context = await browser.createBrowserContext(),
              page = await context.newPage();
            page.on("pageerror", error => errors.push(error.message));
            await page.setViewport({ width, height: 844 });
            await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), theme);
            await page.setCookie(...(await sessionCookies(base, session.token)), {
              name: "lang",
              value: lang,
              url: base
            });
            const urls = [];
            page.on("request", req => {
              if (req.url().includes("/api/admin/backups?")) urls.push(req.url());
            });
            const retry = lang === "en" && theme === "dark" && width === 320;
            let dashboardUnavailable = retry;
            if (retry) {
              let failed = false;
              await page.setRequestInterception(true);
              page.on("request", req => {
                const dashboard = req.url().endsWith("/api/admin/backups/library/dashboard");
                if ((dashboardUnavailable && dashboard) || (!failed && req.url().includes("/api/admin/backups?"))) {
                  if (!dashboard) failed = true;
                  void req.respond({
                    status: 503,
                    contentType: "application/json",
                    body: JSON.stringify({ success: false, message: "Fixture backup retry" })
                  });
                } else void req.continue();
              });
            }
            await page.goto(base + "/admin?tab=backups", { waitUntil: "networkidle0" });
            if (retry) {
              // Recovery receipts remain available through the overview endpoint.
              await page.waitForSelector('[data-recovery-overview="backups"] [data-recovery-metric="latest_local"] a');
              dashboardUnavailable = false;
              await page.$eval("[data-backup-summary] button", el => el.click());
              await page.$eval("[data-backup-items]", el => {
                let status = el.closest(".table-responsive").nextElementSibling;
                while (status && !status.matches("[data-app-infinite-status]")) status = status.nextElementSibling;
                if (!status) throw new Error("Missing backup table retry status");
                status.querySelector("button").click();
              });
            }
            await page.waitForSelector(rows);
            await page.waitForSelector('[data-backup-metric="inventory"]');
            assert.match(await page.$eval('[data-backup-metric="inventory"] strong', el => el.textContent), /27/);
            assert.equal(await page.$eval(".backup-center", el => el.textContent.includes("backup_center.")), false);
            assert.ok(
              await page.$$eval(rows, elements =>
                elements.every(row => {
                  const bounds = row.getBoundingClientRect();
                  return (
                    bounds.height > 0 &&
                    Array.from(row.cells).every(cell => cell.getBoundingClientRect().bottom <= bounds.bottom + 1)
                  );
                })
              ),
              "Every local row contains its cells at this viewport"
            );
            assert.ok(
              await page.$eval(".backup-tabs", el => el.scrollWidth <= el.clientWidth + 1),
              "All destination tabs are visible at this viewport"
            );
            const library = "[data-backup-library]";
            await page.$eval(library + " summary", el => el.click());
            await page.waitForSelector(library + " input[aria-label]");
            assert.equal(await page.$eval(library, el => el.textContent.includes("backup_library.")), false);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            await page.$eval(library + " input[aria-label]", el => el.click());
            assert.equal(await page.$$eval(library + " input[aria-label]:checked", elems => elems.length), 1);
            await page.$eval(library + " summary", el => el.click());
            await page.$eval("[data-local-backup-trash] summary", el => el.click());
            await page.waitForSelector("[data-backup-trash-check]");
            const bar = "[data-local-backup-trash] [data-backup-trash-selection]";
            assert.equal(await page.$eval(bar, el => el.textContent.includes("frontend.trash.")), false);
            assert.equal(await page.$eval(bar + " button", el => el.disabled), true);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            await page.$eval("[data-local-backup-trash] summary", el => el.click());
            const point = '[data-recovery-overview="backups"] [data-recovery-metric="latest_local"] a';
            await page.waitForSelector(point);
            assert.equal(await page.$eval(point, el => new URL(el.href).searchParams.get("backupId")), ids[0]);
            assert.equal(
              await page.$eval("[data-recovery-overview]", el => el.textContent.includes("recovery_center.")),
              false
            );
            assert.equal(
              await page.$eval("[data-backup-items]", el => el.closest("table").dataset.appInfiniteRemote),
              "1"
            );
            assert.equal(await page.$eval("[data-backup-items]", el => el.querySelectorAll("img").length), 0);
            await page.$eval(rows + ":last-child", el => el.scrollIntoView({ block: "end" }));
            for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1400 });
            await page.waitForFunction(() => document.querySelectorAll("[data-backup-item]").length > 10);
            assert.ok(urls.some(url => url.includes("cursor=")));
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
              false,
              lang + theme + width
            );
            await page.waitForSelector("#offsite-enabled");
            assert.equal(await page.$$eval('input[id^="backup-upload-"]', els => els.length), 1);
            assert.equal(await page.$eval("[data-backup-upload]", el => !!el.dropzone), true);
            const warning = require("../../locales/" + lang + ".json").admin.backup_publish_unconfirmed.replace(
              "{{id}}",
              uncertainId
            );
            await page.waitForFunction(
              text => document.querySelector("[data-backup-upload-imports]")?.textContent.includes(text),
              {},
              warning
            );
            assert.equal(await page.$$eval("[data-backup-recovery-items] tr", els => els.length), 3);
            assert.equal(await page.$eval("body", el => el.innerText.includes("backup_recovery.")), false);
            await page.screenshot({
              path: "/tmp/ui3-backup33-" + lang + "-" + theme + "-" + width + ".png",
              fullPage: true
            });
            if (retry) {
              // All three owned read families must cancel together on tab departure.
              await page.evaluate(() => {
                window.backupOriginal = App.request;
                window.backupPending = [];
                App.request = (url, options = {}) =>
                  url.startsWith("/api/admin/backups")
                    ? new Promise(resolve => backupPending.push({ url, signal: options.signal, resolve }))
                    : backupOriginal(url, options);
                document.querySelector("[data-backup-refresh]").click();
              });
              await page.waitForFunction(() =>
                backupPending.some(item => item.url.endsWith("/disaster-recovery/status"))
              );
              assert.ok(
                await page.evaluate(() => backupPending.some(item => item.url.endsWith("/disaster-recovery/status")))
              );
              await leave(page);
              assert.equal(await page.evaluate(() => backupPending.every(item => item.signal.aborted)), true);
              await page.evaluate(() => {
                for (const item of backupPending)
                  item.resolve({ data: item.url.includes("/recovery?") ? { items: [], nextCursor: null } : {} });
                App.request = backupOriginal;
              });
              assert.equal(await page.$$eval("[data-backup-items]", els => els.length), 0);
              await page.evaluate(() => document.querySelector('[data-admin-tab="system"]').click());
              await page.waitForSelector('[data-admin-subtab="backups"]');
              await page.evaluate(() => {
                backupPending = [];
                App.request = (url, options = {}) =>
                  url.endsWith("/offsite/settings") || url.startsWith("/api/admin/backups?")
                    ? new Promise(resolve => backupPending.push({ url, signal: options.signal, resolve }))
                    : backupOriginal(url, options);
                document.querySelector('[data-admin-subtab="backups"]').click();
              });
              await page.waitForFunction(() => backupPending.length === 2);
              await leave(page);
              assert.equal(await page.evaluate(() => backupPending.every(item => item.signal.aborted)), true);
              await page.evaluate(() => {
                for (const item of backupPending)
                  item.resolve({ data: item.url.endsWith("/settings") ? {} : { items: [], nextCursor: null } });
                App.request = backupOriginal;
              });
              assert.equal(await page.$$eval("[data-backup-items], #offsite-enabled", els => els.length), 0);
            }
            await context.close();
            t.diagnostic(lang + "/" + theme + "/" + width + " PASS");
          }
      await fs.rmdir(sampleTrash);
      require("../../middleware/rateLimit").reset();
      await Config.updateOne(
        { key: "table_presentation" },
        { $set: { value: { tables: { "admin.local-backups": { mode: "page", pageSize: 10, exportPage: true } } } } }
      );
      const exportPage = await browser.newPage();
      try {
        const pages = [];
        exportPage.on("request", req => {
          const url = new URL(req.url());
          if (url.pathname === "/api/admin/backups") pages.push(url.searchParams.get("page"));
        });
        await exportPage.setCookie(...(await sessionCookies(base, session.token)));
        await exportPage.goto(base + "/admin?tab=backups", { waitUntil: "networkidle0" });
        const footer = '[data-table-id="admin.local-backups"]';
        await exportPage.click(footer + ' [data-table-page="last"]');
        await exportPage.waitForFunction(() => document.querySelectorAll("[data-backup-item]").length === 7);
        assert.deepEqual(pages, ["1", "3"]);
        await exportPage.evaluate(() => {
          const original = URL.createObjectURL.bind(URL);
          URL.createObjectURL = blob => {
            if (blob.type.includes("csv")) void blob.text().then(text => (window.dtBackupCsv = text));
            return original(blob);
          };
        });
        await exportPage.click(footer + " .buttons-csv");
        await exportPage.waitForFunction(() => typeof window.dtBackupCsv === "string");
        const csv = await exportPage.evaluate(() => window.dtBackupCsv);
        assert.ok(csv.includes(ids[20]));
        assert.ok(!csv.includes(ids[0]));
        assert.equal(csv.trim().split("\n").length, 8);
      } finally {
        await exportPage.close();
      }

      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 960 });
      await page.setCookie(...(await sessionCookies(base, session.token)));
      await page.goto(base + "/admin?tab=backups", { waitUntil: "networkidle0" });
      const localRows = () => page.$$eval("[data-backup-item]", els => els.map(el => el.dataset.backupItem));
      const filter = "[data-backup-filters]";
      const tab = async key => {
        const selector = '[data-backup-tab="' + key + '"]';
        await page.$eval(selector, el => el.scrollIntoView({ block: "center" }));
        await page.click(selector);
      };
      const localRead = action =>
        Promise.all([
          page.waitForResponse(
            r => new URL(r.url()).pathname === "/api/admin/backups" && r.request().method() === "GET"
          ),
          action()
        ]).then(([response]) => new URL(response.url()).searchParams);
      await page.click('[data-backup-metric="latest"]');
      await page.waitForFunction(() => document.querySelectorAll("[data-backup-item]").length === 1);
      assert.deepEqual(await localRows(), [ids[0]]);
      await page.click("[data-backup-filter-toggle]");
      await page.waitForSelector(filter, { visible: true });
      const recent = await localRead(() => page.click('[data-backup-days="7"]'));
      assert.equal(recent.get("q"), ids[0]);
      assert.equal(Date.parse(recent.get("until")) - Date.parse(recent.get("since")), 6 * 86400000);
      await page.waitForFunction(() => !document.querySelector("[data-backup-item]"));
      const refreshed = await localRead(() => page.click("[data-backup-refresh]"));
      assert.equal(refreshed.get("since"), recent.get("since"));
      assert.equal(refreshed.get("q"), ids[0]);
      const reset = await localRead(() => page.click(filter + ' button[type="reset"]'));
      assert.equal(reset.get("q"), "");
      assert.equal(reset.has("since"), false);
      await page.waitForSelector(rows);
      const libraryFilter = key =>
        page.waitForResponse(r => {
          const url = new URL(r.url());
          return url.pathname === "/api/admin/backups/library" && url.searchParams.get("status") === key;
        });
      await Promise.all([libraryFilter("pinned"), page.click('[data-backup-shortcut="pinned"]')]);
      await page.waitForSelector('[data-backup-pane="library"].active');
      assert.equal(await page.$eval("[data-library-filters] [name=status]", el => el.value), "pinned");
      await tab("local");
      await Promise.all([libraryFilter("unverified"), page.click('[data-backup-shortcut="unverified"]')]);
      const chosen = "[data-library-backup] input";
      await page.waitForSelector(chosen, { visible: true });
      await page.$eval(chosen, el => el.scrollIntoView({ block: "center" }));
      await page.click(chosen);
      await tab("local");
      await page.waitForFunction(() => App.socket?.connected);
      const annotation = await client.request("/api/admin/backups/library/annotation", "POST", {
        kind: "local",
        store: "local",
        id: ids.at(-1),
        name: "",
        note: "Concurrent edit",
        tags: [],
        pinned: true
      });
      assert.equal(annotation.status, 200);
      await page.waitForFunction(
        () => document.querySelector('[data-backup-shortcut="pinned"] span')?.textContent === "1"
      );
      await page.click('[data-backup-metric="disk"]');
      await page.waitForSelector("[data-library-updates]", { visible: true });
      await page.waitForSelector("[data-library-capacity][open]", { visible: true });
      assert.equal(await page.$$eval(chosen + ":checked", nodes => nodes.length), 1);
      await tab("recovery");
      await page.focus('[data-backup-tab="recovery"]');
      await page.keyboard.press("ArrowRight");
      await page.waitForSelector('[data-backup-tab="drill"][aria-selected=true]');
      const previousDrill = await page.waitForSelector("[data-backup-dr]");
      const upload = await page.waitForSelector("[data-backup-upload]");
      await page.click('[data-backup-tab="drill"]');
      const drillResponse = page.waitForResponse(
        response =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === "/api/admin/backups/disaster-recovery/drill"
      );
      await click(page, "[data-backup-dr] .dropdown-item", "frontend.system.run_local_restore_drill");
      assert.equal((await drillResponse).status(), 200, "the local drill request must succeed");
      // Only drill metrics should remount. Keep the same Dropzone and selected file alive.
      await page.waitForFunction(previous => !previous.isConnected, {}, previousDrill);
      await previousDrill.dispose();
      await page.waitForSelector("[data-backup-dr]", { visible: true });
      assert.ok(await upload.evaluate(node => node.isConnected && !!node.dropzone));
      await upload.dispose();
      await page.click('[data-backup-tab="local"]');
      assert.equal(drills, 1);
      const first = '[data-backup-item="' + ids[0] + '"] .dropdown-item';
      await page.waitForSelector('[data-backup-item="' + ids[0] + '"]');
      await page.evaluate(() => {
        App.prompt = async () => null;
        App.alert = async () => {};
        App.confirm = async () => false;
      });
      await click(page, first, "admin.inspect");
      await page.waitForSelector(".app-editor-modal.show");
      const backupDetails = await page.$eval(".app-editor-modal.show", el => el.textContent);
      assert.match(backupDetails, /fixture_collection/);
      assert.ok(backupDetails.includes(ids[0]));
      await page.keyboard.press("Escape");
      await page.waitForSelector(".app-editor-modal", { hidden: true });
      const archiveAction = "frontend.trash.local_backup_move";
      const second = '[data-backup-item="' + ids[1] + '"] .dropdown-item';
      const protection = '[data-backup-item="' + ids[1] + '"] [data-local-backup-protection]';
      await page.waitForSelector(protection);
      const protectionKey = "frontend.trash.local_backup_replacement_unverified";
      const protectionLabel = await page.evaluate(key => App.t(key), protectionKey);
      assert.notEqual(protectionLabel, protectionKey);
      assert.equal(await page.$eval(protection, el => el.textContent), protectionLabel);
      const verifiedResponse = page.waitForResponse(response => {
        return (
          response.request().method() === "POST" &&
          new URL(response.url()).pathname === "/api/admin/backups/" + ids[0] + "/verify"
        );
      });
      await click(page, second, "frontend.trash.local_backup_verify_replacement");
      assert.equal((await verifiedResponse).status(), 200);
      await page.waitForFunction(
        (selector, key) => [...document.querySelectorAll(selector)].some(el => el.textContent === App.t(key)),
        {},
        second,
        archiveAction
      );
      await click(page, second, archiveAction);
      assert.ok(await fs.stat(path.join(backup.BACKUP_ROOT, ids[1])));
      await page.evaluate(() => {
        App.confirm = async () => true;
        App.ensureRecentAuth = async () => true;
      });
      assert.equal((await client.request("/api/admin/backups/" + ids[0], "DELETE", {})).status, 409);
      let enterRecovery, releaseRecovery;
      const recoveryEntered = new Promise(resolve => (enterRecovery = resolve));
      const recoveryHold = new Promise(resolve => (releaseRecovery = resolve));
      const concurrentRecovery = require("../../services/operationLock").run("recovery", async () => {
        enterRecovery();
        await recoveryHold;
      });
      try {
        await Promise.race([recoveryEntered, concurrentRecovery]);
        assert.equal((await client.request("/api/admin/backups/" + ids[1], "DELETE", {})).status, 409);
        assert.ok(await fs.stat(path.join(backup.BACKUP_ROOT, ids[1])));
      } finally {
        releaseRecovery();
        await concurrentRecovery;
      }
      const openTrash = "[data-local-backup-trash][open]";
      const restoreButton = openTrash + " [data-local-backup-restore]";
      const emptyTrash = page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === "/api/admin/backups/trash" && response.request().method() === "GET";
      });
      await page.evaluate(() => document.querySelector("[data-local-backup-trash] summary").click());
      assert.deepEqual((await (await emptyTrash).json()).data.items, []);
      const inspections = inspect.mock.callCount();
      const verifications = verify.mock.callCount();
      await click(page, second, archiveAction);
      await page.waitForFunction(
        id =>
          !!document.querySelector("[data-backup-items] tr") &&
          !document.querySelector('[data-backup-item="' + id + '"]'),
        {},
        ids[1]
      );
      await page.waitForSelector(restoreButton, { visible: true });
      assert.equal(inspect.mock.callCount(), inspections);
      assert.equal(verify.mock.callCount(), verifications);
      assert.equal(
        await fs.readFile(path.join(backup.BACKUP_ROOT, ids[0], "payload.txt"), "utf8"),
        "UI3_BACKUP_FIXTURE"
      );
      const archived = (await client.request("/api/admin/backups/trash")).payload.data.items;
      assert.equal(archived.length, 1);
      assert.equal(archived[0].id, ids[1]);
      const restoreResponse = page.waitForResponse(response => {
        const url = new URL(response.url());
        return (
          response.request().method() === "POST" &&
          url.pathname.startsWith("/api/admin/backups/trash/") &&
          url.pathname.endsWith("/restore")
        );
      });
      const undo = await page.waitForSelector("[data-local-backup-undo]", { visible: true });
      await undo.evaluate(el => el.click());
      assert.equal((await restoreResponse).status(), 200, "the trash restore request must succeed");
      try {
        await page.waitForSelector('[data-backup-item="' + ids[1] + '"]');
      } catch (error) {
        // Diagnose a stale render separately from a failed restore, without
        // retrying or accepting an absent row as success.
        const rows = await page.$$eval("[data-backup-item]", elements =>
          elements.map(element => element.dataset.backupItem)
        );
        const inventory = await client.request("/api/admin/backups?limit=10");
        const trash = await client.request("/api/admin/backups/trash");
        throw new Error(
          "restored backup row missing: " +
            JSON.stringify({
              rows,
              inventoryStatus: inventory.status,
              inventory: inventory.payload?.data?.items?.map(item => item.id),
              trashStatus: trash.status,
              trash: trash.payload?.data?.items?.map(item => item.id)
            }),
          { cause: error }
        );
      }
      assert.equal(
        await fs.readFile(path.join(backup.BACKUP_ROOT, ids[1], "payload.txt"), "utf8"),
        "UI3_BACKUP_FIXTURE"
      );
      assert.deepEqual((await client.request("/api/admin/backups/trash")).payload.data.items, []);
      // An old quarantined fixture may be purged only with the newest backup verified.
      assert.equal((await client.request("/api/admin/backups/" + ids[5], "DELETE", {})).status, 200);
      const fresh = (await client.request("/api/admin/backups/trash")).payload.data.items[0];
      const purgePath = handle => "/api/admin/backups/trash/" + encodeURIComponent(handle) + "/purge";
      assert.equal(
        (await client.request(purgePath(fresh.handle), "POST", { confirm: "PURGE " + fresh.handle })).status,
        409
      );
      const aged = String(Date.now() - 31 * 86400000) + fresh.handle.slice(13);
      await fs.rename(
        path.join(backup.BACKUP_ROOT, ".backup-trash-" + fresh.handle),
        path.join(backup.BACKUP_ROOT, ".backup-trash-" + aged)
      );
      assert.equal((await client.request(purgePath(aged), "POST", { confirm: "PURGE wrong" })).status, 400);
      replacementVerified = false;
      assert.equal((await client.request(purgePath(aged), "POST", { confirm: "PURGE " + aged })).status, 409);
      replacementVerified = true;
      await page.reload({ waitUntil: "networkidle0" });
      await page.waitForSelector("[data-local-backup-trash] summary");
      await page.evaluate(() => document.querySelector("[data-local-backup-trash] summary").click());
      await page.waitForSelector("[data-local-backup-purge]");
      const preview = await client.request("/api/admin/backups/trash-retention?kind=local");
      assert.equal(preview.status, 200);
      assert.equal(preview.payload.data.scanned, 1);
      assert.equal(preview.payload.data.deleted, 0);
      const previewButton = openTrash + " [data-local-backup-retention-preview]";
      const previewReply = page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === "/api/admin/backups/trash-retention" && url.searchParams.get("kind") === "local";
      });
      await page.$eval(previewButton, el => el.click());
      assert.equal((await previewReply).status(), 200, "the browser retention preview must succeed");
      await page.waitForFunction(() =>
        document.querySelector("[data-local-backup-retention-result]")?.textContent.includes("90")
      );
      assert.ok(await fs.stat(path.join(backup.BACKUP_ROOT, ".backup-trash-" + aged, "payload.txt")));
      await page.evaluate(() => {
        window.purgePromptSeen = false;
        App.confirm = async () => {
          window.purgePromptSeen = true;
          return false;
        };
        App.ensureRecentAuth = async () => true;
      });
      await page.$eval(openTrash + " [data-local-backup-purge]", el => el.click());
      await page.waitForFunction(() => window.purgePromptSeen === true);
      assert.ok(await fs.stat(path.join(backup.BACKUP_ROOT, ".backup-trash-" + aged, "payload.txt")));
      await page.evaluate(() => {
        App.confirm = async () => true;
      });
      const purgeReply = page.waitForResponse(
        response => new URL(response.url()).pathname === purgePath(aged) && response.request().method() === "POST"
      );
      await page.$eval(openTrash + " [data-local-backup-purge]", el => el.click());
      assert.equal((await purgeReply).status(), 200, "the browser purge must succeed after confirmation");
      await page.waitForFunction(() => !document.querySelector("[data-local-backup-purge]"));
      assert.deepEqual((await client.request("/api/admin/backups/trash")).payload.data.items, []);
      assert.equal(
        await fs.readFile(path.join(backup.BACKUP_ROOT, ids[0], "payload.txt"), "utf8"),
        "UI3_BACKUP_FIXTURE"
      );

      // Early purge uses the sensitive Admin policy. Its preview is read-only.
      assert.equal((await client.request("/api/admin/backups/" + ids[6], "DELETE", {})).status, 200);
      const early = (await client.request("/api/admin/backups/trash")).payload.data.items[0];
      const earlyPath = "/api/admin/backups/trash/" + encodeURIComponent(early.handle) + "/early-purge";
      const earlyBody = { confirm: "PURGE EARLY " + early.handle, replacement: ids[0] };
      assert.equal((await client.request(earlyPath, "POST", earlyBody)).status, 403);
      const earlyBatchPath = "/api/admin/backups/trash/early-purge";
      assert.equal(
        (await client.request(earlyBatchPath, "POST", { ...earlyBody, handles: [early.handle] })).status,
        403
      );
      await page.reload({ waitUntil: "networkidle0" });
      await page.waitForSelector("[data-local-backup-trash] summary");
      await page.evaluate(() => document.querySelector("[data-local-backup-trash] summary").click());
      const earlyButton = openTrash + " [data-local-backup-early-purge]";
      await page.waitForSelector(earlyButton);
      await page.evaluate(() => {
        App.confirm = async text => {
          window.earlyPurgePrompt = text;
          return false;
        };
      });
      await page.$eval(earlyButton, el => el.click());
      await page.waitForFunction(() => Boolean(window.earlyPurgePrompt));
      const prompt = await page.evaluate(() => window.earlyPurgePrompt);
      assert.ok(prompt.includes(ids[6]));
      assert.ok(prompt.includes(ids[0]));
      const archivedEarly = path.join(backup.BACKUP_ROOT, ".backup-trash-" + early.handle, "payload.txt");
      assert.ok(await fs.stat(archivedEarly));
      await page.evaluate(() => {
        App.confirm = async () => true;
        App.ensureRecentAuth = async options => {
          window.earlyPurgeUsesPolicy = options.sensitive && !options.force;
          return false;
        };
      });
      await page.$eval(earlyButton, el => el.click());
      await page.waitForFunction(() => window.earlyPurgeUsesPolicy === true);
      assert.ok(await fs.stat(archivedEarly));
      await require("../helpers/admin-action")(session.token);
      await page.evaluate(() => {
        App.ensureRecentAuth = async options => options.sensitive && !options.force;
      });
      const earlyReply = page.waitForResponse(
        response => new URL(response.url()).pathname === earlyPath && response.request().method() === "POST"
      );
      await page.$eval(earlyButton, el => el.click());
      assert.equal((await earlyReply).status(), 200);
      await page.waitForFunction(() => !document.querySelector("[data-local-backup-early-purge]"));
      await assert.rejects(fs.stat(archivedEarly), { code: "ENOENT" });
      assert.ok(await fs.stat(path.join(backup.BACKUP_ROOT, ids[0], "payload.txt")));

      // Selection spans loaded pages. Cancel and double-click must not
      // dispatch extra writes, previews or per-item reauthentication.
      const store = require("../../services/backupTrash").createStore(fixtureRoot);
      for (const id of ids.slice(7, 19)) await store.move(id);
      const trashCalls = [];
      page.on("request", req => {
        const url = new URL(req.url());
        if (url.pathname.startsWith("/api/admin/backups/trash/")) trashCalls.push(url.pathname);
      });
      const more = openTrash + " > button:last-child";
      const checks = openTrash + " [data-backup-trash-check]";
      const bar = openTrash + " [data-backup-trash-selection]";
      await page.$eval(more, el => el.click());
      await page.waitForSelector(checks);
      await page.$eval(bar + " input", el => el.click());
      assert.equal(await page.$$eval(checks + ":checked", els => els.length), 10);
      await page.$eval(more, el => el.click());
      await page.waitForFunction(selector => document.querySelectorAll(selector).length === 12, {}, checks);
      assert.equal(await page.$eval(bar + " input", el => el.indeterminate), true);
      await page.$eval(bar + " input", el => el.click());
      await page.$$eval(checks, els => els[0].click());
      const kept = await page.$eval(checks, el => el.parentNode.textContent.split(" · ")[0]);
      await page.evaluate(() => {
        window.approvals = 0;
        App.confirm = async text => {
          window.batchWarning = text;
          return false;
        };
        App.ensureRecentAuth = async options => {
          window.approvals++;
          return options.sensitive && !options.force;
        };
      });
      await page.$eval(bar + " button", el => el.click());
      await page.waitForFunction(() => window.batchWarning);
      const warning = await page.evaluate(() => window.batchWarning);
      assert.ok(warning.includes(ids[0]) && warning.includes("11") && !warning.includes(kept));
      assert.equal(await page.evaluate(() => window.approvals), 0);
      assert.deepEqual(trashCalls, []);
      const before = [inspect.mock.callCount(), verify.mock.callCount()];
      const batchResponse = page.waitForResponse(res => new URL(res.url()).pathname === earlyBatchPath);
      await page.$eval(bar + " button", el => {
        App.confirm = async () => true;
        el.click();
        el.click();
      });
      const batchStatus = (await batchResponse).status();
      assert.ok([200, 202].includes(batchStatus));
      await page.waitForFunction(selector => document.querySelectorAll(selector).length === 1, {}, checks);
      assert.deepEqual(
        trashCalls.filter(route => route === earlyBatchPath),
        [earlyBatchPath]
      );
      assert.ok(trashCalls.every(route => route === earlyBatchPath || route === "/api/admin/backups/trash/"));
      assert.equal(await page.evaluate(() => window.approvals), 1);
      assert.deepEqual([inspect.mock.callCount(), verify.mock.callCount()], before);
      assert.deepEqual(
        (await store.list()).items.map(row => row.id),
        [kept]
      );
      assert.equal(await page.$eval(bar + " button", el => el.disabled), true);

      // The R2 list only offers mature rows and sends the exact scope and deletion IDs.
      const remote = ids.slice(20, 23).map((id, index) => ({
        id,
        deletedAt: new Date().toISOString(),
        scope: "f".repeat(64),
        deletion: require("node:crypto").randomUUID(),
        purgeAllowed: index !== 0
      }));
      await page.evaluate(async items => {
        const panel = document.createElement("div");
        panel.id = "fixture-r2";
        document.body.append(panel);
        window.r2Writes = [];
        App.ensureRecentAuth = async options => !options.sensitive;
        await window.renderOffsiteSettings(panel, false, {
          hasGrant: () => true,
          request: async (url, options) => {
            if (url.endsWith("/settings")) return { data: { provider: "cloudflare-r2" } };
            if (url.includes("/trash?")) return { data: { items, nextCursor: null } };
            window.r2Writes.push({ url, body: options.body });
            return { data: { items: options.body.items.map(item => ({ id: item.id, status: "purged" })) } };
          }
        });
        panel.querySelector("details").open = true;
      }, remote);
      await click(page, "#fixture-r2 .dropdown-item", "frontend.trash.r2_trash");
      const r2Bar = "#fixture-r2 [data-backup-trash-selection]";
      await page.waitForSelector(r2Bar);
      assert.equal(await page.$$eval("#fixture-r2 [data-backup-trash-check]", els => els.length), 2);
      await page.$eval(r2Bar + " input", el => el.click());
      await page.$eval(r2Bar + " button", el => el.click());
      await page.waitForFunction(() => window.r2Writes.length);
      const selected = remote.slice(1).map(({ id, deletion, scope }) => ({ id, deletion, scope }));
      assert.deepEqual(await page.evaluate(() => window.r2Writes), [
        {
          url: "/api/admin/backups/offsite/trash/purge",
          body: {
            background: true,
            items: selected,
            confirm: "PURGE " + selected.map(row => row.id + " " + row.deletion).join(" ")
          }
        }
      ]);
      assert.equal(await page.$$eval("#fixture-r2 [data-backup-trash-check]", els => els.length), 0);

      await page.close();
      for (const user of [reader, outsider]) {
        require("../../middleware/rateLimit").reset();
        const auth = await services.auth.createSession(user, { get: () => "UI3 backup ACL", ip: "127.0.0.1" });
        const client = await httpClient(base, auth.token);
        const paths = [
          ["/api/admin/backups?limit=10", "GET"],
          ["/api/admin/backups/" + ids[1] + "/download", "GET"],
          ["/api/admin/backups", "POST"],
          ["/api/admin/backups/" + ids[1], "DELETE"],
          ["/api/admin/backups/" + ids[1] + "/restore", "POST"],
          ["/api/admin/backups/disaster-recovery/drill", "POST"],
          ["/api/admin/backups/offsite/settings", "PUT"]
        ];
        assert.equal((await client.request("/api/admin/backups/trash-retention?kind=local")).status, 403);
        for (const url of ["/api/admin/backups/trash/purge", earlyBatchPath, "/api/admin/backups/offsite/trash/purge"])
          assert.equal((await client.request(url, "POST", {})).status, 403);
        const statuses = [];
        for (const [url, method] of paths)
          statuses.push((await client.request(url, method, method === "GET" ? undefined : {})).status);
        assert.deepEqual(
          statuses,
          user === reader ? [200, 403, 403, 403, 403, 403, 403] : [403, 403, 403, 403, 403, 403, 403]
        );
        if (user === reader) {
          const page = await browser.newPage();
          await page.setViewport({ width: 320, height: 844 });
          await page.setCookie(...(await sessionCookies(base, auth.token)));
          await page.goto(base + "/admin?tab=backups", { waitUntil: "networkidle0" });
          await page.waitForSelector("#offsite-enabled");
          assert.equal(await page.$$eval("[data-backup-toolbar] button", els => els.length), 1);
          assert.equal(await page.$('[data-backup-tab="trash"]'), null);
          assert.equal(await page.$("[data-backup-prune]"), null);
          assert.equal(await page.$$eval("[data-backup-dr] .dropdown", els => els.length), 0);
          assert.equal(
            await page.$$eval("[data-backup-item] .dropdown-item", els =>
              els.every(el => el.textContent === App.t("admin.inspect"))
            ),
            true
          );
          assert.equal(
            await page.$$eval("[data-backup-item] button", els =>
              els.some(el => el.textContent === App.t("addons.public_note_download"))
            ),
            false
          );
          assert.equal(await page.$$eval('input[id^="offsite-"]', els => els.every(el => el.disabled)), true);
          await page.close();
        }
      }
      assert.deepEqual(errors, []);
    } finally {
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      for (const id of recoveryIds)
        await fs.rm(path.join(require("../../services/backupControl").root(), "jobs", id + ".json"), { force: true });
      for (const id of ids) await fs.rm(path.join(backup.BACKUP_ROOT, id), { recursive: true, force: true });
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
