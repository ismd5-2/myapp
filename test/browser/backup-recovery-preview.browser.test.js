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
  const labels = { vi: require("../../locales/vi.json"), en: require("../../locales/en.json") };
  const app = express();
  app.use("/plugins", express.static(path.join(root, "public/plugins")));
  app.use("/css", express.static(path.join(root, "public/css")));
  app.get("/feedback.js", (_req, res) => res.sendFile(path.join(root, "public/js/ui-feedback.js")));
  app.get("/recovery.js", (_req, res) => res.sendFile(path.join(root, "admin-assets/js/backup-recovery.js")));
  app.get("/", (req, res) => {
    const lang = req.query.lang === "en" ? "en" : "vi";
    const theme = req.query.theme === "dark" ? "dark" : "light";
    const translations = JSON.stringify(labels[lang]).replace(/</g, "\\u003c");
    res.type("html").send(`<!doctype html><html lang="${lang}" data-bs-theme="${theme}"><head>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <link rel="stylesheet" href="/plugins/global/plugins.bundle.css"><link rel="stylesheet" href="/css/style.bundle.css">
      </head><body><main id="fixture"></main><script src="/plugins/global/plugins.bundle.js"></script>
      <script>const dictionary=${translations};window.App={t:key=>key.split('.').reduce((value,part)=>value?.[part],dictionary)||key,
        ensureRecentAuth:async()=>true};</script><script src="/feedback.js"></script><script src="/recovery.js"></script></body></html>`);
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
        const request = async (url, options) => {
          fixtureCalls.push({ url, body: JSON.parse(JSON.stringify(options.body)) });
          if (url.endsWith("/plan"))
            return {
              allowed,
              blockers: allowed ? [] : ["insufficient_capacity"],
              components: options.body.components || null,
              databaseRestorePolicy:
                ["full", "database"].includes(options.body.scope) || options.body.components?.includes("database")
                  ? "preserve-live-task-center-v1"
                  : null,
              current: { releaseSha: "a".repeat(40) },
              target: { release: { releaseSha: "b".repeat(40) } },
              capacity: { requiredBytes: 2 * 1024 ** 3, availableBytes: 4 * 1024 ** 3 },
              digest: "d".repeat(64),
              previewToken: "e".repeat(64),
              requestKey: "f".repeat(32),
              confirmation: "RESTORE fixture CUSTOM"
            };
          if (url.endsWith("/recover")) {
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
          await page.waitForSelector('.swal2-input[type="text"]');
          const summary = await page.$eval(".swal2-html-container", el => el.textContent);
          assert.ok(summary.includes(labels[lang].backup_recovery.component_database));
          assert.ok(summary.includes(labels[lang].backup_recovery.component_runtime));
          assert.ok(summary.includes(labels[lang].backup_recovery.task_center_preserved));
          assert.ok(summary.includes(labels[lang].backup_recovery.host_capacity_unverified));
          assert.match(summary, /2\.00 GiB \/ 4\.00 GiB/);
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
            false,
            `${lang}/${theme}/${width} overflow`
          );
          await page.type('.swal2-input[type="text"]', "RESTORE fixture CUSTOM");
          await page.click(".swal2-confirm");
          await page.waitForFunction(() => fixtureDone);
          const result = await page.evaluate(() => ({ calls: fixtureCalls, error: fixtureError }));
          assert.equal(result.error, null);
          assert.equal(result.calls.length, loseFirstReply ? 3 : 2);
          assert.deepEqual(result.calls[0].body, { scope: "custom", components: ["database", "runtime-files"] });
          assert.deepEqual(result.calls[1].body.components, result.calls[0].body.components);
          assert.equal(result.calls[1].body.previewToken, "e".repeat(64));
          assert.equal(result.calls[1].body.requestKey, "f".repeat(32));
          assert.equal(result.calls[1].body.confirmation, "RESTORE fixture CUSTOM");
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
    await page.evaluate(() => {
      const states = ["rejected", "rolled_back", "recovery_required", "applying"];
      const records = states.map(status => ({
        id: status,
        scope: "database",
        backupId: "fixture",
        status,
        step: "preflight",
        progress: status === "applying" ? 35 : 100
      }));
      window.App.ui = {
        dataTable(options) {
          options.append(records, { target: options.target });
          return { ready: Promise.resolve(), destroy() {} };
        }
      };
      window.renderBackupRecovery(document.querySelector("#fixture"), {
        active: () => true,
        request: path =>
          new Promise(resolve => {
            window.finishDiagnostics = () =>
              resolve(
                path.includes("recovery_required")
                  ? { step: "isolation", code: "insufficient_capacity", rollback: "checkpoint_invalid" }
                  : null
              );
          })
      });
    });
    const list = "[data-backup-recovery-items]";
    await page.waitForSelector(list + " button");
    const rowText = await page.$$eval(list + " tr", rows => rows.map(row => row.textContent));
    for (const [index, key] of ["blocked_before_apply", "rolled_back", "recovery_required"].entries()) {
      assert.ok(rowText[index].includes(labels.en.backup_recovery[key]));
      assert.doesNotMatch(rowText[index], /100%/);
    }
    assert.match(rowText[3], /35%/);
    const recoveryTrigger = list + " tr:nth-child(3) button";
    await page.focus(recoveryTrigger);
    await page.keyboard.press("Enter");
    await page.waitForSelector("dialog[open]");
    assert.ok((await page.$eval("dialog[open]", el => el.textContent)).includes(labels.en.common.loading));
    await page.evaluate(() => finishDiagnostics());
    await page.waitForFunction(() =>
      document.querySelector("dialog[open]")?.textContent.includes("checkpoint_invalid")
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      selector =>
        !document.querySelector("#recovery-log-title") && document.activeElement === document.querySelector(selector),
      {},
      recoveryTrigger
    );
    await page.focus(list + " tr:first-child button");
    await page.keyboard.press("Enter");
    await page.waitForSelector("dialog[open]");
    await page.evaluate(() => finishDiagnostics());
    await page.waitForFunction(
      text => document.querySelector("dialog[open]")?.textContent.includes(text),
      {},
      labels.en.backup_recovery.diagnostics_missing
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
