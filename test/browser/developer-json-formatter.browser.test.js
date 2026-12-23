"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const os = require("node:os");
const puppeteer = require("puppeteer-core");

const root = path.resolve(__dirname, "../..");
const addons = path.join(root, "examples/addons");
const files = {
  "/ui.js": path.join(addons, "developer-toolbox/ui.js"),
  "/api/addons/developer-toolbox/assets/assets/workbench.js": path.join(
    addons,
    "developer-toolbox/assets/workbench.js"
  ),
  "/api/addons/developer-toolbox/assets/assets/composite-ui.js": path.join(addons, "_shared/assets/composite-ui.js"),
  "/api/addons/developer-toolbox/assets/assets/json-formatter.js": path.join(
    addons,
    "developer-toolbox/assets/json-formatter.js"
  ),
  "/api/addons/developer-toolbox/assets/components/url-codec/assets/client-internet-tools.js": path.join(
    addons,
    "_shared/assets/client-internet-tools.js"
  )
};
async function click(page, text) {
  await page.evaluate(label => {
    const button = [...document.querySelectorAll('[data-addon-page="json-tools"] button')].find(
      candidate => candidate.textContent.trim() === label
    );
    if (!button) throw new Error("Missing button: " + label);
    button.click();
  }, text);
}
const output = page => page.$eval("textarea[readonly]", textarea => textarea.value);

test("Developer Toolbox JSON formatter Chromium integration, i18n and mobile", { timeout: 110000 }, async t => {
  const server = http.createServer((request, response) => {
    const prefix = "/api/addons/developer-toolbox/assets/";
    const relative = request.url.startsWith(prefix) ? request.url.slice(prefix.length) : "";
    const safeRelative = relative && /^[A-Za-z0-9_./-]+$/.test(relative) && !relative.includes("..");
    const fallbackAsset = safeRelative ? path.join(addons, "developer-toolbox", relative) : null;
    const asset = files[request.url] || (fallbackAsset && fs.existsSync(fallbackAsset) ? fallbackAsset : null);
    if (asset) {
      response.setHeader("Content-Type", "text/javascript;charset=utf-8");
      response.end(fs.readFileSync(asset));
      return;
    }
    if (request.url.startsWith(prefix)) {
      response.statusCode = 404;
      response.end("Missing script");
      return;
    }
    if (request.url === "/public.json") {
      response.setHeader("Content-Type", "application/json");
      response.end('{"source":"url","values":[1,2,3]}');
      return;
    }
    const lang = request.url.includes("lang=en") ? "en" : "vi";
    response.setHeader("Content-Type", "text/html;charset=utf-8");
    response.end(
      '<!doctype html><html data-bs-theme="light"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>' +
        '<section data-addon-page="developer-toolbox" data-lang="' +
        lang +
        '" data-addon-revision="lab">' +
        "<div data-addon-mount></div></section>" +
        "<script>window.App={ui:{unmount(){}},unmountAddon(){},addonLimit(root,key,limit){return limit}};</script>" +
        '<script src="/ui.js"></script></body></html>'
    );
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "json417-chromium-"));
  const upload = path.join(temp, "fixture.json");
  fs.writeFileSync(upload, '{"from":"file","unicode":"Xin chào"}');
  try {
    for (const lang of ["vi", "en"]) {
      for (const width of [320, 390, 1280]) {
        await t.test(lang + " " + width + "px", async () => {
          const page = await browser.newPage();
          const errors = [];
          page.on("pageerror", error => errors.push(error.message));
          try {
            await page.setViewport({ width, height: 850 });
            await page.goto(base + "/?lang=" + lang, { waitUntil: "domcontentloaded" });
            await page.waitForSelector('[data-tool-id="json-tools"]', { timeout: 10000 });
            // The Workbench sidebar is independently scrollable on mobile; DOM click
            // avoids Puppeteer scrolling across a re-rendered, async-loading tab list.
            await page.$eval('[data-tool-id="json-tools"]', tab => tab.click());
            await page.waitForSelector('[data-addon-page="json-tools"] textarea:not([readonly])', { timeout: 10000 });
            const tr = (vi, en) => (lang === "vi" ? vi : en);
            await page.$eval("textarea:not([readonly])", el => {
              el.value = '{"x":"<img src=x onerror=alert(1)>","num":1}';
            });
            await click(page, tr("Định dạng JSON", "Format JSON"));
            assert.equal(JSON.parse(await output(page)).num, 1);
            assert.equal((await page.$$("img")).length, 0);

            await click(page, tr("Dạng cây", "Tree view"));
            assert.ok((await page.$$("details")).length > 0);
            await click(page, tr("JSON đã định dạng", "Formatted JSON"));

            await page.$eval("textarea:not([readonly])", el => {
              el.value = "{bare:'value',list:[1,2,],flag:True}";
            });
            await click(page, tr("Sửa JSON", "Fix JSON"));
            assert.equal(JSON.parse(await output(page)).flag, true);

            await page.$eval("textarea:not([readonly])", el => {
              el.value = '{"bad":}';
            });
            await click(page, tr("Kiểm tra", "Validate"));
            const errorText = await page.$eval(".alert-danger", el => el.textContent);
            assert.ok(errorText.includes(tr("JSON không hợp lệ", "Invalid JSON")));

            await page.$eval("textarea:not([readonly])", el => {
              el.value = "null";
            });
            await click(page, tr("Kiểm tra", "Validate"));
            assert.equal(await output(page), "null");

            await page.select('[data-addon-page="json-tools"] select', "4");
            await page.$eval("textarea:not([readonly])", el => {
              el.value = '{"a":1}';
            });
            await click(page, tr("Định dạng JSON", "Format JSON"));
            assert.ok((await output(page)).includes('\n    "a"'));

            await page.$eval(
              'input[type="url"]',
              (el, value) => {
                el.value = value;
              },
              base + "/public.json"
            );
            await click(page, tr("Tải URL", "Load URL"));
            await page.waitForFunction(() =>
              document.querySelector("textarea:not([readonly])").value.includes('"source":"url"')
            );

            const file = await page.$('input[type="file"]');
            await file.uploadFile(upload);
            await page.waitForFunction(() =>
              document.querySelector("textarea:not([readonly])").value.includes('"from":"file"')
            );
            await click(page, tr("Định dạng JSON", "Format JSON"));
            assert.equal(JSON.parse(await output(page)).unicode, "Xin chào");
            await page.evaluate(() => {
              document.documentElement.dataset.bsTheme = "dark";
            });
            assert.equal(await page.evaluate(() => document.documentElement.dataset.bsTheme), "dark");
            assert.deepEqual(errors, []);
          } finally {
            await page.close();
          }
        });
      }
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
