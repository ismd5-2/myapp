"use strict";
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  http = require("node:http"),
  fs = require("node:fs"),
  path = require("node:path"),
  puppeteer = require("puppeteer-core");
const root = path.resolve(__dirname, "../..");
const chrome = process.env.PASSKEY_BROWSER_BIN || process.env.CHROME_PATH || "/usr/bin/chromium-browser";
test(
  "UI5 Clipboard: real bundled fallback, native API, secret consent, scope, teardown and locale/theme/width matrix",
  { timeout: 180000 },
  async () => {
    assert.ok(fs.existsSync(chrome), "Chromium required");
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://local");
      if (/^\/(js|plugins|css)\//.test(url.pathname)) {
        const file = path.join(root, "public", url.pathname);
        if (!fs.existsSync(file)) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" : "text/css");
        res.end(fs.readFileSync(file));
        return;
      }
      const lang = url.searchParams.get("lang") || "vi",
        mode = url.searchParams.get("mode") || "light",
        dictionary = JSON.parse(fs.readFileSync(path.join(root, "locales", lang + ".json")));
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(
        `<!doctype html><html lang="${lang}" data-bs-theme="${mode}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/plugins/global/plugins.bundle.css"><link rel="stylesheet" href="/css/style.bundle.css"><link rel="stylesheet" href="/css/ui-feedback.css"><script>window.App={t:k=>k.split('.').reduce((a,b)=>a?.[b],${JSON.stringify(dictionary)})||k};</script><script src="/plugins/global/plugins.bundle.js"></script><script src="/js/scripts.bundle.js"></script><script src="/js/ui-feedback.js"></script><script defer src="/js/ui-components.js"></script><script defer src="/js/ui-clipboard.js"></script></head><body><main class="p-4" id="slot" data-ui-copy-scope><label for="value">Copy source</label><input id="value" value="https://example.invalid/ref?code=UI5" class="form-control"><button type="button" data-ui-copy="#value" class="btn btn-primary mt-3" id="copy">Copy</button><input id="secret" class="form-control mt-4" value="test-only-secret" readonly><button type="button" data-ui-copy="#secret" data-ui-copy-sensitive="true" class="btn btn-light-primary mt-3" id="secret-copy">Copy secret</button></main></body></html>`
      );
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const origin = "http://127.0.0.1:" + server.address().port;
    const browser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    await browser.defaultBrowserContext().overridePermissions(origin, ["clipboard-read", "clipboard-write"]);
    try {
      for (const lang of ["vi", "en"])
        for (const mode of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            const page = modalEditorInteractions(await browser.newPage());
            await page.setViewport({ width, height: 844 });
            const errors = [];
            page.on("pageerror", e => errors.push(e.message));
            await page.goto(origin + "/?lang=" + lang + "&mode=" + mode, { waitUntil: "load" });
            await page.waitForFunction(() => !!App.copyText);
            assert.equal(await page.evaluate(() => typeof ClipboardJS.copy), "function");
            // Real pointer copy and actual clipboard readback.
            await page.click("#copy");
            await page.waitForSelector(".app-toast-success");
            assert.equal(
              await page.evaluate(() => navigator.clipboard.readText()),
              "https://example.invalid/ref?code=UI5"
            );
            assert.equal(
              await page.$eval(".toast-body", el => el.textContent),
              lang === "vi" ? "Đã sao chép." : "Copied."
            );
            await page.evaluate(() => document.querySelectorAll(".app-toast-close").forEach(button => button.click()));
            await page.$eval("#value", field => {
              field.value = "Keyboard copy";
            });
            await page.focus("#copy");
            await page.keyboard.press("Enter");
            await page.waitForSelector(".app-toast-success");
            assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Keyboard copy");
            // A selector cannot escape the declared clipboard scope.
            await page.evaluate(() => {
              const outside = document.createElement("input");
              outside.id = "outside-value";
              outside.value = "must-not-copy";
              document.body.append(outside);
              document.querySelector("#copy").dataset.uiCopy = "#outside-value";
            });
            await page.click("#copy");
            await page.waitForSelector(".app-toast-error");
            assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "Keyboard copy");
            await page.evaluate(() => {
              document.querySelector("#copy").dataset.uiCopy = "#value";
              document.querySelector("#outside-value").remove();
            });
            // Native API denied: use the actual bundled ClipboardJS/execCommand path.
            const fallback = await page.evaluate(async () => {
              const original = navigator.clipboard.writeText;
              navigator.clipboard.writeText = async () => {
                throw new Error("denied");
              };
              const input = document.querySelector("#value");
              input.focus();
              input.setSelectionRange(2, 6);
              const before = [scrollX, scrollY];
              const success = await App.copyText("Dòng 1\nLine 2 <script>literal</script>");
              navigator.clipboard.writeText = original;
              return {
                success,
                focus: document.activeElement.id,
                selection: [input.selectionStart, input.selectionEnd],
                scroll: [scrollX, scrollY],
                before,
                temp: document.querySelectorAll("textarea").length
              };
            });
            assert.equal(fallback.success, true);
            assert.equal(fallback.focus, "value");
            assert.deepEqual(fallback.selection, [2, 6]);
            assert.deepEqual(fallback.scroll, fallback.before);
            assert.equal(fallback.temp, 0);
            assert.equal(
              await page.evaluate(() => navigator.clipboard.readText()),
              "Dòng 1\nLine 2 <script>literal</script>"
            );
            const denied = await page.evaluate(async () => {
              const write = navigator.clipboard.writeText,
                exec = document.execCommand;
              navigator.clipboard.writeText = async () => {
                throw Error("denied");
              };
              document.execCommand = () => false;
              const success = await App.copyText("must-not-report-success");
              navigator.clipboard.writeText = write;
              document.execCommand = exec;
              return {
                success,
                last: [...document.querySelectorAll(".toast-body")].at(-1).textContent,
                temp: document.querySelectorAll("textarea").length
              };
            });
            assert.equal(denied.success, false);
            assert.equal(denied.temp, 0);
            assert.equal(
              denied.last,
              lang === "vi"
                ? "Không sao chép được. Vui lòng chọn và sao chép nội dung thủ công."
                : "Unable to copy. Select and copy the content manually."
            );
            // Dismiss already-verified result toasts before interacting with controls underneath.
            await page.evaluate(() => document.querySelectorAll(".app-toast-close").forEach(button => button.click()));
            // Sensitive copy never places the key into the confirmation dialog.
            await page.click("#secret-copy");
            await page.waitForSelector(".swal2-show");
            assert.equal(
              await page.$eval(".swal2-container", el => el.textContent.includes("test-only-secret")),
              false
            );
            await page.locator(".swal2-cancel").click();
            await page.waitForSelector(".swal2-container", { hidden: true });
            await page.waitForFunction(() => !document.querySelector("#secret-copy").disabled);
            assert.equal(
              await page.evaluate(() => navigator.clipboard.readText()),
              "Dòng 1\nLine 2 <script>literal</script>"
            );
            await page.click("#secret-copy");
            await page.waitForSelector(".swal2-show");
            await page.locator(".swal2-confirm").click();
            await page.waitForSelector(".swal2-container", { hidden: true });
            await page.waitForFunction(() => !document.querySelector("#secret-copy").disabled);
            assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "test-only-secret");
            const late = await page.evaluate(async () => {
              let accept;
              const original = App.confirm;
              App.confirm = () =>
                new Promise(resolve => {
                  accept = resolve;
                });
              const slot = document.querySelector("#slot");
              document.querySelector("#secret-copy").click();
              App.ui.unmount(slot);
              slot.replaceChildren();
              accept(true);
              await new Promise(r => setTimeout(r, 0));
              App.confirm = original;
              return document.querySelectorAll("textarea").length;
            });
            assert.equal(late, 0);
            assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "test-only-secret");
            // Re-enter repeatedly; one click must invoke exactly one copy and one toast.
            const counts = await page.evaluate(async () => {
              const slot = document.querySelector("#slot"),
                write = navigator.clipboard.writeText,
                toast = App.toast;
              let copies = 0,
                notices = 0;
              navigator.clipboard.writeText = async () => {
                copies++;
              };
              App.toast = () => {
                notices++;
              };
              for (let i = 0; i < 20; i++) {
                slot.innerHTML =
                  '<input id="cycle-value" value="cycle"><button id="cycle-copy" data-ui-copy="#cycle-value">Copy</button>';
                App.ui.mount(slot);
                App.ui.mount(slot);
                slot.querySelector("button").click();
                await new Promise(r => setTimeout(r, 0));
                App.ui.unmount(slot);
                slot.replaceChildren();
              }
              navigator.clipboard.writeText = write;
              App.toast = toast;
              return { copies, notices };
            });
            assert.deepEqual(counts, { copies: 20, notices: 20 });
            const nativeMissing = await page.evaluate(async () => {
              const write = navigator.clipboard.writeText;
              navigator.clipboard.writeText = undefined;
              const success = await App.copyText("native API absent");
              navigator.clipboard.writeText = write;
              return success;
            });
            assert.equal(nativeMissing, true);
            const noVendor = await page.evaluate(async () => {
              const write = navigator.clipboard.writeText,
                plugin = window.ClipboardJS;
              navigator.clipboard.writeText = undefined;
              window.ClipboardJS = undefined;
              const success = await App.copyText("native fallback only");
              navigator.clipboard.writeText = write;
              window.ClipboardJS = plugin;
              return { success, temp: document.querySelectorAll("textarea").length };
            });
            assert.deepEqual(noVendor, { success: true, temp: 0 });
            assert.equal(
              await page.evaluate(async () => {
                await document.fonts.ready;
                return document.documentElement.scrollWidth <= innerWidth + 1;
              }),
              true
            );
            assert.deepEqual(errors, []);
            console.log("UI5 Clipboard PASS", lang, mode, width);
            await page.close();
          }
    } finally {
      await browser.close();
      await new Promise(r => server.close(r));
    }
  }
);
