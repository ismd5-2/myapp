"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  http = require("node:http"),
  fs = require("node:fs"),
  path = require("node:path"),
  puppeteer = require("puppeteer-core");
const root = path.resolve(__dirname, "../..");
test(
  "UI5 real Metronic media: selection-only upload, owned image reads, rich text and teardown matrix",
  { timeout: 180000 },
  async () => {
    const requests = [];
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://local");
      if (/^\/(js|css|plugins)\//.test(url.pathname)) {
        const file = path.join(root, "public", url.pathname);
        if (!fs.existsSync(file)) {
          res.writeHead(404);
          return res.end();
        }
        res.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" : "text/css");
        return res.end(fs.readFileSync(file));
      }
      if (req.method !== "GET") requests.push(req.url);
      const lang = url.searchParams.get("lang") || "vi",
        mode = url.searchParams.get("mode") || "light",
        dict = JSON.parse(fs.readFileSync(path.join(root, "locales", lang + ".json")));
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(
        `<!doctype html><html lang="${lang}" data-bs-theme="${mode}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/plugins/global/plugins.bundle.css"><link rel="stylesheet" href="/css/style.bundle.css"><link rel="stylesheet" href="/css/ui-feedback.css"><link rel="stylesheet" href="/css/ui-media.css"><script>window.App={t:k=>k.split('.').reduce((a,b)=>a?.[b],${JSON.stringify(dict)})||k};</script><script src="/plugins/global/plugins.bundle.js"></script><script src="/js/scripts.bundle.js"></script><script src="/js/ui-feedback.js"></script><script defer src="/js/ui-components.js"></script><script defer src="/js/ui-media.js"></script></head><body><main class="p-4" id="slot"><form id="form"><div id="upload"><input type="file" accept=".txt" id="files"></div><div data-ui-image id="image" class="image-input image-input-empty"><div class="image-input-wrapper w-125px h-125px"><span>Original</span></div><input type="file" id="photo"><button type="button" data-kt-image-input-action="cancel">Cancel</button></div><label for="rich">Rich</label><textarea data-ui-rich-editor id="rich" aria-label="Rich"><p>Original</p></textarea><button type="reset" id="reset">Reset</button></form></main><script>document.addEventListener('DOMContentLoaded',()=>{window.selection=App.media.upload(document.querySelector('#upload'),{maxFiles:2,maxBytes:100});});</script></body></html>`
      );
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const origin = "http://127.0.0.1:" + server.address().port;
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      for (const lang of ["vi", "en"])
        for (const mode of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            const page = await browser.newPage();
            const errors = [];
            page.on("pageerror", error => errors.push(error.message));
            await page.setViewport({ width, height: 900 });
            await page.goto(origin + "/?lang=" + lang + "&mode=" + mode, { waitUntil: "load" });
            await page.waitForSelector(".ql-editor");
            const uploaded = await page.evaluate(() => {
              const el = document.querySelector("#upload"),
                input = document.querySelector("#files");
              const zone = el.dropzone;
              const file = new File(["ok"], "<img src=x onerror=alert(1)>.txt", { type: "text/plain" });
              zone.addFile(file);
              zone.addFile(new File(["b"], "two.txt", { type: "text/plain" }));
              zone.addFile(new File(["c"], "three.txt", { type: "text/plain" }));
              const names = selection.files().map(file => file.name);
              const mirrored = [...input.files].map(file => file.name);
              const safe = !el.querySelector("img");
              const owns = App.media.upload(el) === selection;
              return { names, mirrored, safe, owns, queue: zone.getQueuedFiles().length };
            });
            assert.equal(uploaded.names.length, 2);
            assert.deepEqual(uploaded.names, uploaded.mirrored);
            assert.ok(uploaded.safe && uploaded.owns);
            assert.equal(uploaded.queue, 0);
            assert.equal(
              await page.$eval("#upload .btn-light-primary .fw-bold", el => el.textContent),
              lang === "vi" ? "Kéo thả tệp vào đây" : "Drop files here"
            );
            await page.click("#upload .btn-light-danger");
            assert.equal(await page.evaluate(() => selection.files().length), 1);
            const invalid = await page.evaluate(() => {
              selection.clear();
              const zone = document.querySelector("#upload").dropzone;
              zone.addFile(new File(["x"], "wrong.jpg", { type: "image/jpeg" }));
              zone.addFile(new File(["x".repeat(101)], "big.txt", { type: "text/plain" }));
              const data = new DataTransfer();
              data.items.add(new File(["drag"], "drag.txt", { type: "text/plain" }));
              document
                .querySelector("#upload")
                .dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
              return selection.files().map(file => file.name);
            });
            assert.deepEqual(invalid, ["drag.txt"]);
            await page.evaluate(() => {
              document.querySelector("#files").disabled = true;
              document.querySelector("#upload").dropzone.addFile(new File(["x"], "denied.txt"));
            });
            assert.equal(await page.evaluate(() => selection.files().length), 1);
            await page.evaluate(() => (document.querySelector("#files").disabled = false));
            const image = await page.evaluate(async () => {
              const root = document.querySelector("#image"),
                input = document.querySelector("#photo");
              // A change first emits a reset without data. Wait for the actual file.
              const ready = Promise.withResolvers();
              window.imageEvents = [];
              root.addEventListener("ui:image-ready", event => {
                imageEvents.push(event.detail?.data || null);
                if (event.detail?.data) ready.resolve();
              });
              const data = new DataTransfer();
              data.items.add(new File(["image-fixture"], "one.png", { type: "image/png" }));
              input.files = data.files;
              input.dispatchEvent(new Event("change", { bubbles: true }));
              await ready.promise;
              return {
                preview: root.querySelector(".image-input-wrapper").style.backgroundImage,
                ready: imageEvents.filter(Boolean).length,
                vendor: !!KTImageInput.getInstance(root),
                empty: root.classList.contains("image-input-empty")
              };
            });
            assert.ok(image.vendor);
            assert.equal(image.empty, false);
            assert.ok(image.preview.includes("data:image/png;base64,"));
            assert.equal(image.ready, 1);
            await page.click('[data-kt-image-input-action="cancel"]');
            assert.equal(await page.$eval("#image .image-input-wrapper", el => el.style.backgroundImage), "");
            assert.equal(await page.$eval("#image span", el => el.hidden), false);
            assert.equal(await page.$eval("#image", el => el.classList.contains("image-input-empty")), true);
            const rejectedImage = await page.evaluate(async () => {
              const input = document.querySelector("#photo"),
                data = new DataTransfer();
              data.items.add(new File(["<svg/>"], "bad.svg", { type: "image/svg+xml" }));
              input.files = data.files;
              input.dispatchEvent(new Event("change", { bubbles: true }));
              await new Promise(resolve => setTimeout(resolve, 20));
              return imageEvents.filter(Boolean).length;
            });
            assert.equal(rejectedImage, 1);
            const edited = await page.evaluate(() => {
              const q = document.querySelector(".ql-container").__quill;
              q.setText("Formatted text");
              q.formatText(0, 9, "bold", true);
              q.clipboard.dangerouslyPasteHTML(
                q.root.innerHTML +
                  '<script>window.ui5xss=true</script><img src=x onerror="window.ui5xss=true"><a href="javascript:alert(1)">unsafe</a>'
              );
              return {
                value: document.querySelector("#rich").value,
                xss: !!window.ui5xss,
                image: !!q.root.querySelector("img"),
                unsafeLink: !!q.root.querySelector('[href^="javascript:"]')
              };
            });
            assert.match(edited.value, /<strong>Formatted<\/strong>/);
            assert.equal(edited.xss, false);
            assert.equal(edited.image, false);
            assert.equal(edited.unsafeLink, false);
            await page.evaluate(() => (document.querySelector("#rich").disabled = true));
            await page.waitForFunction(
              () => document.querySelector(".ql-editor").getAttribute("contenteditable") === "false"
            );
            await page.evaluate(() => {
              document.querySelector("#rich").disabled = false;
              HTMLFormElement.prototype.reset.call(document.querySelector("#form"));
            });
            await page.waitForFunction(() => document.querySelector(".ql-editor").textContent.trim() === "Original");
            assert.equal(await page.evaluate(() => selection.files().length), 0);
            // Constructor-owned listeners/data must be removed, including pending image reads and reset tasks.
            const cycles = await page.evaluate(async () => {
              const slot = document.querySelector("#slot"),
                image = document.querySelector("#image"),
                input = document.querySelector("#photo");
              let ready = 0;
              image.addEventListener("ui:image-ready", event => {
                if (event.detail) ready++;
              });
              for (let i = 0; i < 20; i++) {
                App.ui.unmount(slot);
                App.ui.mount(slot);
                await new Promise(resolve => setTimeout(resolve, 0));
                if (slot.querySelectorAll(".ql-toolbar").length !== 1) return false;
                const data = new DataTransfer();
                data.items.add(new File(["fixture"], "image.png", { type: "image/png" }));
                input.files = data.files;
                input.dispatchEvent(new Event("change", { bubbles: true }));
                App.ui.unmount(slot);
                if (KTImageInput.getInstance(image)) return false;
                await new Promise(resolve => setTimeout(resolve, 0));
              }
              return (
                ready === 0 &&
                slot.querySelectorAll(".ql-toolbar").length === 0 &&
                !document.querySelector("#rich").hidden
              );
            });
            assert.ok(cycles);
            const fallback = await page.evaluate(() => {
              selection.destroy();
              window.Dropzone = undefined;
              const input = document.querySelector("#files");
              const owner = App.media.upload(document.querySelector("#upload"), { maxFiles: 2 });
              const data = new DataTransfer();
              data.items.add(new File(["fallback"], "fallback.txt", { type: "text/plain" }));
              input.files = data.files;
              input.dispatchEvent(new Event("change"));
              const result = !owner.enhanced && !input.hidden && owner.files().length === 1;
              owner.destroy();
              return result && !document.querySelector(".dz-hidden-input");
            });
            assert.ok(fallback);
            assert.equal(
              await page.evaluate(() => {
                window.Quill = undefined;
                window.KTImageInput = undefined;
                App.ui.mount(document.querySelector("#slot"));
                return !document.querySelector("#rich").hidden && !document.querySelector(".ql-toolbar");
              }),
              true,
              "missing editor/image vendors preserve native controls"
            );
            const overflow = await page.evaluate(async () => {
              await document.fonts.ready;
              return document.documentElement.scrollWidth > innerWidth + 1;
            });
            assert.equal(overflow, false);
            assert.deepEqual(errors, []);
            await page.close();
            console.log(`UI5 media ${lang}/${mode}/${width} PASS`);
          }
      assert.deepEqual(requests, [], "selection adapters never issue writes");
    } finally {
      await browser.close();
      await new Promise(resolve => server.close(resolve));
    }
  }
);
