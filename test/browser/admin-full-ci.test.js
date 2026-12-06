const { httpClient, sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { generateKeyPairSync } = require("node:crypto");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Audit = require("../../models/AuditLog");
const services = require("../../services");
const { sign } = require("../../scripts/ci-coordinator-export.cjs");
test(
  "Admin Full CI cold lazy load dispatches once through authenticated API and shows realtime steps/logs",
  { timeout: 90000 },
  async t => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_admin_full_ci_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const updater = services.systemUpdates;
    const original = {
      status: updater.status,
      subscribe: updater.subscribe,
      ciTrigger: updater.ciTrigger,
      ciStatus: updater.ciStatus
    };
    const oldUrl = process.env.APP_URL;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-browser-coordinator-"));
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const snapshotFile = path.join(dir, "coordinator.json");
    const keyFile = path.join(dir, "coordinator.pub");
    const coordinatorEnv = {
      CI_COORDINATOR_OBSERVE: "true",
      CI_COORDINATOR_SNAPSHOT: snapshotFile,
      CI_COORDINATOR_PUBLIC_KEY: keyFile
    };
    const saved = Object.fromEntries(Object.keys(coordinatorEnv).map(key => [key, process.env[key]]));
    t.after(() => {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      fs.rmSync(dir, { recursive: true, force: true });
    });
    Object.assign(process.env, coordinatorEnv);
    fs.writeFileSync(keyFile, publicKey.export({ type: "spki", format: "pem" }), { mode: 0o600 });
    const desired = {
      available: true,
      repository: "quangit-fixture/public-source",
      repositoryId: 1414460988,
      ownerId: 123,
      ownerType: "Organization",
      visibility: "public",
      appId: "234",
      installationId: "345",
      appRevision: 6,
      sourceRevision: 31,
      configDigest: "e".repeat(64)
    };
    t.mock.method(require("../../services/githubAppConfig"), "read", async () => ({
      revision: desired.appRevision,
      observerDesired: desired
    }));
    const runtimeSha = "f".repeat(40);
    const writeSnapshot = (age, { tampered = false, sourceRevision = desired.sourceRevision } = {}) => {
      const observedAt = Math.floor(Date.now() / 1000) - age;
      const body = {
        schema: 2,
        repositoryId: desired.repositoryId,
        context: { ...desired, sourceRevision, verifiedAt: observedAt },
        source: "quangit-ci-coordinator",
        observedAt,
        receiver: "active",
        scheduler: {
          status: "ok",
          attemptedAt: observedAt - 1,
          finishedAt: observedAt,
          lastSuccessAt: observedAt,
          stage: "complete",
          reasonCode: null,
          retryAt: null,
          runtimeSha,
          remaining: 0,
          quarantined: 0,
          historical: 0
        },
        schedulerUnit: { active: "inactive", sub: "dead", result: "success", exit: 0 },
        timer: { active: "active", sub: "waiting", fileState: "enabled" },
        receipts: null
      };
      const envelope = sign(body, privateKey.export({ type: "pkcs8", format: "pem" }));
      if (tampered)
        envelope.payload = Buffer.from(JSON.stringify({ ...body, receiver: "inactive" })).toString("base64");
      fs.writeFileSync(snapshotFile, JSON.stringify(envelope), { mode: 0o600 });
    };
    let browser,
      calls = 0;
    const sha = "a".repeat(40);
    let state;
    updater.status = async () => state;
    updater.subscribe = async () => state;
    updater.ciStatus = async () => ({ fullCi: state.fullCi });
    updater.ciTrigger = async () => {
      calls++;
      state.fullCi = { available: true, sha, runId: 12, attempt: 1, status: "requested" };
      return { started: true, fullCi: state.fullCi };
    };
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_url: base,
        site_language: "vi"
      });
      const user = await User.create({
        name: "CI owner",
        username: "ci_owner",
        email: "ci@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const limitedAdmin = await User.create({
        name: "Fixture support",
        username: "fixture_support",
        email: "fixture-support@example.invalid",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["users.read"] },
        settings: { loginAlerts: false }
      });
      assert.equal(require("../../services/adminPermissions").any(limitedAdmin), true);
      const limited = await services.auth.createSession(limitedAdmin, {
        get: () => "CI browser fixture",
        ip: "127.0.0.1"
      });
      const limitedClient = await httpClient(base, limited.token);
      assert.equal((await limitedClient.request("/api/admin/system/updates/ci/coordinator")).status, 403);
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      for (const lang of ["vi", "en"])
        for (const width of [390, 1280]) {
          require("../../middleware/rateLimit").reset();
          state = {
            available: true,
            current: { sha },
            latest: { sha },
            history: [],
            changes: [],
            versions: [],
            fullCi: { available: true, sha, status: "not_run" }
          };
          const context = await browser.createBrowserContext();
          const page = modalEditorInteractions(await context.newPage());
          const errors = [];
          page.on("pageerror", e => errors.push(e.message));
          await page.setViewport({ width, height: 844 });
          const session = await services.auth.createSession(user, { get: () => "CI browser fixture", ip: "127.0.0.1" });
          await page.setCookie(...(await sessionCookies(base, session.token)), {
            name: "lang",
            value: lang,
            url: base
          });
          const waitForCoordinator = () =>
            page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/updates/ci/coordinator"));
          writeSnapshot(0);
          const [initialObservation] = await Promise.all([
            waitForCoordinator(),
            page.goto(base + "/admin?tab=updates", { waitUntil: "domcontentloaded" })
          ]);
          assert.equal((await initialObservation.json()).data.available, true);
          assert.equal(await page.$("[data-ci-jobs]"), null, "Full CI belongs to the GitHub page");
          const coordinatorStatus = "[data-ci-coordinator-status]";
          await page.waitForSelector(coordinatorStatus);
          await page.waitForFunction(
            selector => !document.querySelector(selector).closest("section").querySelector("details").hidden,
            {},
            coordinatorStatus
          );
          assert.equal(
            await page.evaluate(() => {
              const details = document
                .querySelector("[data-ci-coordinator-status]")
                .closest("section")
                .querySelector("details");
              return details.open;
            }),
            false
          );
          const observe = async (age, expected, options = {}) => {
            writeSnapshot(age, options);
            const [response] = await Promise.all([
              waitForCoordinator(),
              page.$eval(coordinatorStatus, el => el.closest("section").querySelector("button").click())
            ]);
            assert.equal(response.request().method(), "GET");
            assert.equal(response.status(), 200);
            assert.equal(response.headers()["cache-control"], "no-store");
            await page.waitForFunction(
              (selector, text, diagnostics) => {
                const status = document.querySelector(selector);
                return (
                  diagnostics ? status.closest("section").querySelector("details") : status
                )?.textContent.includes(text);
              },
              {},
              coordinatorStatus,
              expected,
              options.diagnostics === true
            );
            return (await response.json()).data;
          };
          await page.$eval(coordinatorStatus, el => el.closest("section").querySelector("summary").click());
          assert.equal(
            await page.$eval(coordinatorStatus, el => el.closest("section").querySelector("details").open),
            true
          );
          const fresh = await observe(0, runtimeSha, { diagnostics: true });
          assert.equal(fresh.authority, "observation_only");
          assert.equal(fresh.runtimeVerified, false);
          assert.equal(fresh.billingVerified, false);
          assert.equal(fresh.schedulerWaiting, true);
          const mismatched = await observe(
            0,
            lang === "vi"
              ? "Quangpro chưa xác nhận cấu hình đang áp dụng."
              : "Quangpro has yet to confirm the applied configuration.",
            { sourceRevision: desired.sourceRevision - 1 }
          );
          assert.equal(mismatched.reason, "observer_sync_pending");
          assert.equal(mismatched.context, undefined);
          const stale = await observe(
            301,
            lang === "vi" ? "Snapshot điều phối đã hết hạn." : "Coordinator snapshot expired."
          );
          assert.equal(stale.reason, "stale");
          const untrusted = await observe(
            0,
            lang === "vi"
              ? "Không có snapshot điều phối đáng tin cậy."
              : "No trusted coordinator snapshot is available.",
            { tampered: true }
          );
          assert.equal(untrusted.reason, "unavailable_or_invalid");
          assert.equal(
            await page.$eval(
              coordinatorStatus,
              (el, sha) => {
                const details = el.closest("section").querySelector("details");
                return details.hidden && !details.textContent.includes(sha);
              },
              runtimeSha
            ),
            true
          );
          await page.goto(base + "/admin?tab=core&coreTab=githubCenter", { waitUntil: "domcontentloaded" });
          await page.waitForFunction(() => App.socket?.connected && document.querySelector("[data-ci-jobs]"));
          assert.equal(
            await page.evaluate(() => typeof window.ensureRecentAdminAuth),
            "undefined",
            "the GitHub tab loads operation helpers when needed"
          );
          const before = calls;
          await page.waitForFunction(() => {
            const text = App.t("frontend.admin_updates.run_full_ci");
            const button = [...document.querySelectorAll("button")].find(b => b.textContent === text);
            if (!button || button.disabled) return false;
            button.click();
            button.click();
            return true;
          });
          await page.waitForFunction(() => document.querySelector("[data-ci-live]")?.textContent);
          const deadline = Date.now() + 10000;
          while (calls === before && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
          assert.equal(calls, before + 1);
          assert.equal(await Audit.countDocuments({ action: "system.full_ci_request_confirmed" }), calls);
          const progress = {
            available: true,
            sha,
            runId: 12,
            attempt: 1,
            status: "in_progress",
            jobs: [
              {
                id: 100,
                name: "Full regression checks",
                steps: [
                  { number: 1, name: "Install dependencies", status: "completed", conclusion: "success" },
                  { number: 2, name: "Run full checks", status: "in_progress" }
                ]
              }
            ],
            live: { checks: "ok 1 - <img src=x onerror=window.injected=true>", receivedAt: new Date().toISOString() }
          };
          services.realtime.emitLocalAdmins("system:updates:meta", { fullCi: progress });
          await page.waitForFunction(() => document.querySelector("[data-ci-log]")?.textContent.includes("ok 1"));
          assert.equal(await page.$("[data-ci-log] img"), null);
          assert(
            await page.evaluate(() =>
              document
                .querySelector("[data-ci-jobs]")
                .textContent.includes(App.t("frontend.admin_updates.phase_checks"))
            )
          );
          assert.doesNotMatch(await page.$eval("[data-ci-jobs]", el => el.textContent), /\[object HTML/);
          assert.equal(await page.evaluate(() => window.injected), undefined);
          const row = await page.$("[data-ci-jobs] > div");
          services.realtime.emitLocalAdmins("system:updates:meta", {
            fullCi: { ...progress, live: { checks: "ok 1\nok 2", receivedAt: new Date().toISOString() } }
          });
          await page.waitForFunction(() => document.querySelector("[data-ci-log]")?.textContent.includes("ok 2"));
          assert(await row.evaluate(el => el.isConnected), "job rows persist across updates");
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          assert.deepEqual(errors, []);
          await context.close();
        }
    } finally {
      await browser?.close();
      Object.assign(updater, original);
      updater.close();
      services.realtime.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
