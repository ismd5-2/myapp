"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const puppeteer = require("puppeteer-core");

test(
  "DB bulk-clear button respects backend eligibility, permissions and mobile layout",
  { timeout: 30000 },
  async () => {
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const source = await fs.readFile(path.resolve(__dirname, "../../admin-assets/js/database-documents.js"), "utf8");
    const i18n = {
      vi: require("../../locales/vi.json").database_explorer,
      en: require("../../locales/en.json").database_explorer
    };
    try {
      for (const scenario of [
        {
          name: "protected system collection",
          review: { allowed: false, reason: "protected" },
          grant: true,
          visible: false,
          language: "vi",
          width: 390
        },
        {
          name: "approved custom collection",
          review: { allowed: true, count: 4, reason: null },
          grant: true,
          visible: true,
          language: "en",
          width: 1280
        },
        {
          name: "missing deletion grant",
          review: { allowed: true, count: 4 },
          grant: false,
          visible: false,
          language: "vi",
          width: 390
        }
      ]) {
        const page = await browser.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.setViewport({ width: scenario.width, height: 844, isMobile: scenario.width < 500 });
        await page.setContent('<style>.d-none{display:none !important}</style><main id="host"></main>');
        await page.evaluate(
          ({ data, language }) => {
            window.__requestCount = 0;
            window.__toastCount = 0;
            window.App = {
              language,
              t: key => data[key.split(".").at(-1)] || key,
              request: async () => {
                window.__requestCount++;
                return { data: window.__review };
              },
              toast: () => {
                window.__toastCount++;
              },
              actionMenu(items) {
                const menu = document.createElement("div");
                for (const item of items) {
                  if (item.divider) continue;
                  const entry = document.createElement("button");
                  entry.textContent = item.label;
                  if (item.danger) entry.className = "text-danger";
                  menu.append(entry);
                }
                return menu;
              },
              adminUI: { tableText: key => key },
              ui: { dataTable: () => ({ reload: async () => {}, destroy: () => {} }) },
              editors: { close: () => {} }
            };
          },
          { data: i18n[scenario.language], language: scenario.language }
        );
        await page.evaluate(review => {
          window.__review = review;
        }, scenario.review);
        await page.addScriptTag({ path: path.resolve(__dirname, "../../admin-assets/js/database-records.js") });
        await page.addScriptTag({ content: source });
        await page.evaluate(async grant => {
          await window.renderDatabaseDocuments(
            document.getElementById("host"),
            "testdb",
            "clustercapacitysamples",
            () => true,
            permission => (permission === "database.delete" ? grant : true)
          );
        }, scenario.grant);
        await page.waitForFunction(
          () => {
            const text = document.querySelector("[data-db-documents] .card-body > p:nth-child(2)");
            return text && (text.textContent.trim() !== "" || !text.classList.contains("d-none"));
          },
          { timeout: 5000 }
        );
        const state = await page.evaluate(() => {
          const button = [...document.querySelectorAll("[data-db-documents] button")].find(
            node => node.textContent.includes("Xóa toàn bộ") || node.textContent.includes("Clear all")
          );
          const notice = document.querySelector("[data-db-documents] .card-body > p:nth-child(2)");
          return {
            visible: Boolean(button && getComputedStyle(button).display !== "none"),
            dangerLast: button?.matches(".text-danger:last-child"),
            notice: notice?.textContent || "",
            toastCount: window.__toastCount,
            requestCount: window.__requestCount,
            overflow: document.documentElement.scrollWidth > innerWidth + 1
          };
        });
        assert.equal(state.visible, scenario.visible, scenario.name);
        if (scenario.visible) assert.equal(state.dangerLast, true);
        assert.equal(state.toastCount, 0, scenario.name);
        assert.equal(state.overflow, false, scenario.name);
        if (!scenario.visible) assert.ok(state.notice.length > 15, scenario.name);
        if (!scenario.grant) assert.equal(state.requestCount, 0, "missing grant must not request preview");
        else assert.equal(state.requestCount, 1, "only one read-only eligibility check");
        assert.deepEqual(errors, [], scenario.name);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
);
