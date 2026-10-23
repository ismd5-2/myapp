"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const puppeteer = require("puppeteer-core");

const root = path.resolve(__dirname, "../..");
test(
  "UI3 loads real Metronic DataTables on demand for static tables; refuses competing remote owner",
  { timeout: 55000 },
  async () => {
    const routes = {
      "/plugins/global/plugins.bundle.js": "public/plugins/global/plugins.bundle.js",
      "/plugins/custom/datatables/datatables.bundle.js": "public/plugins/custom/datatables/datatables.bundle.js",
      "/plugins/custom/datatables/datatables.bundle.css": "public/plugins/custom/datatables/datatables.bundle.css",
      "/js/ui-components.js": "public/js/ui-components.js"
    };
    const hits = [];
    const server = http.createServer((req, res) => {
      const src = routes[req.url];
      if (src) {
        hits.push(req.url);
        res.setHeader("Content-Type", src.endsWith(".css") ? "text/css" : "text/javascript");
        fs.createReadStream(path.join(root, src)).pipe(res);
        return;
      }
      res.setHeader("Content-Type", "text/html");
      res.end(
        '<!doctype html><html><head><script src="/plugins/global/plugins.bundle.js"></script>' +
          "<script>window.App={t:k=>k,infiniteTable:()=>({check(){},destroy(){}})}</script>" +
          '<script src="/js/ui-components.js"></script></head><body>' +
          '<table id="static"><thead><tr><th>Name</th></tr></thead><tbody><tr><td>A</td></tr><tr><td>B</td></tr><tr><td>C</td></tr></tbody></table>' +
          '<table id="remote"><thead><tr><th>Name</th></tr></thead><tbody><tr><td>X</td></tr></tbody></table>' +
          "</body></html>"
      );
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const browser = await puppeteer.launch({
      executablePath: process.env.CHROME_PATH || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto("http://127.0.0.1:" + server.address().port, { waitUntil: "load" });
      const result = await page.evaluate(async () => {
        const table = document.querySelector("#static");
        const owner = {
          tasks: [],
          onCleanup(fn) {
            this.tasks.push(fn);
          }
        };
        const wrapped = await App.ui.staticDataTable(table, { ordering: true, searching: true, owner });
        const paging = wrapped.instance.settings()[0].oFeatures.bPaginate;
        const all = wrapped.instance.rows().count();
        wrapped.instance.search("B").draw();
        const matched = wrapped.instance.rows({ search: "applied" }).count();
        const duplicateRefused = await App.ui.staticDataTable(table).then(
          () => false,
          () => true
        );
        const remote = document.querySelector("#remote");
        remote.dataset.appInfiniteRemote = "1";
        const conflictingOwnerRefused = await App.ui.staticDataTable(remote).then(
          () => false,
          () => true
        );
        owner.tasks.forEach(fn => fn());
        return {
          jquery: jQuery.fn.jquery,
          plugin: typeof jQuery.fn.DataTable,
          paging,
          all,
          matched,
          duplicateRefused,
          conflictingOwnerRefused,
          destroyed: !jQuery.fn.DataTable.isDataTable(table)
        };
      });
      assert.equal(result.plugin, "function");
      assert.equal(result.paging, false);
      assert.equal(result.all, 3);
      assert.equal(result.matched, 1);
      assert.equal(result.duplicateRefused, true);
      assert.equal(result.conflictingOwnerRefused, true);
      assert.equal(result.destroyed, true);
      assert.equal(hits.filter(url => url.endsWith("datatables.bundle.js")).length, 1);
      assert.equal(hits.filter(url => url.endsWith("datatables.bundle.css")).length, 1);
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      await browser.close();
      await new Promise(resolve => server.close(resolve));
    }
  }
);
