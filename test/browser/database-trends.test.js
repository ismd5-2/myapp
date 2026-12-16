"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { databaseBrowser, browserOptions, matrix } = require("../helpers/database-browser");
const sampling = require("../../services/databaseIndexSampling");
const labUri = process.env.DB11_TEST_MONGO_URI;
const tab = async (page, id) => {
  const selector = '[data-db-workbench] [data-mode="' + id + '"]';
  await page.waitForSelector(selector);
  await page.$eval(selector, element => element.click());
};
test(
  "DB11 Advisor shows measured windows, missing permissions, retry, scoped access and reversible index rehearsals",
  { ...browserOptions, timeout: 360000 },
  async t => {
    if (labUri) {
      assert.equal(labUri, "mongodb://127.0.0.1:37119/myapp_db11_lab?directConnection=true");
      const original = process.env.DATABASE_INDEX_LAB_URI;
      process.env.DATABASE_INDEX_LAB_URI = labUri;
      t.after(() => {
        if (original === undefined) delete process.env.DATABASE_INDEX_LAB_URI;
        else process.env.DATABASE_INDEX_LAB_URI = original;
      });
    }
    const { open, account, database, collection } = await databaseBrowser(
      t,
      "trends",
      Array.from({ length: 500 }, (_, i) => ({ _id: i, region: i === 235 ? "east" : "west", secret: "never-display" }))
    );
    await collection.createIndex({ score: 1 });
    await sampling.save({
      database,
      collection: "records",
      state: "permission",
      at: new Date(Date.now() - sampling.HOUR)
    });
    const ready = async page => {
      await page.waitForSelector("[data-db-trend-issues]");
      await page.waitForFunction(() =>
        document.querySelector("[data-db-trends] tbody")?.textContent.includes("score_1")
      );
    };
    await matrix(open, async (page, { language, width, theme }) => {
      await tab(page, "advisor");
      await ready(page);
      await page.$eval('[data-db-trends] [data-days="30"]', link => link.click());
      await page.waitForSelector('[data-db-trends] [data-days="30"].active');
      await page.$eval("[data-db-trend-issues] summary", link => link.click());
      const report = await page.$eval("[data-db-trends]", panel => panel.innerText);
      assert.match(report, language === "vi" ? /Thiếu quyền đọc thống kê/ : /Statistics permission missing/);
      assert.match(report, /721/);
      assert.doesNotMatch(report, /never-display/);
      if (width === 390 && theme === "dark") {
        await page.setOfflineMode(true);
        await page.$eval("[data-db-trend-retry]", button => button.click());
        await page.waitForFunction(
          () =>
            !document.querySelector("[data-db-trend-retry]").disabled &&
            document.querySelector("[data-db-trends] [aria-live]").textContent.length > 0
        );
        await page.setOfflineMode(false);
        await page.$eval("[data-db-trend-retry]", button => button.click());
        await page.waitForFunction(() => document.querySelector("[data-db-trends] [aria-live]").textContent === "");
        await ready(page);
      }
    });
    const restricted = await account("trends_viewer", ["database.read", "database.index.read"]);
    const limited = await open({ token: restricted });
    await tab(limited, "indexes");
    assert.equal(await limited.$("[data-db-lab]"), null);
    assert.equal(await limited.$('[data-db-workbench] [data-mode="advisor"]'), null);
    assert.equal(
      await limited.evaluate(
        async database =>
          (
            await fetch(
              "/api/admin/core/database-explorer/advisor/trends?" +
                new URLSearchParams({ database, collection: "records" })
            )
          ).status,
        database
      ),
      403
    );
    await limited.close();
    if (!labUri) return;
    const page = await open({ language: "en", width: 390 });
    await tab(page, "advisor");
    await ready(page);
    const analyzed = page.waitForResponse(res => res.url().endsWith("/advisor/explain"));
    await page.evaluate(() => {
      const root = document.querySelector("[data-db-workbench]");
      root.querySelector(".btn-light-primary").click();
      const [field, value] = root.querySelectorAll("[data-query-condition] input");
      field.value = "region";
      value.value = "east";
      root.querySelector(".btn-primary").click();
    });
    assert.equal((await analyzed).status(), 200);
    await page.waitForSelector("[data-db-workbench] .badge");
    await tab(page, "indexes");
    await page.waitForFunction(() =>
      document.querySelector("[data-db-lab] p")?.textContent.includes("last filtered query")
    );
    await page.$eval("[data-index-key] input", input => {
      input.value = "region";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.$eval("[data-index-preview-button]", button => button.click());
    const rehearse = '[data-db-rehearse="create"]';
    await page.waitForSelector(rehearse);
    await page.$eval(rehearse, button => button.click());
    await page.waitForSelector(".swal2-cancel", { visible: true });
    await page.$eval(".swal2-cancel", button => button.click());
    await page.waitForFunction(selector => !document.querySelector(selector).disabled, {}, rehearse);
    assert.equal(await page.$("[data-db-lab-result]"), null);
    const trial = page.waitForResponse(res => res.url().endsWith("/index/rehearse"));
    await page.$eval(rehearse, button => button.click());
    await page.waitForSelector(".swal2-confirm", { visible: true });
    await page.$eval(".swal2-confirm", button => button.click());
    assert.equal((await trial).status(), 200);
    await page.waitForSelector("[data-db-lab-result]");
    assert.match(await page.$eval("[data-db-lab-result]", node => node.textContent), /Median of 3 runs/);
    assert.equal((await collection.listIndexes().toArray()).length, 2);
    await tab(page, "advisor");
    await ready(page);
    assert.equal(await page.$("[data-db-lab]"), null);
    await page.close();
  }
);
