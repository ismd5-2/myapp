"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const express = require("express");
const browserBin = process.env.PASSKEY_BROWSER_BIN;
test(
  "rebuilt Monaco uses patched sanitizer, safe HTML hovers and real language workers",
  { skip: !browserBin && "requires Chromium", timeout: 90000 },
  async () => {
    const vendor = require("../../services/codeEditorVendor");
    await vendor.ensure();
    const receipt = JSON.parse(await fs.readFile(path.join(vendor.directory, "build.json"), "utf8"));
    assert.equal(receipt.dompurify, require("../../package.json").dependencies.dompurify);
    const app = express();
    app.use("/vendor", express.static(vendor.directory));
    app.get("/", (_req, res) =>
      res.send(
        '<html><head><link rel="stylesheet" href="/vendor/editor.css"></head><body><div id="editor" style="height:500px"></div></body></html>'
      )
    );
    const server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    let browser;
    try {
      browser = await require("puppeteer-core").launch({
        executablePath: browserBin,
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto("http://127.0.0.1:" + server.address().port);
      const diagnostics = await page.evaluate(async () => {
        window.MonacoEnvironment = {
          getWorker(_id, label) {
            return new Worker(
              "/vendor/" +
                ({ javascript: "ts", typescript: "ts", json: "json", css: "css", html: "html" }[label] || "editor") +
                ".worker.js",
              { type: "module" }
            );
          }
        };
        const api = await import("/vendor/editor.js");
        const js = api.editor.createModel("const value = ;", "javascript", api.Uri.parse("inmemory://probe/test.js"));
        const json = api.editor.createModel('{"x":}', "json", api.Uri.parse("inmemory://probe/test.json"));
        const editor = api.editor.create(document.querySelector("#editor"), { model: js, automaticLayout: true });
        async function readyWorker(make, uri) {
          const deadline = Date.now() + 10000;
          let failure;
          do {
            try {
              return await (
                await make()
              )(uri);
            } catch (error) {
              failure = error;
              await new Promise(resolve => setTimeout(resolve, 20));
            }
          } while (Date.now() < deadline);
          throw failure;
        }
        const jsWorker = await readyWorker(() => api.typescript.getJavaScriptWorker(), js.uri);
        const jsDiagnostics = (await jsWorker.getSyntacticDiagnostics(js.uri.toString())).length;
        editor.setModel(json);
        const jsonWorker = await readyWorker(() => api.json.getWorker(), json.uri);
        const result = {
          js: jsDiagnostics,
          json: (await jsonWorker.doValidation(json.uri.toString())).length
        };
        js.dispose();
        json.dispose();
        api.languages.register({ id: "sanitizer-probe" });
        api.languages.registerHoverProvider("sanitizer-probe", {
          provideHover: () => ({
            contents: [
              {
                value:
                  'audit-safe-text <img src="/missing" onerror="window.__editorXss=1"><a href="javascript:window.__editorXss=2">unsafe</a><svg onload="window.__editorXss=3"></svg>',
                supportHtml: true,
                isTrusted: false
              }
            ]
          })
        });
        editor.setModel(api.editor.createModel("probe", "sanitizer-probe"));
        editor.setPosition({ lineNumber: 1, column: 2 });
        editor.trigger("probe", "editor.action.showHover", {});
        return result;
      });
      assert.ok(diagnostics.js > 0, "JavaScript worker validates source");
      assert.ok(diagnostics.json > 0, "JSON worker validates source");
      await page.waitForFunction(() =>
        document.querySelector(".monaco-hover")?.textContent.includes("audit-safe-text")
      );
      assert.deepEqual(
        await page.evaluate(() => ({
          executed: Boolean(window.__editorXss),
          dangerous: Boolean(
            document.querySelector(
              '.monaco-hover [onerror], .monaco-hover [onload], .monaco-hover [href^="javascript:"]'
            )
          )
        })),
        { executed: false, dangerous: false }
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }
);

test(
  "the isolated preview gateway keeps accurate viewport sizes and removes the draft when offline or revoked",
  {
    skip: !browserBin && "requires Chromium",
    timeout: 40000
  },
  async t => {
    const { createGateway } = require("../../scripts/code-editor-preview-gateway.cjs");
    const http = require("node:http");
    const adminOrigin = "https://admin.example.test",
      previewOrigin = "https://preview.example.test";
    const server = createGateway({
      adminOrigin,
      previewOrigin,
      async control(kind) {
        return kind === "ticket" ? { origin: previewOrigin, expires: Date.now() + 60000, grant: "c".repeat(64) } : null;
      }
    });
    server.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const gateway = (url, body) =>
      new Promise((resolve, reject) => {
        const req = http.request(
          {
            host: "127.0.0.1",
            port: server.address().port,
            path: url,
            method: body ? "POST" : "GET",
            headers: { host: "preview.example.test", origin: adminOrigin }
          },
          res => {
            const chunks = [];
            res.on("data", chunk => chunks.push(chunk));
            res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
          }
        );
        req.on("error", reject);
        req.end(body);
      });
    const view = await gateway("/__editor-preview/session", "ticket=" + "a".repeat(64) + "&size=phone");
    const client = await gateway("/__editor-preview/view.js");
    assert.equal(view.status, 200);
    assert.match(view.headers["content-security-policy"], /frame-ancestors 'none'/);
    const browser = await require("puppeteer-core").launch({
      executablePath: browserBin,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.setViewport({ width: 520, height: 660 });
    await page.setRequestInterception(true);
    page.on("request", async req => {
      const url = new URL(req.url());
      if (url.origin !== previewOrigin) return req.abort();
      const resource =
        url.pathname === "/__editor-preview/view" ? view : url.pathname === "/__editor-preview/view.js" ? client : null;
      if (!resource) return req.respond({ status: 200, contentType: "text/html", body: "<p>Draft</p>" });
      await req.respond({
        status: resource.status,
        body: resource.body,
        headers: {
          "Content-Type": resource.headers["content-type"],
          ...(resource === view ? { "Content-Security-Policy": resource.headers["content-security-policy"] } : {})
        }
      });
    });
    await page.evaluateOnNewDocument(() => {
      window.EventSource = class {
        constructor() {
          window.testStream = this;
        }
        close() {
          this.closed = true;
        }
      };
    });
    await page.goto(previewOrigin + "/__editor-preview/view");
    const announce = revision => page.evaluate(data => window.testStream.onmessage({ data }), revision);
    await announce("b".repeat(64));
    for (const [device, width, height] of [
      ["phone", 390, 844],
      ["tablet", 768, 1024],
      ["desktop", 1280, 800]
    ]) {
      if (device !== "phone") await page.select("select", device);
      await page.waitForFunction(
        ([w, h]) => {
          const frame = document.querySelector("iframe");
          return (
            !frame.hidden &&
            frame.contentWindow.innerWidth === w &&
            frame.contentWindow.innerHeight === h &&
            frame.getBoundingClientRect().width <= innerWidth + 1
          );
        },
        {},
        [width, height]
      );
    }
    assert.equal(await page.$eval("output", el => el.textContent), "b".repeat(12));
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    const closed = () => page.$eval("iframe", el => el.hidden && !el.hasAttribute("src"));
    assert.equal(await closed(), true);
    await announce("d".repeat(64));
    assert.equal(await closed(), false);
    await announce("expired");
    assert.equal(await closed(), true);
    assert.equal(await page.evaluate(() => window.testStream.closed), true);
  }
);
