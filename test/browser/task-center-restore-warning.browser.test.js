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
        await page.evaluate(dictionary => {
          window.restoreReview = false;
          window.App = {
            t: key => key.split(".").reduce((item, part) => item?.[part], dictionary) || key,
            formatDateTime: () => "now",
            request: async () => ({
              data: { total: 1, active: 1, stale: 1, failed24h: 0, restoreReviewRequired: window.restoreReview }
            }),
            ui: {
              remoteTable: options => ({
                reload: async () => {
                  options.target.replaceChildren();
                  options.append([
                    {
                      id: "task-1",
                      title: "Retained task",
                      kind: "core.job",
                      category: "application",
                      status: "running",
                      stale: true
                    }
                  ]);
                },
                destroy: () => {}
              })
            }
          };
          window.TaskCenterLive = { acquire: () => () => {} };
        }, labels[language]);
        await page.addScriptTag({ path: path.resolve("admin-assets/js/task-center-v2.js") });
        await page.evaluate(() => {
          window.unmountFixture = window.renderUnifiedTaskCenterV2(document.querySelector("#fixture"), false);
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
