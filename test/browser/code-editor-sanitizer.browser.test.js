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
