"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const puppeteer = require("puppeteer-core");
const express = require("express");

// This exercises the real Metronic/SweetAlert dialogs, feedback helper and
// recovery UI in Chromium. HTTP and the host coordinator are intentionally not
// involved; the request fixture cannot initiate a real recovery.
test("recovery component dialogs bind the visible preview to the submitted selection", { timeout: 180000 }, async t => {
  const root = path.resolve(__dirname, "../..");
  const loadDictionary = require("../../locales");
  const labels = { vi: loadDictionary("vi"), en: loadDictionary("en") };
  const app = express();
  app.use("/plugins", express.static(path.join(root, "public/plugins")));
  app.use("/css", express.static(path.join(root, "public/css")));
  app.get("/feedback.js", (_req, res) => res.sendFile(path.join(root, "public/js/ui-feedback.js")));
  app.get("/progress.js", (_req, res) => res.sendFile(path.join(root, "admin-assets/js/admin-release-progress.js")));
  app.get("/recovery.js", (_req, res) => res.sendFile(path.join(root, "admin-assets/js/backup-recovery.js")));
  app.get("/", (req, res) => {
    const lang = req.query.lang === "en" ? "en" : "vi";
    const theme = req.query.theme === "dark" ? "dark" : "light";
    const translations = JSON.stringify(labels[lang]).replace(/</g, "\\u003c");
    res.type("html").send(`<!doctype html><html lang="${lang}" data-bs-theme="${theme}"><head>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="/plugins/global/plugins.bundle.css"><link rel="stylesheet" href="/css/style.bundle.css">
      </head><body><main id="fixture"></main><script src="/plugins/global/plugins.bundle.js"></script>
      <script>const dictionary=${translations};window.App={t:(key,vars={})=>(key.split('.').reduce((value,part)=>value?.[part],dictionary)||key)
        .replace(/\\{\\{(\\w+)\\}\\}/g,(_,name)=>vars[name]??""),
        ensureRecentAuth:async()=>true,formatDateTime:value=>String(value||"")};</script><script src="/feedback.js"></script><script src="/progress.js"></script><script src="/recovery.js"></script></body></html>`);
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  let browser;
  const errors = [];
  const start = async (page, allowed = true, loseFirstReply = false) => {
    await page.evaluate(
      ({ allowed, loseFirstReply }) => {
        window.fixtureCalls = [];
        window.fixtureDone = false;
        window.fixtureError = null;
        const previewReady = new Promise(resolve => (window.finishRecoveryPreview = resolve));
        const taskId = "1".repeat(24);
        let selection;
        let checks = 0;
        const verified = { stage: "backup_verifying", at: "2026-12-11T03:00:00Z" };
        const preparing = { stage: "backup_prepare_preview", at: "2026-12-11T03:00:01Z" };
        const request = async (url, options) => {
          if (url.endsWith("/prepare")) {
            selection = options.body;
            fixtureCalls.push({ url, body: JSON.parse(JSON.stringify(selection)) });
            return { id: taskId };
          }
          if (url.endsWith("/prepare/" + taskId)) {
            if (checks++ === 0)
              return {
                id: taskId,
                status: "running",
                stage: "backup_verifying",
                events: [verified]
              };
            return {
              id: taskId,
              status: "success",
              stage: "completed",
              isTerminal: true,
              events: [verified, preparing]
            };
          }
          if (url.endsWith("?preview=true")) {
            await previewReady;
            return {
              id: taskId,
              status: "success",
              plan: {
                allowed,
                blockers: allowed ? [] : ["insufficient_capacity"],
                components: selection.components || null,
                dispatchPolicy: "review-before-dispatch-v1",
                dataAt: "2026-12-11T08:00:00Z",
                impact: {
                  database: true,
                  files: true,
                  lossWindowMs: 9000000,
                  backupData: { documents: 735, collections: 28 },
                  sessionsRevoked: true
                },
                databaseRestorePolicy:
                  ["full", "database"].includes(selection.scope) || selection.components?.includes("database")
                    ? "preserve-live-task-center-v1"
                    : null,
                current: { releaseSha: "a".repeat(40) },
                target: { release: { releaseSha: "b".repeat(40) } },
                capacity: { requiredBytes: 2 * 1024 ** 3, availableBytes: 4 * 1024 ** 3 },
                digest: "d".repeat(64),
                previewToken: "e".repeat(64),
                requestKey: "f".repeat(32),
                expiresAt: Date.now() + 60_000,
                confirmation: "YES"
              }
            };
          }
          if (url.endsWith("/recover")) {
            fixtureCalls.push({ url, body: JSON.parse(JSON.stringify(options.body)) });
            if (loseFirstReply && fixtureCalls.length === 2) throw new TypeError("Network response lost");
            return { status: loseFirstReply ? "applying" : "queued" };
          }
          throw Error("unexpected fixture request");
        };
        void openBackupRestore("fixture", { request, active: () => true })
          .catch(error => (fixtureError = error.message))
          .finally(() => (fixtureDone = true));
      },
      { allowed, loseFirstReply }
    );
    await page.waitForSelector(".swal2-select");
  };
  try {
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    for (const lang of ["vi", "en"])
      for (const theme of ["light", "dark"])
        for (const width of [320, 390, 1280]) {
          const page = await browser.newPage();
          page.on("pageerror", error => errors.push(error.message));
          await page.setViewport({ width, height: 844 });
          await page.goto(`http://127.0.0.1:${server.address().port}/?lang=${lang}&theme=${theme}`, {
            waitUntil: "networkidle0"
          });
          const loseFirstReply = lang === "en" && theme === "dark" && width === 390;
          await start(page, true, loseFirstReply);
          assert.equal(await page.$eval(".swal2-select", el => el.value), "", "no destructive default");
          await page.select(".swal2-select", "custom");
          await page.click(".swal2-confirm");
          await page.waitForSelector('.recovery-components input[value="database"]');
          assert.equal(await page.$$eval(".recovery-components input", els => els.length), 3);
          await page.click(".swal2-confirm");
          await page.waitForFunction(
            text => document.querySelector(".swal2-validation-message")?.textContent.includes(text),
            {},
            labels[lang].backup_recovery.custom_required
          );
          assert.equal(await page.evaluate(() => fixtureCalls.length), 0);
          await page.click('.recovery-components input[value="database"]');
          await page.click('.recovery-components input[value="runtime-files"]');
          await page.click(".swal2-confirm");
          await page.waitForSelector('[data-release-step="backup_verifying"][data-state="running"]');
          assert.equal(await page.evaluate(() => fixtureCalls.filter(call => call.url.endsWith("/recover")).length), 0);
          await page.waitForSelector('[data-release-step="backup_prepare_preview"][data-state="running"]');
          assert.equal(await page.$('.swal2-input[type="text"]:not([style*="display: none"])'), null);
          await page.evaluate(() => window.finishRecoveryPreview());
          await page.waitForSelector('.swal2-input[type="text"]', { visible: true });
          // SweetAlert scales the dialog on entry, moving the confirm button between mouse down and up.
          await page.waitForFunction(() => {
            const popup = document.querySelector(".swal2-popup");
            return popup && popup.getAnimations().every(animation => animation.playState !== "running");
          });
          const summary = await page.$eval(".swal2-html-container", el => el.textContent);
          assert.ok(summary.includes(labels[lang].backup_recovery.component_database));
          assert.ok(summary.includes(labels[lang].backup_recovery.component_runtime));
          assert.ok(summary.includes(labels[lang].backup_recovery.task_center_preserved));
          assert.ok(summary.includes(labels[lang].recovery_center.review_business));
          assert.ok(
            summary.includes(
              labels[lang].recovery_center.hours_minutes.replace("{{hours}}", "2").replace("{{minutes}}", "30")
            )
          );
          assert.ok(summary.includes("735"));
          assert.ok(summary.includes("2026-12-11T08:00:00Z"));
          assert.ok(summary.includes(labels[lang].backup_recovery.host_capacity_unverified));
          assert.match(summary, /2\.00 GiB \/ 4\.00 GiB/);
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
            false,
            `${lang}/${theme}/${width} overflow`
          );
          const cancelWithNo = lang === "vi" && theme === "dark" && width === 320;
          await page.type('.swal2-input[type="text"]', cancelWithNo ? "NO" : "YES");
          await page.click(".swal2-confirm");
          await page.waitForFunction(() => fixtureDone);
          const result = await page.evaluate(() => ({ calls: fixtureCalls, error: fixtureError }));
          assert.equal(result.error, null);
          assert.equal(result.calls.length, cancelWithNo ? 1 : loseFirstReply ? 3 : 2);
          if (cancelWithNo) {
            await page.close();
            continue;
          }
          assert.deepEqual(result.calls[0].body, { scope: "custom", components: ["database", "runtime-files"] });
          assert.deepEqual(result.calls[1].body.components, result.calls[0].body.components);
          assert.equal(result.calls[1].body.previewToken, "e".repeat(64));
          assert.equal(result.calls[1].body.requestKey, "f".repeat(32));
          assert.equal(result.calls[1].body.confirmation, "YES");
          if (loseFirstReply) {
            assert.deepEqual(result.calls[2], result.calls[1]);
            await page.waitForFunction(
              label => document.body.textContent.includes(label),
              {},
              labels[lang].backup_recovery.request_already_received
            );
          }
          await page.close();
          t.diagnostic(`${lang}/${theme}/${width} PASS`);
        }
    const page = await browser.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?lang=en&theme=dark`, { waitUntil: "networkidle0" });
    await start(page, false);
    await page.select(".swal2-select", "runtime-files");
    await page.click(".swal2-confirm");
    await page.waitForSelector('[data-release-step="backup_prepare_preview"][data-state="running"]');
    await page.evaluate(() => window.finishRecoveryPreview());
    await page.waitForFunction(
      text => document.querySelector(".swal2-html-container")?.textContent.includes(text),
      {},
      labels.en.backup_recovery.insufficient_capacity
    );
    await page.click(".swal2-confirm");
    await page.waitForFunction(() => fixtureDone);
    const blocked = await page.evaluate(() => ({ calls: fixtureCalls, error: fixtureError }));
    assert.equal(blocked.error, null);
    assert.deepEqual(
      blocked.calls.map(item => item.body),
      [{ scope: "runtime-files" }]
    );
    await page.setViewport({ width: 320, height: 844 });
    await page.evaluate(() => {
      const states = ["rejected", "rolled_back", "recovery_required", "applying"];
      const records = states.map((status, index) => ({
        id: status,
        scope: "database",
        backupId: "2026-12-10T20-13-52-010Z-600024",
        status,
        step: "preflight",
        createdAt: "2026-12-10T20:28:47.451Z",
        updatedAt: "2026-12-10T20:30:17Z",
        progress: status === "applying" ? 35 : 100,
        timeline:
          index === 3
            ? [
                { phase: "preflight", at: "2026-12-10T20:28:48Z" },
                { phase: "database", at: "2026-12-10T20:30:17Z" }
              ]
            : undefined
      }));
      window.App.socket = {
        on(event, listener) {
          if (event === "backup:changed") window.onRecoveryChanged = listener;
        },
        off() {}
      };
      window.updateRecoveryFixture = () => {
        const record = records.at(-1);
        record.progress = 75;
        record.timeline.push({ phase: "restart_services", at: "2026-12-10T20:30:18Z" });
        onRecoveryChanged();
      };
      window.App.ui = {
        dataTable(options) {
          const render = () => {
            options.beforeRender();
            options.target.replaceChildren();
            options.append(records, { target: options.target });
            options.afterRender();
          };
          render();
          return { ready: Promise.resolve(), refresh: render, destroy() {} };
        }
      };
      window.renderBackupRecovery(document.querySelector("#fixture"), {
        active: () => true,
        request: path =>
          Promise.resolve(
            path.includes("recovery_required")
              ? { step: "isolation", code: "insufficient_capacity", rollback: "checkpoint_invalid" }
              : null
          )
      });
    });
    const list = "[data-backup-recovery-items]";
    await page.waitForSelector(list + " summary");
    const rowText = await page.$$eval(list + " summary", summaries => summaries.map(row => row.textContent));
    for (const [index, key] of ["blocked_before_apply", "rolled_back", "recovery_required"].entries()) {
      assert.ok(rowText[index].includes(labels.en.backup_recovery[key]));
      assert.doesNotMatch(rowText[index], /100%/);
    }
    assert.match(rowText[3], /35%/);
    const recoveryTrigger = list + " tr:nth-child(3) summary";
    await page.focus(recoveryTrigger);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() =>
      document.querySelector("details[open]")?.textContent.includes("checkpoint_invalid")
    );
    const activeRow = list + " tr:nth-child(4) summary";
    await page.focus(activeRow);
    await page.keyboard.press("Enter");
    await page.waitForSelector('details[open] [data-release-step="database"][data-state="running"]');
    await page.evaluate(() => updateRecoveryFixture());
    await page.waitForSelector('details[open] [data-release-step="restart_services"][data-state="running"]');
    assert.equal(
      await page.$eval('details[open] [role="progressbar"]', bar => bar.getAttribute("aria-valuenow")),
      "75"
    );
    assert.ok(
      (await page.$eval("details[open] pre", log => log.textContent)).includes(
        labels.en.backup_recovery.restart_services
      )
    );
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    assert.equal(
      await page.$eval(list, rows => {
        const viewport = rows.closest(".table-responsive");
        return viewport.scrollWidth > viewport.clientWidth + 1;
      }),
      false
    );
    await page.focus(list + " tr:first-child summary");
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      text => document.querySelector("details[open]")?.textContent.includes(text),
      {},
      labels.en.backup_recovery.diagnostics_missing
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
