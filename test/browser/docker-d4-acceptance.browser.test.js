"use strict";
const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Job = require("../../models/DockerBuildJob");
const services = require("../../services");
const updater = services.systemUpdates;
const containerId = "f".repeat(64);
const oldImage = "sha256:" + "d".repeat(64);
const sourceSha = "c".repeat(40);
const releaseSha = "a".repeat(40);
const host = "docker-sandbox-browser";
const screenshotDir = path.join(__dirname, "../../test-results");
const target = {
  containerId,
  name: "qa-worker",
  image: "quangit-qa-worker:test",
  state: "running",
  health: "healthy",
  uptimeSeconds: 120,
  ports: "",
  project: "d4-sandbox",
  service: "worker",
  group: "compose"
};

test(
  "real Chromium: Docker D4 Metronic UI, permission, vi/en, cancel/confirm, log XSS, socket reconnect",
  { timeout: 180000 },
  async () => {
    const mongoUri = process.env.UI3_DOCKER_MONGO_URI || process.env.MONGO_URI || "";
    assert.match(mongoUri, /^mongodb:\/\/127\.0\.0\.1:(?:27017|37069)\/app_ci$/);
    const originalEnv = { APP_URL: process.env.APP_URL, RELEASE_SHA: process.env.RELEASE_SHA };
    const original = { available: updater.available, run: updater.run };
    process.env.RELEASE_SHA = releaseSha;
    let server, browser;
    let previewCount = 0,
      startCount = 0,
      approvalCount = 0,
      lastJobId = "",
      hostStatus = "queued";
    const failures = [];
    try {
      await mongoose.connect(mongoUri, { dbName: "app_ci_docker_d4_browser_acceptance" });
      await mongoose.connection.dropDatabase();
      updater.available = async () => true;
      updater.run = async command => {
        if (command === "docker-inventory 0") {
          return {
            status: "online",
            host,
            offset: 0,
            total: 1,
            nextOffset: null,
            collectedAt: new Date().toISOString(),
            containers: [target]
          };
        }
        if (command.startsWith("docker-build-approval ")) {
          approvalCount++;
          const args = command.split(" ");
          return {
            status: args.at(-1) === "grant" ? "approved" : "revoked",
            host,
            project: args[1],
            service: args[2],
            mode: args[3]
          };
        }
        if (command.startsWith("docker-build-preview ")) {
          previewCount++;
          return {
            host,
            project: "d4-sandbox",
            service: "worker",
            mode: command.split(" ").at(-1),
            sourceSha,
            imageRef: "quangit-qa-worker:test",
            beforeImage: oldImage,
            beforeContainer: containerId,
            rollbackEligible: true,
            checkedAt: new Date().toISOString(),
            impact: "service_recreated"
          };
        }
        if (command.startsWith("docker-build-start ")) {
          startCount++;
          lastJobId = command.split(" ")[1];
          return { jobId: lastJobId, status: "queued", code: "accepted" };
        }
        if (command.startsWith("docker-build-status ")) {
          const jobId = command.split(" ")[1];
          return {
            jobId,
            project: "d4-sandbox",
            service: "worker",
            mode: "update",
            sourceSha,
            status: hostStatus,
            code: hostStatus === "succeeded" ? "service_updated_healthy" : "building",
            beforeImage: oldImage,
            afterImage: "sha256:" + "e".repeat(64),
            logTail: "TOKEN=secret-browser-test\n<img src=x onerror=alert(1)>\nD4 browser proof"
          };
        }
        if (command.startsWith("docker-detail "))
          return {
            containerId,
            imageId: oldImage,
            restartCount: 0,
            cpuPercent: 0.1,
            memoryBytes: 1024,
            memoryLimitBytes: 1048576,
            collectedAt: new Date().toISOString()
          };
        if (command.startsWith("docker-logs "))
          return {
            containerId,
            status: "online",
            collectedAt: new Date().toISOString(),
            truncated: false,
            lines: [
              '2026-10-15T04:29:37.167Z {"time":"2026-10-15T04:29:37.167Z","level":"info","message":"cache.initialized","driver":"redis","redis":"up","fallback":false}',
              '2026-10-15T04:29:38.167Z {"time":"2026-10-15T04:29:38.167Z","level":"error","message":"cache.failed","redis":"unknown"}',
              '2026-10-15T04:29:39.167Z {"time":"2026-10-15T04:29:39.167Z","level":"info","message":"realtime.socket_enabled","cluster":"up"}',
              '2026-10-15T04:29:40.167Z {"time":"2026-10-15T04:29:40.167Z","level":"info","message":"server.started","port":3000}',
              "2026-10-15T04:29:39.167Z <img src=x onerror=window.d4BrowserInjection++>"
            ]
          };
        throw new Error("unexpected_host_command:" + command);
      };
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_language: "vi",
        site_url: base,
        site_theme: "light"
      });
      const admin = await User.create({
        name: "D4 QA Admin",
        username: "d4_qa_admin",
        email: "d4@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      services.realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      for (const [lang, width, theme] of [
        ["vi", 1280, "light"],
        ["en", 390, "dark"]
      ]) {
        hostStatus = "queued";
        require("../../middleware/rateLimit").reset();
        const context = await browser.createBrowserContext();
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", err => errors.push(err.message));
        await page.setViewport({ width, height: 844, isMobile: width < 500, hasTouch: width < 500 });
        await page.evaluateOnNewDocument(selected => {
          localStorage.setItem("data-bs-theme", selected);
          window.d4BrowserInjection = 0;
        }, theme);
        const session = await services.auth.createSession(admin, {
          get: () => "D4 browser acceptance",
          ip: "127.0.0.1"
        });
        await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: lang, url: base });
        await page.goto(base + "/admin?tab=docker", { waitUntil: "domcontentloaded" });
        await page.waitForFunction(
          () =>
            App.socket?.connected &&
            typeof window.renderDockerBuild === "function" &&
            [...document.querySelectorAll("h3")].some(el => el.textContent === App.t("docker_build.history")) &&
            [...document.querySelectorAll("tbody tr")].some(el => el.textContent.includes("qa-worker"))
        );
        assert.equal(await page.evaluate(() => document.documentElement.lang), lang);
        const text = await page.evaluate(() => ({
          title: App.t("docker_build.history"),
          build: App.t("docker_build.build"),
          update: App.t("docker_build.update"),
          rootText: document.body.textContent
        }));
        assert(text.rootText.includes(text.title));
        assert(text.rootText.includes("qa-worker"));
        const nameMenu = await page.$("tbody tr .dropdown-menu");
        assert(nameMenu);
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          true,
          "Docker admin page must fit viewport without horizontal clipping"
        );

        // Real managed approvals: cancellation never reaches the host; grant/revoke use audit + recent auth.
        const approvalsBefore = approvalCount;
        await page.locator("tbody tr .dropdown-toggle").click();
        await page.evaluate(() => {
          const label = App.t("docker_build.approve_build");
          [...document.querySelectorAll("tbody tr .dropdown-item")].find(el => el.textContent === label).click();
        });
        await page.waitForSelector(".swal2-popup", { visible: true });
        await page.locator(".swal2-cancel").click();
        await page.waitForFunction(() => !Swal.isVisible());
        assert.equal(approvalCount, approvalsBefore, "cancel must not grant Build authority");

        await page.evaluate(() => {
          App.ensureRecentAuth = async () => true;
        });
        await page.locator("tbody tr .dropdown-toggle").click();
        await page.evaluate(() => {
          const label = App.t("docker_build.approve_build");
          [...document.querySelectorAll("tbody tr .dropdown-item")].find(el => el.textContent === label).click();
        });
        await page.waitForSelector(".swal2-popup", { visible: true });
        await page.locator(".swal2-confirm").click();
        await page.waitForFunction(
          () => document.querySelector('[data-docker-build-hint="1"]')?.textContent === App.t("docker_build.approved")
        );
        const grantedDeadline = Date.now() + 10000;
        while (approvalCount < approvalsBefore + 1 && Date.now() < grantedDeadline)
          await new Promise(resolve => setTimeout(resolve, 30));
        assert.equal(approvalCount, approvalsBefore + 1, "approved exactly once");
        // Revoke also requires a separate confirmation.
        await page.locator("tbody tr .dropdown-toggle").click();
        await page.evaluate(() => {
          const label = App.t("docker_build.revoke_build");
          [...document.querySelectorAll("tbody tr .dropdown-item")].find(el => el.textContent === label).click();
        });
        await page.waitForSelector(".swal2-popup", { visible: true });
        await page.locator(".swal2-confirm").click();
        await page.waitForFunction(
          () => document.querySelector('[data-docker-build-hint="1"]')?.textContent === App.t("docker_build.revoked")
        );
        const revokedDeadline = Date.now() + 10000;
        while (approvalCount < approvalsBefore + 2 && Date.now() < revokedDeadline)
          await new Promise(resolve => setTimeout(resolve, 30));
        assert.equal(approvalCount, approvalsBefore + 2, "revoked exactly once");

        // Real Docker log pane must show the shared Metronic formatter and preserve raw toggle.
        await page.locator("tbody tr .dropdown-toggle").click();
        await page.evaluate(() => {
          [...document.querySelectorAll("tbody tr .dropdown-item")]
            .find(el => el.textContent === App.t("docker_observe.logs"))
            .click();
        });
        await page.waitForFunction(() =>
          document.querySelector('[data-docker-log="1"]')?.textContent.includes(App.t("log_format.cache_initialized"))
        );
        const prettyLog = await page.$eval('[data-docker-log="1"]', el => el.textContent);
        assert(prettyLog.includes("04:29:37 15/10/2026"));
        assert(prettyLog.includes(lang === "vi" ? "Hệ thống Cache đã khởi tạo" : "Cache system initialized"));
        assert(
          prettyLog.includes(
            lang === "vi" ? "Kết nối thời gian thực đã được kích hoạt" : "Realtime connections enabled"
          )
        );
        assert(prettyLog.includes(lang === "vi" ? "Máy chủ ứng dụng đã khởi động" : "Application server started"));
        assert.equal(await page.$('[data-docker-log="1"] img'), null);
        assert.equal(
          await page.$eval('[data-docker-log="1"]', el => el.querySelectorAll(".text-info").length > 0),
          true
        );
        assert.equal(
          await page.$eval('[data-docker-log="1"]', el => el.querySelectorAll(".text-danger").length > 0),
          true
        );
        await page.evaluate(() => {
          [...document.querySelectorAll("button")].find(el => el.textContent === App.t("log_format.view_raw")).click();
        });
        await page.waitForFunction(() =>
          document.querySelector('[data-docker-log="1"]')?.textContent.includes("cache.initialized")
        );
        await page.evaluate(() => {
          [...document.querySelectorAll("button")]
            .find(el => el.textContent === App.t("log_format.view_formatted"))
            .click();
        });
        await page.waitForFunction(() =>
          document.querySelector('[data-docker-log="1"]')?.textContent.includes(App.t("log_format.cache_failed"))
        );

        const startsBefore = startCount;
        // Open actual Bootstrap dropdown and cancel an actual SweetAlert modal.
        await page.locator("tbody tr .dropdown-toggle").click();
        await page.evaluate(() => {
          const update = App.t("docker_build.update");
          const btn = [...document.querySelectorAll("tbody tr .dropdown-item")].find(el => el.textContent === update);
          if (!btn) throw Error("missing_D4_update_action");
          btn.click();
        });
        await page.waitForSelector(".swal2-popup", { visible: true });
        const modal = await page.$eval(".swal2-popup", el => el.textContent);
        assert(modal.includes("d4-sandbox") && modal.includes("worker"));
        await page.locator(".swal2-cancel").click();
        await page.waitForFunction(() => !Swal.isVisible());
        assert.equal(startCount, startsBefore, "cancel must never execute");

        // Second time: user explicitly confirms. Recent-auth is already fresh; no live production grants.
        await page.evaluate(() => {
          App.ensureRecentAuth = async () => true;
        });
        await page.locator("tbody tr .dropdown-toggle").click();
        await page.evaluate(() => {
          const update = App.t("docker_build.update");
          [...document.querySelectorAll("tbody tr .dropdown-item")].find(el => el.textContent === update).click();
        });
        await page.waitForSelector(".swal2-popup", { visible: true });
        await page.locator(".swal2-confirm").click();
        const deadline = Date.now() + 10000;
        while (startCount === startsBefore && Date.now() < deadline)
          await new Promise(resolve => setTimeout(resolve, 50));
        assert.equal(startCount, startsBefore + 1, "one actual execute per confirmation");
        await page.waitForFunction(() => document.body.textContent.includes(App.t("docker_build.queued")));
        await page.waitForFunction(() =>
          [...document.querySelectorAll("button")].some(el => el.textContent === App.t("docker_build.view"))
        );
        assert.equal(startCount, width === 1280 ? 1 : 2);
        const stored = await Job.findOne({ owner: admin._id }).sort({ createdAt: -1 }).lean();
        assert(["queued", "running", "succeeded"].includes(stored.status), "job may advance asynchronously");
        assert.equal(stored.preview.sourceSha, sourceSha);
        assert.equal(String(stored._id), lastJobId);
        hostStatus = "running";
        await page.evaluate(() => App.socket.disconnect());
        await page.evaluate(() => App.socket.connect());
        await page.waitForFunction(() => App.socket.connected);
        await page.waitForFunction(() =>
          [...document.querySelectorAll("button")].some(el => el.textContent === App.t("docker_build.view"))
        );
        await page.waitForFunction(() => {
          const button = [...document.querySelectorAll("button")].find(
            el => el.textContent === App.t("docker_build.view")
          );
          if (!button) return false;
          button.click();
          return true;
        });
        await page.waitForFunction(() => document.querySelector("pre")?.textContent.includes("D4 browser proof"));
        const log = await page.$eval("pre", el => el.textContent);
        assert(log.includes("[REDACTED]"), "Secrets should be redacted");
        assert(!log.includes("secret-browser-test"));
        assert.equal(await page.$("pre img"), null);
        assert.equal(await page.evaluate(() => window.d4BrowserInjection), 0);
        // Socket pushes changes to the existing view while reconnect remains functional.
        hostStatus = "succeeded";
        await page.waitForFunction(
          () => [...document.querySelectorAll("pre")].some(el => el.textContent.includes("D4 browser proof")),
          { timeout: 12000 }
        );
        assert.equal(await page.evaluate(() => App.socket.connected), true);
        if (process.env.DOCKER_BROWSER_SCREENSHOTS) {
          fs.mkdirSync(screenshotDir, { recursive: true });
          await page.screenshot({
            path: path.join(screenshotDir, "docker-d4-" + lang + "-" + width + ".png"),
            fullPage: true
          });
        }
        // Admin audit uses translated action titles and a single readable action column on phones.
        await page.goto(base + "/admin?tab=audit", { waitUntil: "domcontentloaded" });
        await page.waitForFunction(
          () =>
            typeof window.renderAuditLog === "function" && document.querySelectorAll("tr[data-audit-id]").length > 0,
          { timeout: 12000 }
        );
        const audit = await page.evaluate(() => {
          const table = document.querySelector("tr[data-audit-id]")?.closest("table");
          const actions = [...document.querySelectorAll("tr[data-audit-id]")].map(
            row => row.cells[2]?.textContent || ""
          );
          return {
            actions,
            mobile: innerWidth < 500,
            horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
            condensed: table?.querySelectorAll("thead th.d-none.d-md-table-cell").length === 3,
            detail: Boolean(document.querySelector("tr[data-audit-id] td:nth-child(3) details.d-md-none"))
          };
        });
        assert(audit.condensed && audit.detail, "Audit renders a dedicated compact mobile detail");
        assert.equal(audit.horizontalOverflow, false, "Audit must not overflow the viewport");
        assert(
          audit.actions.some(value =>
            value.includes(lang === "vi" ? "Đã xác nhận Build Docker" : "Docker build confirmed")
          ),
          "Audit action must be translated"
        );
        assert.deepEqual(errors, [], "Chromium JS runtime errors");
        console.log(
          JSON.stringify({
            case: "docker-browser",
            lang,
            width,
            theme,
            passed: true,
            cancelProtected: true,
            confirmed: true,
            socketReconnected: true,
            logRedacted: true
          })
        );
        await context.close();
      }
      assert.equal(startCount, 2);
    } catch (error) {
      failures.push(error);
      throw error;
    } finally {
      await browser?.close();
      updater.available = original.available;
      updater.run = original.run;
      services.dockerBuild?.close?.();
      services.dockerInventory?.close?.();
      services.realtime.close();
      if (server) {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
      }
      if (mongoose.connection.readyState === 1) {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
      }
      if (originalEnv.APP_URL === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = originalEnv.APP_URL;
      if (originalEnv.RELEASE_SHA === undefined) delete process.env.RELEASE_SHA;
      else process.env.RELEASE_SHA = originalEnv.RELEASE_SHA;
    }
  }
);
