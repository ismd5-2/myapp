"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const puppeteer = require("puppeteer-core");
const project = path.resolve(__dirname, "../..");
const addon = process.env.TOOLBOX_SOURCE_ROOT || path.join(project, "examples/addons/developer-toolbox");
const shared = process.env.TOOLBOX_SHARED_ASSET_ROOT || path.join(project, "examples/addons/_shared/assets");
const chrome = process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser";
const componentPaths = {
  "client-internet-tools.js": "client-internet-tools.js",
  "security-client-tools.js": "security-client-tools.js",
  "developer-tools.js": "developer-tools.js",
  "content-media-tools.js": "content-media-tools.js",
  "web-inspector-tools.js": "web-inspector-tools.js"
};
function sourceFile(url) {
  const prefix = "/api/addons/developer-toolbox/assets/";
  if (url === "/ui.js") return path.join(addon, "ui.js");
  if (!url.startsWith(prefix)) return null;
  const file = decodeURIComponent(url.slice(prefix.length));
  if (file.includes("..") || !/^[a-zA-Z0-9_./-]+$/.test(file)) return null;
  if (file.startsWith("components/")) {
    const name = path.basename(file);
    if (!componentPaths[name]) return null;
    const provided = path.join(addon, file);
    return fs.existsSync(provided) ? provided : path.join(shared, componentPaths[name]);
  }
  return path.join(addon, file);
}
function fixture(lang) {
  return (
    '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
    '<section data-addon-page="developer-toolbox" data-lang="' +
    lang +
    '"><div data-addon-mount></div></section>' +
    '<script>window.App={toast(){},actionMenu(){let b=document.createElement("button");b.textContent="Actions";return b;},unmountAddon(){},addonLimit(r,k,d){return d},ui:{unmount(){}}};</script>' +
    '<script src="/ui.js" defer></script></body></html>'
  );
}
async function select(page, id) {
  await page.waitForSelector('[data-tool-id="' + id + '"]');
  await page.click('[data-tool-id="' + id + '"]');
  await page.waitForSelector('[data-addon-page="' + id + '"]');
}
async function setField(page, which, index, value) {
  await page.$eval(
    '[data-addon-page="' + which + '"]',
    (root, p) => {
      const inputs = Array.from(root.querySelectorAll("input,textarea"));
      const el = inputs[p.index];
      if (!el) throw new Error("Missing input #" + p.index);
      el.value = p.value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    },
    { index, value }
  );
}
async function output(page, id) {
  return page.$eval('[data-addon-page="' + id + '"] textarea[readonly]', el => el.value);
}
test(
  "Developer Workbench P0 browser workflow, bilingual responsive layouts and legacy tabs",
  { timeout: 90000 },
  async () => {
    const server = http.createServer((req, res) => {
      if (req.url === "/" || req.url.startsWith("/?lang=")) {
        const lang = new URL(req.url, "http://127.0.0.1").searchParams.get("lang") === "en" ? "en" : "vi";
        res.setHeader("content-type", "text/html;charset=utf-8");
        res.end(fixture(lang));
        return;
      }
      const file = sourceFile(req.url.split("?")[0]);
      if (!file || !fs.existsSync(file)) {
        res.statusCode = 404;
        res.end("missing");
        return;
      }
      res.setHeader("content-type", "application/javascript;charset=utf-8");
      fs.createReadStream(file).pipe(res);
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const browser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width: 390, height: 800 });
      await page.goto("http://127.0.0.1:" + server.address().port, { waitUntil: "networkidle0" });
      await page.waitForFunction(() => document.querySelectorAll('[role="tab"][data-tool-id]').length === 17);
      await select(page, "json-minify");
      await setField(page, "json-minify", 0, ' { "hello": "QuangIT" } ');
      await page.click('[data-addon-page="json-minify"] .btn-primary');
      await page.waitForFunction(
        () => document.querySelector('[data-addon-page="json-minify"] textarea[readonly]')?.value.length > 0,
        { timeout: 7000 }
      );
      assert.equal(await output(page, "json-minify"), '{"hello":"QuangIT"}');
      await select(page, "json-diff");
      await page.click('[data-addon-page="json-diff"] .btn-primary');
      await page.waitForFunction(
        () => document.querySelector('[data-addon-page="json-diff"] textarea[readonly]')?.value.length > 0,
        { timeout: 7000 }
      );
      assert.equal(JSON.parse(await output(page, "json-diff"))[0].path, "/enabled");
      await select(page, "docker-compose");
      await page.click('[data-addon-page="docker-compose"] .btn-primary');
      assert.match(await output(page, "docker-compose"), /image: "nginx:alpine"/);
      await select(page, "jwt-decoder");
      await setField(page, "jwt-decoder", 0, "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.c2ln");
      await page.click('[data-addon-page="jwt-decoder"] .btn-primary');
      assert.match(await output(page, "jwt-decoder"), /NOT VERIFIED/);
      await select(page, "regex-tester");
      await setField(page, "regex-tester", 0, "(?<name>Quang)");
      await setField(page, "regex-tester", 2, "QuangIT");
      await setField(page, "regex-tester", 4, "+ QuangIT\n- 123");
      await page.click('[data-addon-page="regex-tester"] .btn-primary');
      await page.waitForFunction(
        () =>
          document.querySelector('[data-addon-page="regex-tester"] textarea[readonly]')?.value.includes('"count": 1'),
        { timeout: 6000 }
      );
      assert.match(await output(page, "regex-tester"), /"count": 1/);
      assert.equal(JSON.parse(await output(page, "regex-tester")).allCasesPassed, true);
      assert.equal(JSON.parse(await output(page, "regex-tester")).testCases.length, 2);
      await select(page, "base64-tools");
      assert.ok((await page.$eval('[data-addon-page="base64-tools"]', e => e.textContent)).length > 20);
      await page.$eval("aside input[type=search]", e => {
        e.value = "Docker";
        e.dispatchEvent(new Event("input", { bubbles: true }));
      });
      assert.equal(await page.$$eval("[data-tool-id]", els => els.length), 1);
      assert.equal(await page.$eval('[data-tool-id="docker-compose"]', el => el.tabIndex), 0);
      assert.deepEqual(errors, []);
      for (const lang of ["vi", "en"])
        for (const width of [320, 390, 1280]) {
          await page.setViewport({ width, height: 800 });
          await page.goto("http://127.0.0.1:" + server.address().port + "/?lang=" + lang, {
            waitUntil: "domcontentloaded"
          });
          await page.waitForFunction(() => document.querySelectorAll('[role="tab"][data-tool-id]').length === 17);
          for (const theme of ["light", "dark"]) {
            await page.evaluate(value => {
              document.documentElement.dataset.bsTheme = value;
            }, theme);
            await select(page, "docker-compose");
            assert.equal(
              await page.$eval('[data-addon-page="docker-compose"]', el => el.querySelectorAll("textarea").length >= 2),
              true
            );
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 3),
              true
            );
          }
        }
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      await browser.close();
      await new Promise(resolve => server.close(resolve));
    }
  }
);
