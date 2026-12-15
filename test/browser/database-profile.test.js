"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { databaseBrowser, browserOptions, matrix } = require("../helpers/database-browser");
test(
  "DB8 browser shows 90% presence, 5 nulls and 10 missing values, reads a comparison and supplies DB7 suggestions",
  { ...browserOptions, timeout: 340000 },
  async t => {
    const { open, collection } = await databaseBrowser(
      t,
      "structure",
      Array.from({ length: 100 }, (_, i) => ({
        _id: i,
        ...(i < 10 ? {} : { name: i < 15 ? null : "Item " + i }),
        data: { score: i },
        accessToken: "hidden-token"
      }))
    );
    const selector = "[data-db-profile] ";
    await matrix(open, async (page, { width, language, theme }) => {
      await page.waitForSelector(selector + "summary");
      await page.$eval(selector + "summary", summary => summary.click());
      await page.waitForSelector(selector + "[data-db-sample]:enabled");
      const read = page.waitForResponse(res => res.url().endsWith("/database-explorer/profile"));
      await page.$eval(selector + "[data-db-sample]", button => button.click());
      const response = await read;
      assert.equal(response.status(), 200);
      const row = selector + '[data-db-path="name"]';
      await page.waitForSelector(row);
      const cells = await page.$eval(row, el => Array.from(el.cells, cell => cell.innerText));
      assert.equal(cells[2], "90 (90%)");
      assert.equal(cells[3], "5");
      assert.equal(cells[4], "10");
      assert.doesNotMatch(await page.$eval(selector.trim(), el => el.textContent), /hidden-token|accessToken/);
      await page.focus("[data-query-fields]");
      assert.ok(await page.$('[data-db-workbench] datalist option[value="data.score"]'));
      if (width === 1280 && language === "en" && theme === "dark") {
        await page.waitForFunction(
          () => document.querySelector("[data-db-profile-field=compare]")?.value.length === 24
        );
        await collection.updateOne({ _id: 17 }, { $set: { name: 1 } });
        await page.$eval(selector + "[data-db-sample]", button => button.click());
        await page.waitForFunction(sel => document.querySelector(sel)?.textContent.includes("Types changed"), {}, row);
      }
    });
  }
);
