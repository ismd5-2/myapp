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
  if (url === "/metronic.css") return path.join(project, "public/css/style.bundle.css");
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
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<link rel="stylesheet" href="/metronic.css"><link rel="stylesheet" href="/api/addons/developer-toolbox/assets/assets/workbench.css"></head><body>' +
    '<section data-addon-page="developer-toolbox" data-lang="' +
    lang +
    '"><div data-addon-mount></div></section>' +
    '<script>window.App={toast(){},actionMenu(){let b=document.createElement("button");b.textContent="Actions";return b;},unmountAddon(){},addonLimit(r,k,d){return d},ui:{unmount(){}}};</script>' +
    '<script src="/ui.js" defer></script></body></html>'
  );
}
async function select(page, id) {
  await page.waitForSelector('[data-tool-id="' + id + '"]');
  await page.$eval('[data-tool-id="' + id + '"]', element => element.click());
  try {
    await page.waitForSelector('[data-addon-page="' + id + '"]', { timeout: 3500 });
  } catch (e) {
    console.log(
      "DEBUG SELECT",
      id,
      await page.evaluate(() => ({
        selected: [...document.querySelectorAll('[role="tab"][aria-selected="true"]')].map(x => x.dataset.toolId),
        status: [...document.querySelectorAll('[role="status"]')].map(x => x.textContent),
        panel: document.querySelector('[role="tabpanel"]')?.textContent.slice(0, 600)
      }))
    );
    throw e;
  }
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
        // Mirror ISMD5's enforced production CSP for this isolated Workbench fixture.
        res.setHeader(
          "content-security-policy",
          "default-src 'self'; script-src 'self' 'unsafe-inline' 'report-sample'; " +
            "style-src 'self' 'unsafe-inline'; font-src 'self' data:; " +
            "img-src 'self' data: blob:; connect-src 'self' ws: wss:; " +
            "media-src 'self' data: blob:; worker-src 'self' blob:; " +
            "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; " +
            "frame-src https://www.youtube-nocookie.com"
        );
        res.end(fixture(lang));
        return;
      }
      const file = sourceFile(req.url.split("?")[0]);
      if (!file || !fs.existsSync(file)) {
        res.statusCode = 404;
        res.end("missing");
        return;
      }
      res.setHeader(
        "content-type",
        file.endsWith(".css") ? "text/css;charset=utf-8" : "application/javascript;charset=utf-8"
      );
      fs.createReadStream(file).pipe(res);
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const browser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream"
      ]
    });
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.evaluateOnNewDocument(() => {
        window.__toolboxCspViolations = [];
        document.addEventListener("securitypolicyviolation", event => {
          window.__toolboxCspViolations.push({
            directive: event.effectiveDirective,
            blockedUri: event.blockedURI
          });
        });
      });
      await page.setViewport({ width: 390, height: 800 });
      await page.goto("http://127.0.0.1:" + server.address().port, { waitUntil: "networkidle0" });
      await page.waitForFunction(() => document.querySelectorAll('[role="tab"][data-tool-id]').length === 89);
      await select(page, "json-minify");
      await setField(page, "json-minify", 0, ' { "hello": "ISMD5" } ');
      await page.click('[data-addon-page="json-minify"] .btn-primary');
      await page.waitForFunction(
        () => document.querySelector('[data-addon-page="json-minify"] textarea[readonly]')?.value.length > 0,
        { timeout: 7000 }
      );
      assert.equal(await output(page, "json-minify"), '{"hello":"ISMD5"}');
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
      await setField(page, "regex-tester", 0, "(?<name>ISMD)");
      await setField(page, "regex-tester", 2, "ISMD5");
      await setField(page, "regex-tester", 4, "+ ISMD5\n- 123");
      await page.click('[data-addon-page="regex-tester"] .btn-primary');
      await page.waitForFunction(
        () =>
          document.querySelector('[data-addon-page="regex-tester"] textarea[readonly]')?.value.includes('"count": 1'),
        { timeout: 6000 }
      );
      assert.match(await output(page, "regex-tester"), /"count": 1/);
      assert.equal(JSON.parse(await output(page, "regex-tester")).allCasesPassed, true);
      assert.equal(JSON.parse(await output(page, "regex-tester")).testCases.length, 2);
      const newP1 = [
        "yaml-to-json",
        "yaml-to-toml",
        "json-to-yaml",
        "json-to-toml",
        "list-converter",
        "toml-to-json",
        "toml-to-yaml",
        "xml-to-json",
        "json-to-xml",
        "url-parser",
        "basic-auth",
        "http-status",
        "git-memo",
        "json-to-csv",
        "sql-formatter",
        "chmod-calculator",
        "xml-formatter",
        "yaml-viewer",
        "regex-cheatsheet",
        "ipv4-subnet",
        "ipv4-converter",
        "ipv4-range-expander",
        "ipv6-ula",
        "text-diff"
      ];
      for (const p1tool of newP1) {
        await select(page, p1tool);
        await page.click('[data-addon-page="' + p1tool + '"] .btn-primary');
        try {
          await page.waitForFunction(
            id => document.querySelector('[data-addon-page="' + id + '"] textarea[readonly]')?.value.length > 0,
            { timeout: 3000 },
            p1tool
          );
        } catch {
          const message = await page.$eval('[data-addon-page="' + p1tool + '"] [role="status"]', el => el.textContent);
          throw new Error("P1 tool " + p1tool + " failed: " + message);
        }
        const actual = await output(page, p1tool);
        assert.ok(actual.length > 0, p1tool);
      }
      const p2Tools = [
        "integer-base",
        "roman-numeral",
        "color-converter",
        "case-converter",
        "nato-alphabet",
        "text-to-binary",
        "text-to-unicode",
        "markdown-to-html",
        "html-entities",
        "device-info",
        "meta-tag-generator",
        "mime-types",
        "keycode-tester",
        "slugify",
        "html-editor",
        "safelink-decoder",
        "svg-placeholder",
        "random-port",
        "email-normalizer",
        "random-mac",
        "math-evaluator",
        "eta-calculator",
        "percentage-calculator",
        "temperature-converter",
        "lorem-ipsum",
        "text-statistics",
        "emoji-explorer",
        "string-obfuscator",
        "numeronym",
        "ascii-art",
        "iban-validator"
      ];
      for (const tool of p2Tools) {
        await select(page, tool);
        if (tool === "keycode-tester") {
          await page.focus('[data-addon-page="keycode-tester"] input');
          await page.keyboard.press("A");
          await page.waitForFunction(
            () =>
              document
                .querySelector('[data-addon-page="keycode-tester"] textarea[readonly]')
                ?.value.includes('"code": "KeyA"'),
            { timeout: 5000 }
          );
          continue;
        }
        await page.click('[data-addon-page="' + tool + '"] .btn-primary');
        try {
          await page.waitForFunction(
            id => document.querySelector('[data-addon-page="' + id + '"] textarea[readonly]')?.value.length > 0,
            { timeout: 8000 },
            tool
          );
        } catch {
          const message = await page.$eval('[data-addon-page="' + tool + '"] [role="status"]', el => el.textContent);
          throw new Error("P2 tool " + tool + " failed: " + message);
        }
        assert.ok((await output(page, tool)).length > 0, tool);
      }
      const p2Advanced = [
        "token-generator",
        "bcrypt-tool",
        "ulid-generator",
        "encryption",
        "bip39",
        "hmac-generator",
        "rsa-keypair",
        "password-strength",
        "pdf-signature-checker",
        "otp-generator",
        "qr-code",
        "wifi-qr",
        "mac-lookup",
        "benchmark-builder",
        "phone-parser"
      ];
      for (const tool of p2Advanced) {
        await select(page, tool);
        if (["bcrypt-tool", "password-strength", "otp-generator"].includes(tool)) {
          const actualType = await page.$eval(
            '[data-addon-page="' + tool + '"] input[type="password"]',
            element => element.type
          );
          assert.equal(actualType, "password", tool + " must mask secrets via native HTML input");
          const primaryField = await page.$eval('[data-addon-page="' + tool + '"] label.form-label', label => ({
            type: label.querySelector("input")?.type,
            plaintextTextarea: Boolean(label.querySelector("textarea"))
          }));
          assert.equal(primaryField.type, "password", tool + " primary input must be masked");
          assert.equal(primaryField.plaintextTextarea, false, tool + " password input is not a textarea");
        }
        if (tool === "bcrypt-tool") await setField(page, tool, 0, "test-only-password");
        if (tool === "encryption" || tool === "hmac-generator") {
          await page.$eval('[data-addon-page="' + tool + '"] input[type=password]', e => {
            e.value = "test-only-passphrase123";
          });
        }
        if (tool === "otp-generator") {
          await page.click('[data-addon-page="otp-generator"] .btn-light-primary');
        }
        if (tool === "wifi-qr") {
          await page.$eval('[data-addon-page="wifi-qr"] input[type=password]', e => {
            e.value = "test-wifi-password123";
          });
        }
        if (tool === "pdf-signature-checker") {
          await page.$eval('[data-addon-page="pdf-signature-checker"] input[type=file]', e => {
            const raw = "%PDF-1.7\\n/ByteRange [0 10 100 50]" + " ".repeat(180);
            const data = new DataTransfer();
            data.items.add(new File([raw], "test.pdf", { type: "application/pdf" }));
            e.files = data.files;
          });
        }
        await page.click('[data-addon-page="' + tool + '"] .btn-primary');
        try {
          await page.waitForFunction(
            id => document.querySelector('[data-addon-page="' + id + '"] textarea[readonly]')?.value.length > 0,
            { timeout: 15000 },
            tool
          );
        } catch {
          const msg = await page.$eval('[data-addon-page="' + tool + '"] [role="status"]', e => e.textContent);
          throw new Error("P2 advanced " + tool + " failed: " + msg);
        }
        const value = await output(page, tool);
        assert.ok(value.length > 0, tool);
        if (tool === "pdf-signature-checker") assert.match(value, /UNVERIFIED/);
        if (tool === "mac-lookup") assert.match(value, /registryEntries/);
        if (tool === "phone-parser") assert.match(value, /"valid": true/);
      }
      await select(page, "chronometer");
      await page.click('[data-addon-page="chronometer"] .btn-primary');
      await new Promise(resolve => setTimeout(resolve, 100));
      await page.click('[data-addon-page="chronometer"] .btn-light-danger');
      await page.waitForFunction(() =>
        document
          .querySelector('[data-addon-page="chronometer"] textarea[readonly]')
          ?.value.includes("elapsedMilliseconds")
      );
      await select(page, "camera-recorder");
      assert.equal(await page.$eval('[data-addon-page="camera-recorder"] video', e => e.srcObject), null);
      await page.click('[data-addon-page="camera-recorder"] .btn-primary');
      await page.waitForFunction(
        () => Boolean(document.querySelector('[data-addon-page="camera-recorder"] video')?.srcObject),
        { timeout: 8000 }
      );
      await new Promise(resolve => setTimeout(resolve, 1100));
      await page.click('[data-addon-page="camera-recorder"] .btn-light-danger');
      await page.waitForFunction(
        () => document.querySelector('[data-addon-page="camera-recorder"] .btn-light:not([disabled])') !== null,
        { timeout: 8000 }
      );
      assert.equal(await page.$eval('[data-addon-page="camera-recorder"] video', e => e.srcObject), null);
      assert.match(
        await page.$eval('[data-addon-page="camera-recorder"] p.small', e => e.textContent),
        /camera|camera|máy chủ|quay/i
      );
      await select(page, "markdown-to-html");
      await setField(page, "markdown-to-html", 0, "# Heading\\n<script>alert(1)</script>\\n**safe**");
      await page.click('[data-addon-page="markdown-to-html"] .btn-primary');
      await page.waitForFunction(() =>
        document.querySelector('[data-addon-page="markdown-to-html"] textarea[readonly]')?.value.includes("Heading")
      );
      assert.doesNotMatch(await output(page, "markdown-to-html"), /<script/);
      await select(page, "html-editor");
      await setField(page, "html-editor", 0, '<img src=x onerror="alert(1)"><p>safe</p>');
      await page.click('[data-addon-page="html-editor"] .btn-primary');
      await page.waitForFunction(() =>
        document.querySelector('[data-addon-page="html-editor"] textarea[readonly]')?.value.includes("<p>safe</p>")
      );
      assert.doesNotMatch(await output(page, "html-editor"), /onerror/i);
      await select(page, "xml-to-json");
      await setField(page, "xml-to-json", 0, "<root><item>A &amp; B</item><item>C</item></root>");
      await page.click('[data-addon-page="xml-to-json"] .btn-primary');
      await page.waitForFunction(() =>
        document.querySelector('[data-addon-page="xml-to-json"] textarea[readonly]')?.value.includes("A & B")
      );
      assert.deepEqual(JSON.parse(await output(page, "xml-to-json")).root.item, ["A & B", "C"]);
      await setField(page, "xml-to-json", 0, '<!DOCTYPE a [<!ENTITY b "bad">]><root>&b;</root>');
      await page.click('[data-addon-page="xml-to-json"] .btn-primary');
      await page.waitForFunction(() =>
        document.querySelector('[data-addon-page="xml-to-json"] [role="status"]')?.classList.contains("text-danger")
      );
      assert.equal(await output(page, "xml-to-json"), "");
      await select(page, "xml-to-json");
      await page.$eval('[data-addon-page="xml-to-json"] select', e => {
        e.value = "preserve";
        e.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await setField(
        page,
        "xml-to-json",
        0,
        '<root xmlns:p="urn:demo">before<p:item code="x"><![CDATA[hello <world>]]></p:item><!--note-->after</root>'
      );
      await page.click('[data-addon-page="xml-to-json"] .btn-primary');
      await page.waitForFunction(() =>
        document.querySelector('[data-addon-page="xml-to-json"] textarea[readonly]')?.value.includes("ismd5-xml-ast-v1")
      );
      const ast = JSON.parse(await output(page, "xml-to-json"));
      assert.equal(ast.$format, "ismd5-xml-ast-v1");
      assert.ok(JSON.stringify(ast).includes("comment"));
      assert.ok(JSON.stringify(ast).includes("cdata"));
      await select(page, "json-to-xml");
      await page.$eval('[data-addon-page="json-to-xml"] select', e => {
        e.value = "preserve";
        e.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await setField(page, "json-to-xml", 0, JSON.stringify(ast));
      await page.click('[data-addon-page="json-to-xml"] .btn-primary');
      await page.waitForFunction(() =>
        document.querySelector('[data-addon-page="json-to-xml"] textarea[readonly]')?.value.includes("<!--note-->")
      );
      const restored = await output(page, "json-to-xml");
      assert.match(restored, /<!\[CDATA\[hello <world>\]\]>/);
      assert.match(restored, /xmlns:p="urn:demo"/);
      await select(page, "sql-formatter");
      await page.$eval('[data-addon-page="sql-formatter"] select', e => {
        e.value = "postgresql";
        e.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await setField(page, "sql-formatter", 0, "select $$hello world$$ as msg from t;");
      await page.click('[data-addon-page="sql-formatter"] .btn-primary');
      await page.waitForFunction(() =>
        document
          .querySelector('[data-addon-page="sql-formatter"] textarea[readonly]')
          ?.value.includes("$$hello world$$")
      );
      assert.match(await output(page, "sql-formatter"), /FROM\s+t/);
      await select(page, "toml-to-json");
      await setField(page, "toml-to-json", 0, "when = 2026-11-18T13:12:11Z");
      await page.click('[data-addon-page="toml-to-json"] .btn-primary');
      await page.waitForFunction(() =>
        document.querySelector('[data-addon-page="toml-to-json"] textarea[readonly]')?.value.includes("2026-11-18")
      );
      assert.match(
        await page.$eval('[data-addon-page="toml-to-json"] [role="status"]', e => e.textContent),
        /TOML date\/time/
      );
      await select(page, "json-to-csv");
      await setField(page, "json-to-csv", 0, '[{"value":"=2+3"},{"value":"ordinary"}]');
      await page.click('[data-addon-page="json-to-csv"] .btn-primary');
      await page.waitForFunction(() =>
        document.querySelector('[data-addon-page="json-to-csv"] textarea[readonly]')?.value.includes("=2+3")
      );
      assert.match(await output(page, "json-to-csv"), /"'=2\+3"/);
      await select(page, "ipv6-ula");
      await page.click('[data-addon-page="ipv6-ula"] .btn-primary');
      await page.waitForFunction(() =>
        document.querySelector('[data-addon-page="ipv6-ula"] textarea[readonly]')?.value.includes("/48")
      );
      assert.match(JSON.parse(await output(page, "ipv6-ula")).prefix, /^fd[0-9a-f]{2}:/);
      await select(page, "yaml-to-json");
      await setField(page, "yaml-to-json", 0, "name: !unsafe");
      await page.click('[data-addon-page="yaml-to-json"] .btn-primary');
      await page.waitForFunction(() =>
        document.querySelector('[data-addon-page="yaml-to-json"] [role="status"]')?.classList.contains("text-danger")
      );
      assert.equal(await output(page, "yaml-to-json"), "");
      await select(page, "yaml-to-json");
      const benchmarkYAML =
        "items:\n" + Array.from({ length: 12000 }, (_, i) => "  - name: entry-" + i).join("\n") + "\n";
      await setField(page, "yaml-to-json", 0, benchmarkYAML);
      const conversionStarted = Date.now();
      await page.click('[data-addon-page="yaml-to-json"] .btn-primary');
      await page.waitForFunction(
        () =>
          document.querySelector('[data-addon-page="yaml-to-json"] textarea[readonly]')?.value.includes("entry-11999"),
        { timeout: 15000 }
      );
      const conversionElapsed = Date.now() - conversionStarted;
      assert.ok(
        conversionElapsed < 15000,
        "Large YAML conversion exceeded 15s worker budget: " + conversionElapsed + "ms"
      );
      assert.equal(JSON.parse(await output(page, "yaml-to-json")).items.length, 12000);
      await select(page, "base64-tools");
      assert.ok((await page.$eval('[data-addon-page="base64-tools"]', e => e.textContent)).length > 20);
      await page.$eval("aside input[type=search]", e => {
        e.value = "Docker";
        e.dispatchEvent(new Event("input", { bubbles: true }));
      });
      assert.equal(await page.$$eval("[data-tool-id]", els => els.length), 1);
      assert.equal(await page.$eval('[data-tool-id="docker-compose"]', el => el.tabIndex), 0);
      await page.click(".dt-toggle");
      await page.click('[data-tool-id="docker-compose"]');
      assert.equal(await page.$eval(".dt-toggle", el => el.getAttribute("aria-expanded")), "false");
      assert.equal(await page.evaluate(() => document.activeElement.matches(".dt-identity h2")), true);
      await page.waitForSelector('[data-addon-page="docker-compose"]', { timeout: 5000 });
      assert.deepEqual(errors, []);
      assert.deepEqual(
        await page.evaluate(() =>
          (window.__toolboxCspViolations || []).filter(item =>
            ["script-src", "worker-src", "img-src", "media-src", "frame-src"].includes(item.directive)
          )
        ),
        [],
        "Workbench violated the production-like enforced CSP"
      );
      for (const lang of ["vi", "en"])
        for (const width of [320, 390, 1280]) {
          await page.setViewport({ width, height: 800 });
          await page.goto("http://127.0.0.1:" + server.address().port + "/?lang=" + lang, {
            waitUntil: "domcontentloaded"
          });
          await page.waitForFunction(() => document.querySelectorAll('[role="tab"][data-tool-id]').length === 89);
          const mobile = width < 992;
          assert.equal(await page.$eval(".dt-catalog-controls", el => !!el.getClientRects().length), !mobile);
          if (mobile) await page.click(".dt-toggle");
          await page.click('[data-dt-category="favorites"]');
          assert.equal(await page.$eval(".dt-empty", el => !el.hidden), true);
          await page.click(".dt-empty button");
          assert.equal(await page.evaluate(() => document.activeElement.matches(".dt-search")), true);
          if (lang === "vi") {
            await page.type(".dt-search", "du lieu");
            const matches = await page.$$eval("[data-tool-id]", el => el.length);
            assert.ok(matches > 0 && matches < 89);
            await page.$eval(".dt-search", el => {
              el.value = "";
              el.dispatchEvent(new Event("input", { bubbles: true }));
            });
          }
          await page.focus('[data-tool-id="token-generator"]');
          await page.keyboard.press("ArrowDown");
          assert.equal(await page.evaluate(() => document.activeElement.dataset.toolId), "bcrypt-tool");
          await page.keyboard.press("Enter");
          await page.waitForSelector('[data-addon-page="bcrypt-tool"]');
          assert.equal(await page.$eval(".dt-catalog-controls", el => !!el.getClientRects().length), !mobile);
          await page.click(".dt-favorite");
          assert.equal(await page.$eval(".dt-favorite", el => el.getAttribute("aria-pressed")), "true");
          await page.click(".dt-favorite");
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
      await page.select("select.dt-group", "converter");
      await page.type(".dt-search", "yaml json");
      assert.deepEqual(await page.$$eval("[data-tool-id]", list => list.map(tab => tab.dataset.toolId).sort()), [
        "json-to-yaml",
        "yaml-to-json"
      ]);
      await page.type(".dt-search", " no-match");
      assert.equal(await page.$eval(".dt-empty", el => !el.hidden), true);
      await page.click(".dt-empty button");
      assert.equal(await page.$eval("select.dt-group", el => el.value), "all");
      assert.equal(await page.$$eval("[data-tool-id]", list => list.length), 89);
      await page.type(".dt-search", "json-to-yaml");
      await page.keyboard.press("Enter");
      const input = '[data-addon-page="json-to-yaml"] textarea:not([readonly])';
      await page.waitForSelector(input);
      const draft = '{"name":"private draft"}';
      await setField(page, "json-to-yaml", 0, draft);
      await page.click('[data-tool-id="json-to-yaml"]');
      await page.click(".dt-expand");
      assert.equal(await page.$eval(".dt-catalog", el => el.getClientRects().length), 0);
      await page.click(".dt-expand");
      assert.equal(await page.$eval(".dt-catalog", el => !!el.getClientRects().length), true);
      assert.equal(await page.$eval(input, el => el.value), draft);
      await page.evaluate(() => {
        history.replaceState(null, "", "/?lang=en&draft=private#fragment");
        window.App.copyText = text => {
          window.__toolboxLink = text;
        };
      });
      await page.click(".dt-share");
      assert.equal(
        await page.evaluate(() => window.__toolboxLink),
        "http://127.0.0.1:" + server.address().port + "/addons/developer-toolbox?dt_tool=json-to-yaml"
      );
      await page.click(".dt-favorite");
      await page.goto("http://127.0.0.1:" + server.address().port + "/?lang=vi&dt_tool=json-to-yaml");
      await page.waitForSelector(input);
      assert.equal(await page.$eval(".dt-favorite", el => el.getAttribute("aria-pressed")), "true");
      assert.notEqual(await page.$eval(input, el => el.value), draft);
      await page.click('[data-dt-category="favorites"]');
      assert.deepEqual(await page.$$eval("[data-tool-id]", list => list.map(el => el.dataset.toolId)), [
        "json-to-yaml"
      ]);
      await page.click(".dt-favorite");
      assert.equal(await page.$eval(".dt-empty", el => !el.hidden), true);
      assert.deepEqual(errors, []);
      await page.close();
    } finally {
      await browser.close();
      await new Promise(resolve => server.close(resolve));
    }
  }
);

test("P2 security clear unlocks pending operation and ignores stale results", { timeout: 20000 }, async () => {
  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    const page = await browser.newPage();
    await page.setContent('<main><section data-lang="en"><div data-addon-mount></div></section></main>');
    await page.evaluate(() => {
      window.pendingToolboxCrypto = [];
      window.DeveloperToolboxP2Security = {
        encrypt: () => new Promise(resolve => window.pendingToolboxCrypto.push(resolve))
      };
    });
    await page.addScriptTag({ path: path.join(addon, "assets/p2-security-views.js") });
    await page.evaluate(() => {
      DeveloperToolboxP2SecurityViews.init(document.querySelector("section"), "encryption");
    });
    const run = "button.btn-primary";
    const clear = "button.btn-light-danger";
    await page.click(run);
    await page.waitForFunction(() => window.pendingToolboxCrypto.length === 1);
    assert.equal(await page.$eval(run, button => button.disabled), true);
    await page.click(clear);
    assert.equal(await page.$eval(run, button => button.disabled), false, "Clear must re-enable Run");
    await page.evaluate(() => window.pendingToolboxCrypto[0]("stale-result"));
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 25)));
    assert.equal(await page.$eval("textarea[readonly]", field => field.value), "");

    await page.click(run);
    await page.waitForFunction(() => window.pendingToolboxCrypto.length === 2);
    await page.evaluate(() => window.pendingToolboxCrypto[1]("fresh-result"));
    await page.waitForFunction(() => document.querySelector("textarea[readonly]").value === "fresh-result");
    assert.equal(await page.$eval("textarea[readonly]", field => field.value), "fresh-result");
    await page.close();
  } finally {
    await browser.close();
  }
});
