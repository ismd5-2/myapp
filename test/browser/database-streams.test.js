"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { databaseBrowser, browserOptions, matrix } = require("../helpers/database-browser");
const { httpClient } = require("../helpers/core-client");
const queue = require("../../services/jobQueue");
test(
  "DB10 browser streams CSV mapping and typed inserts, downloads masked exports and handles reconnect in 12 layouts",
  { ...browserOptions, timeout: 340000 },
  async t => {
    const { open, database, account, base, collection } = await databaseBrowser(t, "streams", [
      { _id: 1, label: "old", accessToken: "private" }
    ]);
    const box = "[data-db-streams] ";
    const click = (page, selector) => page.$eval(selector, el => el.click());
    async function accept(page) {
      await page.waitForSelector(".swal2-confirm", { visible: true });
      await click(page, ".swal2-confirm");
      await page.waitForSelector(".swal2-confirm", { hidden: true });
    }
    async function send(page) {
      const result = page.waitForResponse(res => res.url().endsWith("/streams/start"));
      await click(page, box + "[data-db-scan]");
      await accept(page);
      const response = await result;
      assert.equal(response.status(), 202);
      return (await response.json()).data;
    }
    const read = (page, id, suffix = "") =>
      page.evaluate(
        async path => {
          const res = await fetch(path, { credentials: "same-origin" });
          return { status: res.status, text: await res.text(), hash: res.headers.get("Content-Digest") };
        },
        "/api/admin/core/database-explorer/streams/download?id=" + id + suffix
      );
    let downloaded;
    await queue.init();
    try {
      await matrix(open, async (page, { width, theme, language }) => {
        await page.waitForSelector(box + "summary");
        await click(page, box + "summary");
        await page.$eval(box + "[data-db-stream=file]", input => {
          const transfer = new DataTransfer();
          transfer.items.add(
            new File(["serial,name\n9007199254740999,example\nbad,ignored\n"], "source.csv", { type: "text/csv" })
          );
          input.files = transfer.files;
          input.dispatchEvent(new Event("change"));
        });
        assert.equal(await page.$eval(box + "[data-db-stream=format]", el => el.value), "csv");
        await click(page, box + "[data-db-add-mapping]");
        await page.type(box + "[data-db-stream=from]", "serial");
        await page.type(box + "[data-db-stream=to]", "count");
        await page.select(box + "[data-db-stream=type]", "long");
        const scan = await send(page);
        await page.waitForSelector(box + "[data-db-apply]");
        const preview = await page.$eval("[data-db-transfer-sample]", el => el.textContent);
        assert.match(preview, /9007199254740999/);
        assert.doesNotMatch(preview, /private|ignored|example/);
        assert.equal(await collection.countDocuments(), 1);
        if (width === 1280 && theme === "dark" && language === "en") {
          const report = await read(page, scan.id, "&report=1");
          assert.equal(report.status, 200);
          assert.match(report.text, /3,rejected,type/);
          await page.evaluate(() => window.App.socket?.disconnect());
          await click(page, "[data-db-apply]");
          await page.waitForSelector(".swal2-input", { visible: true });
          await page.type(".swal2-input", database + ".records");
          const write = page.waitForResponse(res => res.url().endsWith("/streams/apply"));
          await click(page, ".swal2-confirm");
          await page.waitForSelector(".swal2-popup:not(.swal2-hide) .swal2-confirm", { visible: true });
          await click(page, ".swal2-confirm");
          assert.equal((await write).status(), 202);
          await page.evaluate(() => window.App.socket?.connect());
          await page.waitForFunction(
            () =>
              !document.querySelector("[data-db-apply]") &&
              document.querySelector("[data-db-streams] [data-db-job-status=partial]")
          );
          const added = await collection.findOne({ count: { $exists: true } }, { promoteValues: false });
          assert.equal(added.count.toString(), "9007199254740999");
          assert.equal(added.count._bsontype, "Long");
          await page.select(box + "[data-db-stream=action]", "export");
          await page.select(box + "[data-db-stream=source]", "all");
          await page.select(box + "[data-db-stream=format]", "json");
          downloaded = await send(page);
          await page.waitForSelector("[data-db-file-download]");
          const data = await read(page, downloaded.id);
          assert.equal(data.status, 200);
          assert.match(data.hash, /^sha-256=:/);
          assert.doesNotMatch(data.text, /private/);
          assert.match(data.text, /REDACTED/);
          assert.equal(JSON.parse(data.text).length, 2);
        }
      });
    } finally {
      await queue.drain();
    }
    const reader = await account("streams_reader", ["database.read", "database.documents.read"]);
    const page = await open({ token: reader });
    await page.waitForSelector("[data-db-documents] [data-db-record]");
    assert.equal(await page.$("[data-db-streams]"), null);
    const api = await httpClient(base, reader);
    assert.equal((await api.request("/api/admin/core/database-explorer/streams/open", "POST", {})).status, 403);
    assert.equal((await read(page, downloaded.id)).status, 403);
    await page.close();
  }
);
