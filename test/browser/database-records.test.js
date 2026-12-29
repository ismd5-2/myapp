"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { databaseBrowser, browserOptions } = require("../helpers/database-browser");

test(
  "DB6 preserves table state, isolates preferences and checks revisions on direct edits",
  browserOptions,
  async t => {
    const { open, collection, account } = await databaseBrowser(t, "records", [
      { _id: 1, name: "First row", count: 9, password: "private-fixture", nested: { labels: ["one", "two"] } },
      { _id: 2, name: "Second row", count: 12, date: new Date("2026-02-01Z") },
      ...Array.from({ length: 19 }, (_, index) => ({ _id: index + 3, name: "Row " + (index + 3), count: 0 }))
    ]);
    const documents = "[data-db-documents] ";
    const table = "[data-db-documents-table] ";
    const view = documents + "[data-db-view]";
    const row = table + '[data-db-record="1"]';
    const page = await open();
    await page.waitForSelector(row);
    assert.equal(await page.$eval(view + ' option[value="table"]', node => node.textContent), "Bảng");
    await page.$eval('[data-db-collection="records"] [data-db-pin]', node => node.click());
    await page.$eval(documents + "details > summary", node => node.click());
    const columnSearch = documents + "[data-db-column-search]";
    const columnBoxes = documents + "[data-db-columns] input[type=checkbox]";
    await page.waitForSelector(documents + "details input[type=number]");
    let reads = 0;
    page.on("request", request => {
      if (request.url().includes("/database-explorer/documents?")) reads++;
    });
    await page.type(columnSearch, "CoUn");
    assert.equal(await page.$$eval(columnBoxes, boxes => boxes.length), 1);
    await page.$eval(documents + "[data-db-columns] input[type=number]", node => {
      node.value = "222";
      node.dispatchEvent(new Event("change"));
    });
    assert.equal(await page.$eval(row + ' [data-db-field="count"]', node => node.style.width), "222px");
    await page.$eval(columnBoxes, node => node.click());
    assert.equal(await page.$(row + ' [data-db-field="count"]'), null);
    await page.type(columnSearch, "xyz");
    assert.ok(await page.$(documents + '[data-db-columns] [role="status"]'));
    await page.$eval(documents + "[data-db-reset-columns]", node => node.click());
    assert.equal(await page.$eval(columnSearch, node => node.value), "");
    assert.equal(await page.$eval(row + ' [data-db-field="count"]', node => node.style.width), "168px");
    await page.$$eval(columnBoxes, boxes => boxes.forEach(box => box.click()));
    const showColumns = documents + "[data-db-show-columns]";
    await page.waitForSelector(showColumns, { visible: true });
    await page.click(showColumns);
    assert.equal(await page.$$eval(columnBoxes, boxes => boxes.every(box => box.checked)), true);
    await page.$eval(documents + "details input[type=number]", node => {
      node.value = "218";
      node.dispatchEvent(new Event("change"));
    });
    await page.$eval(documents + "details input[type=checkbox]", node => node.click());
    assert.equal(await page.$(row + ' [data-db-field="name"]'), null);
    assert.equal(await page.$(row + ' [data-db-edit-cell="password"]'), null);
    await page.select(view, "json");
    const json = await page.$eval(row + " code", node => JSON.parse(node.textContent));
    assert.equal(json.name, "First row");
    assert.equal(json.password, "[REDACTED]");
    await page.select(view, "tree");
    await page.$eval(row + " summary", node => node.click());
    await page.waitForFunction(selector => document.querySelector(selector).textContent.includes("nested"), {}, row);
    await page.select(view, "table");
    assert.equal(reads, 0);
    assert.equal(await page.$(row + ' [data-db-field="name"]'), null);
    await page.$eval(documents + "details input[type=checkbox]", node => node.click());
    await page.$eval(documents + "details > summary", node => node.click());
    assert.equal(await page.$eval(row + ' [data-db-field="name"]', node => node.style.width), "218px");

    async function submitCount(value, status, target = row) {
      await page.$eval(target + ' [data-db-edit-cell="count"]', node => node.click());
      await page.$eval(
        '[data-db-cell-input="count"]',
        (control, value) => {
          control.value = value;
          control.form.requestSubmit();
        },
        value
      );
      await page.waitForSelector(".swal2-confirm", { visible: true });
      const response = page.waitForResponse(res => res.url().endsWith("/document/update"));
      await page.$eval(".swal2-confirm", button => button.click());
      assert.equal((await response).status(), status);
      await page.waitForSelector(".swal2-confirm", { hidden: true });
    }
    await submitCount("42", 200);
    await page.waitForFunction(
      selector => document.querySelector(selector)?.textContent === "42",
      {},
      row + ' [data-db-copy-field="count"]'
    );
    const after = await collection.findOne({ _id: 1 });
    assert.equal(after.count, 42);
    assert.equal(after.password, "private-fixture");
    assert.deepEqual(after.nested.labels, ["one", "two"]);
    await collection.updateOne({ _id: 1 }, { $set: { count: 78 } });
    await submitCount("43", 409);
    await page.waitForFunction(() =>
      document.querySelector("[data-db-field=count] [role=alert]")?.textContent.includes("78")
    );
    assert.equal((await collection.findOne({ _id: 1 })).count, 78);
    assert.equal(await page.evaluate(() => document.body.textContent.includes("private-fixture")), false);
    const query = "[data-db-workbench] ";
    const firstResult = query + "tbody tr:first-child";
    await page.waitForSelector(query + "[data-query-fields]");
    // SweetAlert restores focus to the previous editor after the close transition.
    await page.waitForFunction(() => !document.querySelector(".swal2-popup:not(.swal2-toast)"));
    await page.focus(query + "[data-query-fields]");
    await page.keyboard.sendCharacter("name");
    assert.equal(await page.$eval(query + "[data-query-fields]", node => node.value), "name");
    const sorted = page.waitForResponse(res => res.url().endsWith("/workbench/query"));
    await page.$eval(table + '[data-db-column="count"] .dropdown-item:last-child', node => node.click());
    const sent = JSON.parse((await sorted).request().postData());
    assert.deepEqual(sent.fields, ["name"]);
    assert.deepEqual(sent.sort, [{ field: "count", direction: -1 }]);
    await page.waitForSelector(firstResult + ' [data-db-field="name"]');
    assert.equal(await page.$(firstResult + ' [data-db-field="count"]'), null);
    const full = page.waitForResponse(res => res.url().includes("/database-explorer/document?"));
    await page.$eval(firstResult + " a", link => link.click());
    assert.equal((await full).status(), 200);
    await page.waitForSelector("[data-db-document-detail].show");
    const details = await page.$eval("[data-db-document-detail] pre", node => JSON.parse(node.textContent));
    assert.equal(details.count, 78);
    assert.equal(details.password, "[REDACTED]");
    await page.$eval("[data-db-document-detail] button", node => node.click());
    await page.waitForSelector("[data-db-document-detail]", { hidden: true });
    assert.equal(await page.$eval(query + "[data-query-fields]", node => node.value), "name");
    await page.$eval(query + '[data-db-column="name"] .dropdown-item', node => node.click());
    assert.equal(await page.$eval(query + "[data-query-condition]:last-child input", node => node.value), "name");
    const last = table + '[data-db-record="21"]';
    await page.$eval(documents + '[data-table-page="last"]', node => node.click());
    await page.waitForSelector(last);
    await submitCount("7", 200, last);
    await page.waitForFunction(
      selector => document.querySelector(selector)?.textContent === "7",
      {},
      last + ' [data-db-copy-field="count"]'
    );
    assert.equal(await page.$eval(documents + '[data-table-page="current"]', node => node.textContent), "2");
    // Navigate away mid-transition, before Bootstrap has released its drawer.
    await page.$eval(last + " a", link => {
      link.click();
      const detail = document.querySelector("[data-db-document-detail]");
      window.drawerReleased = false;
      detail.addEventListener("hidden.bs.offcanvas", () => {
        window.drawerReleased = !bootstrap.Offcanvas.getInstance(detail) || !detail.isConnected;
      });
      detail.querySelector("button").click();
      document.querySelector("[data-db-back]").click();
    });
    await page.waitForFunction(() => window.drawerReleased && !document.querySelector("[data-db-documents]"));
    await page.close();

    for (const [width, language, theme] of [
      [320, "vi", "dark"],
      [390, "en", "light"],
      [1280, "en", "dark"]
    ]) {
      const mobile = await open({ width, language, theme });
      await mobile.waitForSelector(row);
      assert.equal(
        await mobile.$eval(view + ' option[value="table"]', node => node.textContent),
        language === "en" ? "Table" : "Bảng"
      );
      assert.equal(await mobile.$eval(row + ' [data-db-field="name"]', node => node.style.width), "218px");
      assert.ok(await mobile.$('aside [data-db-pin="records"][aria-pressed=true]'));
      await mobile.$eval(row + " a", link => link.click());
      await mobile.waitForSelector("[data-db-document-detail].show");
      assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await mobile.$eval("[data-db-document-detail] button", button => button.click());
      await mobile.waitForSelector("[data-db-document-detail]", { hidden: true });
      await mobile.close();
    }

    const token = await account("records_reader", ["database.read", "database.documents.read"]);
    const reader = await open({ token });
    await reader.waitForSelector(row);
    assert.equal(await reader.$("aside [data-db-pin]"), null);
    assert.equal(await reader.$eval(row + ' [data-db-field="name"]', node => node.style.width), "168px");
    assert.equal(await reader.$("[data-db-edit-cell]"), null);
    assert.equal(await reader.$(table + "thead button"), null);
  }
);
