"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { databaseBrowser, browserOptions, matrix } = require("../helpers/database-browser");
const queue = require("../../services/jobQueue");
const jobs = require("../../services/databaseJobs");
const { httpClient } = require("../helpers/core-client");

test(
  "DB9 previews and cancels in both languages, executes through CoreJob, reloads and restricts commands",
  { ...browserOptions, timeout: 340000 },
  async t => {
    const { open, account, base, collection } = await databaseBrowser(t, "batch", [
      { _id: 1, label: "one", password: "must-not-leak" },
      { _id: 2, label: "two" }
    ]);
    const click = (page, selector) => page.$eval(selector, el => el.click());
    async function send(page, selector, path, status = 200) {
      await click(page, selector);
      await page.waitForSelector(".swal2-confirm", { visible: true });
      const response = page.waitForResponse(res => res.url().endsWith(path));
      await click(page, ".swal2-confirm");
      const res = await response;
      assert.equal(res.status(), status);
      await page.waitForSelector(".swal2-confirm", { hidden: true });
      return (await res.json()).data;
    }
    const box = "[data-db-batches] ";
    let example;
    await matrix(open, async (page, { language, theme, width }) => {
      await page.waitForSelector("[data-db-mark]");
      await click(page, box + "summary");
      await click(page, "[data-db-mark-page]");
      await page.select("[data-db-batch-input=operation]", "set");
      await page.type("[data-db-batch-input=field]", "label");
      await page.type("[data-db-batch-input=value]", "both");
      const job = await send(page, "[data-db-batch-preview]", "/batch/preview", 201);
      assert.equal(job.eligible, 2);
      assert.equal(job.rows.length, 2);
      example = job;
      await page.waitForSelector("[data-db-batch-rows] tbody tr");
      assert.doesNotMatch(await page.$eval(box.trim(), node => node.textContent), /must-not-leak/);
      assert.equal(await collection.countDocuments({ label: "both" }), 0);
      if (language === "en" && theme === "dark" && width === 1280) {
        await queue.init();
        try {
          await send(page, "[data-db-job-action=execute]", "/jobs/execute");
          await page.waitForSelector("[data-db-job-status=completed]");
          assert.equal(await collection.countDocuments({ label: "both" }), 2);
          assert.equal((await jobs.get(job.id)).processed, 2);
          await page.waitForSelector("[data-db-undo]");
          await click(page, box + "summary");
          await click(page, box + "summary");
          await page.waitForSelector("[data-db-batch-rows] tbody tr");
          await click(page, '[data-db-documents-table] [data-db-record="1"] a');
          const history = "[data-db-document-detail]";
          await page.waitForSelector(history, { visible: true });
          await page.waitForSelector("[data-db-compare]");
          await click(page, "[data-db-compare]");
          await page.waitForSelector(history + " input[type=checkbox]");
          assert.match(await page.$eval(history, node => node.textContent), /one.*→.*both/);
        } finally {
          await queue.drain();
        }
      } else {
        const result = await send(page, "[data-db-job-action=cancel]", "/jobs/cancel");
        assert.equal(result.status, "cancelled");
        await page.waitForSelector("[data-db-job-status=cancelled]");
      }
    });
    const reader = await account("batch_reader", ["database.read", "database.documents.read"]);
    const page = await open({ token: reader });
    await page.waitForSelector("[data-db-documents-table] [data-db-record]");
    assert.equal(await page.$("[data-db-mark]"), null);
    assert.equal(await page.$("[data-db-batches]"), null);
    const api = await httpClient(base, reader);
    for (const [path, method, body] of [
      ["jobs/detail?id=" + example.id, "GET"],
      ["batch/preview", "POST", {}],
      ["jobs/execute", "POST", { id: example.id, digest: example.digest }]
    ]) {
      assert.equal((await api.request("/api/admin/core/database-explorer/" + path, method, body)).status, 403);
    }
    await page.close();
  }
);
