"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { databaseBrowser, browserOptions, matrix } = require("../helpers/database-browser");
const Template = require("../../models/DatabaseQueryTemplate");
const User = require("../../models/User");

test(
  "DB7 library restores parameters, relative dates, field hints, masked export and current grants in both languages",
  { ...browserOptions, timeout: 360000 },
  async t => {
    const { open, account } = await databaseBrowser(t, "queries", [
      { _id: 1, time: new Date(), status: "error", note: "user-entered", password: "private-key" },
      { _id: 2, time: new Date(Date.now() - 2 * 86400000), status: "error", note: "user-entered" }
    ]);
    const scope = "[data-db-workbench] ";
    const page = await open();
    await page.waitForSelector("[data-db-library]");
    await page.waitForSelector("[data-db-documents] [data-db-record]");
    await page.evaluate(() => {
      const wb = document.querySelector("[data-db-workbench]");
      const add = wb.querySelector(".btn-light-primary");
      for (const [name, op, value] of [
        ["status", "eq", "error"],
        ["time", "last24h", ""],
        ["note", "eq", "user-entered"]
      ]) {
        add.click();
        const row = [...wb.querySelectorAll("[data-query-condition]")].at(-1);
        const [field, input] = row.querySelectorAll("input");
        field.value = name;
        field.dispatchEvent(new Event("change"));
        const operator = row.querySelector("select");
        operator.value = op;
        operator.dispatchEvent(new Event("change"));
        input.value = value;
      }
    });
    await page.focus(scope + "[data-query-condition] input");
    assert.ok(await page.$(scope + "datalist option[value=time]"));
    await page.$eval("[data-db-library] summary", node => node.click());
    await page.$eval("[data-db-save-query]", node => node.click());
    await page.waitForSelector(".swal2-input", { visible: true });
    const saved = page.waitForResponse(x => x.url().endsWith("/library/save"));
    await page.$eval(".swal2-input", node => (node.value = "Lỗi VPS 24 giờ qua"));
    await page.$eval(".swal2-confirm", node => node.click());
    assert.equal((await saved).status(), 200);
    await page.waitForSelector("[data-db-template]");
    assert.doesNotMatch(JSON.stringify(await Template.find().lean()), /user-entered|private-key/);
    await page.$eval("[data-db-template] .dropdown-item:nth-child(5)", node => node.click());
    await page.waitForSelector(".swal2-confirm", { visible: true });
    const share = page.waitForResponse(x => x.url().endsWith("/library/share"));
    await page.$eval(".swal2-confirm", node => node.click());
    assert.equal((await share).status(), 200);
    await page.$eval("[data-run-query]", node => node.click());
    await page.waitForSelector("[data-export-query]:enabled");
    const exported = page.waitForResponse(x => x.url().endsWith("/workbench/export"));
    await page.$eval("[data-export-query]", node => node.click());
    const response = await exported;
    assert.equal(response.status(), 200);
    const downloaded = await response.json();
    assert.equal(downloaded.data.items.length, 1);
    assert.equal(downloaded.data.items[0].password, "[REDACTED]");
    await page.close();
    const token = await account("reports", ["database.read", "database.query.read"]);
    let previous = 0;
    await matrix(
      open,
      async (tab, { width, language, theme }) => {
        await tab.waitForSelector("[data-db-library]");
        await tab.$eval("[data-db-library] summary", node => node.click());
        await tab.waitForSelector("[data-db-template]");
        await tab.$eval("[data-db-template] .btn-link", node => node.click());
        await tab.waitForSelector("[data-parameter=p1]");
        assert.equal(await tab.$eval("[data-parameter=p1]", node => node.value), "");
        await tab.$eval("[data-parameter=p1]", node => (node.value = "user-entered"));
        const query = tab.waitForResponse(x => x.url().endsWith("/workbench/query"));
        await tab.$eval("[data-run-query]", node => node.click());
        const response = await query;
        assert.equal(response.status(), 200);
        const sent = JSON.parse(response.request().postData());
        assert.ok(sent.clock.at > previous);
        previous = sent.clock.at;
        await tab.waitForSelector(scope + "[data-db-record]");
        assert.equal((await tab.$$(scope + "[data-db-record]")).length, 1);
        assert.ok(await tab.$(scope + '[data-db-record="1"]'));
        assert.equal(await tab.$("[data-export-query]"), null);
        assert.equal(await tab.$("[data-db-documents]"), null);
        assert.doesNotMatch(await tab.$eval(scope.trim(), n => n.innerText), /private-key/);
        if (width === 1280 && language === "en" && theme === "dark") {
          await User.updateOne({ username: "reports" }, { $set: { "permissions.admin": ["database.read"] } });
          const rejected = await tab.evaluate(async body => {
            try {
              await App.request("/api/admin/core/database-explorer/workbench/query", { method: "POST", body });
              return 200;
            } catch (error) {
              return error.status;
            }
          }, sent);
          assert.equal(rejected, 403);
          // Recreating the UI table also checks the query grant before loading its first page.
          const forbidden = tab.waitForResponse(x =>
            x.url().includes("/table-presentation?table=admin.database-query")
          );
          await tab.$eval("[data-run-query]", node => node.click());
          assert.equal((await forbidden).status(), 403);
        }
      },
      token
    );
  }
);
