"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const puppeteer = require("puppeteer-core");

test(
  "Task Center keeps the restore warning and stale badge visible after refresh",
  { skip: !process.env.PASSKEY_BROWSER_BIN && "requires disposable Chromium", timeout: 60000 },
  async () => {
    const labels = { en: require("../../locales/en.json"), vi: require("../../locales/vi.json") };
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const errors = [];
    try {
      for (const language of ["en", "vi"]) {
        const page = await browser.newPage();
        page.on("pageerror", error => errors.push(error.message));
        await page.setViewport({ width: 390, height: 844 });
        await page.setContent('<!doctype html><html><body><main id="fixture"></main></body></html>');
        await page.addScriptTag({ path: path.resolve("admin-assets/js/task-center-live.js") });
        await page.evaluate(dictionary => {
          window.restoreReview = false;
          window.eligibleForArchive = true;
          window.detailError = true;
          const id = "a".repeat(24);
          const item = {
            id,
            title: "Retained task",
            kind: "core.job",
            category: "application",
            status: "failed",
            stale: true
          };
          window.App = {
            t: key => key.split(".").reduce((item, part) => item?.[part], dictionary) || key,
            formatDateTime: () => "now",
            request: async url => {
              if (url.includes("/summary"))
                return {
                  data: {
                    total: 1,
                    active: 1,
                    stale: 1,
                    failed24h: 0,
                    restoreReviewRequired: window.restoreReview,
                    telemetry: {
                      journal: { ready: false, reason: "journal_not_configured" },
                      adapters: [
                        { id: "github-actions", availability: "degraded", reason: "github_ci_metadata_unavailable" }
                      ]
                    }
                  }
                };
              if (url.includes("/list?")) {
                const filters = new URL(url, "https://fixture.test").searchParams;
                if (filters.get("status") === "running") return { data: { items: [] } };
                return {
                  data: {
                    items: [{ ...item, capabilities: { archive: window.eligibleForArchive } }],
                    archiveEligible: window.eligibleForArchive ? [id] : []
                  }
                };
              }
              if (window.detailError) throw new Error("Fixture detail error");
              return { data: { task: item } };
            },
            ui: {
              remoteTable: options => {
                const reload = async () => {
                  options.target.replaceChildren();
                  const result = await options.fetchPage({
                    limit: options.limit,
                    signal: new AbortController().signal
                  });
                  if (result.items.length) options.append(result.items);
                  else options.onEmpty?.();
                };
                return { reload, ready: reload(), destroy: () => {} };
              }
            }
          };
          window.TaskCenterLive = {
            ...window.TaskCenterLive,
            acquire: ({ onChanged }) => {
              window.taskChange = onChanged;
              return () => {};
            }
          };
        }, labels[language]);
        await page.addScriptTag({ path: path.resolve("admin-assets/js/task-center-v2.js") });
        await page.evaluate(() => {
          window.unmountFixture = window.renderUnifiedTaskCenterV2(document.querySelector("#fixture"), false, {
            canDiscard: true
          });
        });
        await page.waitForSelector("[data-task-center-row]");
        assert.equal(await page.$eval("[data-task-center-restore-warning]", node => node.hidden), true);
        await page.evaluate(() => {
          window.restoreReview = true;
          document.querySelector("#fixture button").click();
        });
        await page.waitForFunction(() => !document.querySelector("[data-task-center-restore-warning]")?.hidden);
        assert.equal(
          await page.$eval("[data-task-center-restore-warning]", node => node.textContent),
          labels[language].frontend.task_center_v2.restore_boundary_warning
        );
        assert.ok(
          (await page.$eval("[data-task-center-row]", node => node.textContent)).includes(
            labels[language].frontend.task_center_v2.stale_badge
          )
        );
        const taskLabels = labels[language].frontend.task_center_v2;
        const selector = "[data-task-center-row] input[type=checkbox]";
        await page.waitForFunction(
          value => document.body.textContent.includes(value),
          {},
          taskLabels.github_sync_incomplete
        );
        assert.equal(
          await page.$eval("details code", el => el.textContent.includes("github_ci_metadata_unavailable")),
          true
        );
        await page.click(selector);
        await page.evaluate(() => {
          window.originalTaskCheckbox = document.querySelector("[data-task-center-row] input");
          taskChange();
        });
        await page.waitForFunction(() => !window.originalTaskCheckbox.isConnected);
        assert.equal(await page.$eval(selector, el => el.checked), true);
        await page.evaluate(() => {
          window.eligibleForArchive = false;
          taskChange();
        });
        await page.waitForFunction(
          sel => !document.querySelector(sel) && Boolean(document.querySelector("[data-task-center-row]")),
          {},
          selector
        );
        const details = "[data-task-center-row] button.btn-light-primary";
        await page.click(details);
        await page.waitForFunction(() =>
          document.querySelector("dialog[open]")?.textContent.includes("Fixture detail error")
        );
        assert.ok((await page.$eval("dialog[open]", el => el.textContent)).includes(taskLabels.close));
        await page.evaluate(() => {
          window.detailError = false;
        });
        await page.$eval("dialog[open] .text-danger + button", el => el.click());
        await page.waitForFunction(() => document.querySelector("dialog[open] h3")?.textContent === "Retained task");
        await page.keyboard.press("Escape");
        await page.waitForSelector("dialog[open]", { hidden: true });
        await page.evaluate(() => {
          document.querySelector("#fixture button").click();
        });
        await page.waitForFunction(() => !document.querySelector("[data-task-center-restore-warning]")?.hidden);
        await page.evaluate(() => window.unmountFixture());
        await page.close();
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);
