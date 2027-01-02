"use strict";
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  http = require("node:http"),
  fs = require("node:fs"),
  path = require("node:path"),
  puppeteer = require("puppeteer-core");
const root = path.resolve(__dirname, "../..");
test(
  "UI6 Admin boundary: dynamic native contracts, silent model sync, validation, removed fragments and repeated entry",
  { timeout: 180000 },
  async () => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://local");
      const ui = "/api/admin/assets/js/ui-admin.js";
      if (url.pathname === ui || /^\/(js|plugins|css)\//.test(url.pathname)) {
        const file =
          url.pathname === ui
            ? path.join(root, "admin-assets/js/ui-admin.js")
            : path.join(root, "public", url.pathname);
        if (!fs.existsSync(file)) {
          res.writeHead(404);
          return res.end();
        }
        res.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" : "text/css");
        return res.end(fs.readFileSync(file));
      }
      const lang = url.searchParams.get("lang") || "vi",
        mode = url.searchParams.get("mode") || "light",
        dict = JSON.parse(fs.readFileSync(path.join(root, "locales", lang + ".json")));
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(
        `<!doctype html><html lang="${lang}" data-bs-theme="${mode}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/plugins/global/plugins.bundle.css"><link rel="stylesheet" href="/css/style.bundle.css"><link rel="stylesheet" href="/css/ui-media.css"><script>window.App={t:k=>k.split('.').reduce((a,b)=>a?.[b],${JSON.stringify(dict)})||k};</script><script src="/plugins/global/plugins.bundle.js"></script><script src="/js/scripts.bundle.js"></script><script defer src="/js/ui-components.js"></script><script defer src="/js/ui-forms.js"></script><script defer src="/js/ui-media.js"></script><script defer src="/api/admin/assets/js/ui-admin.js"></script></head><body><main class="p-4" data-admin-root><section id="panel"></section></main></body></html>`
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
            const page = modalEditorInteractions(await browser.newPage()),
              errors = [];
            page.on("pageerror", e => errors.push(e.message));
            await page.setViewport({ width, height: 844 });
            await page.goto(origin + "/?lang=" + lang + "&mode=" + mode, { waitUntil: "load" });
            await page.evaluate(() => {
              const panel = document.querySelector("#panel");
              panel.innerHTML =
                '<form><label for="name">Name</label><input id="name" required maxlength="40" class="form-control"><label for="choice">Choice</label><select id="choice" class="form-select"><option value="a">Alpha</option><option value="b">Beta</option></select><textarea id="description" class="form-control" maxlength="100"></textarea><textarea class="form-control font-monospace" id="code">{"safe":"source"}</textarea><input id="date" class="form-control" type="datetime-local"><button id="submit" type="submit" class="btn btn-primary">Save</button></form><label class="d-block"><span>Kind</span><select id="outside-form" class="form-select"><option value="a">A</option><option value="b">B</option></select></label><textarea id="outside-area"></textarea><div data-ui-native><select id="native-select"><option>A</option></select></div>';
              const outside = document.querySelector("#outside-form");
              window.nativeClicks = window.outsideChanges = 0;
              outside.addEventListener("click", () => window.nativeClicks++);
              outside.addEventListener("change", () => window.outsideChanges++);
              window.submissions = 0;
              window.changes = 0;
              panel.querySelector("form").addEventListener("submit", event => {
                event.preventDefault();
                submissions++;
              });
              document.querySelector("#choice").onchange = () => changes++;
            });
            await page.waitForSelector("#choice.select2-hidden-accessible");
            assert.equal(await page.$eval("#native-select", e => !!e.dataset.uiSelect), false);
            assert.equal(await page.$eval("#code", e => e.value), "{" + '"safe":"source"}');
            assert.equal(await page.$eval("#code", e => e.hasAttribute("data-ui-autosize")), false);
            // One pointer click must never activate the native picker behind Select2.
            await page.click("#outside-form + .select2 .select2-selection");
            assert.deepEqual(
              await page.$eval("#outside-form", select => ({
                open: jQuery(select).data("select2").isOpen(),
                native: CSS.supports("selector(select:open)") && select.matches(":open"),
                clicks: window.nativeClicks
              })),
              { open: true, native: false, clicks: 0 }
            );
            await page.click(".select2-results__option[role=option]:nth-child(2)");
            assert.deepEqual(
              await page.$eval("#outside-form", select => ({
                value: select.value,
                changes: window.outsideChanges,
                open: jQuery(select).data("select2").isOpen()
              })),
              { value: "b", changes: 1, open: false }
            );
            const inactive = await page.evaluate(async () => {
              const root = document.querySelector("[data-admin-root]"),
                pane = document.createElement("section");
              pane.dataset.uiInactive = "1";
              pane.innerHTML = "<select><option>Hidden</option></select>";
              root.append(pane);
              await new Promise(resolve => setTimeout(resolve, 0));
              const select = pane.querySelector("select");
              if (jQuery(select).data("select2")) return false;
              delete pane.dataset.uiInactive;
              App.adminUI.refresh(pane);
              await new Promise(resolve => setTimeout(resolve, 0));
              if (!jQuery(select).data("select2")) return false;
              pane.dataset.uiInactive = "1";
              App.ui.unmount(pane);
              App.ui.mount(root);
              const suspended = !jQuery(select).data("select2");
              pane.remove();
              return suspended;
            });
            assert.equal(inactive, true, "resume/global hydrate cannot remount an inactive settings pane");
            const sync = await page.evaluate(async () => {
              const select = document.querySelector("#choice");
              select.value = "b";
              await new Promise(resolve => setTimeout(resolve, 0));
              const first = select.nextElementSibling.textContent;
              select.append(new Option("Gamma", "c"));
              select.value = "c";
              await new Promise(resolve => setTimeout(resolve, 0));
              return { first, second: select.nextElementSibling.textContent, changes };
            });
            assert.match(sync.first, /Beta/);
            assert.match(sync.second, /Gamma/);
            assert.equal(sync.changes, 0, "model sync never invokes business onchange");
            await page.evaluate(() => document.querySelector("form").requestSubmit(document.querySelector("#submit")));
            await page.waitForSelector('[aria-invalid="true"]');
            assert.equal(await page.evaluate(() => submissions), 0);
            assert.equal(await page.evaluate(() => document.activeElement.id), "name");
            await page.evaluate(() => {
              document.querySelector("#name").value = "Valid";
              document.querySelector("#name").dispatchEvent(new Event("input", { bubbles: true }));
              const required = document.createElement("input");
              required.id = "late";
              required.required = true;
              document.querySelector("form").prepend(required);
            });
            await page.evaluate(() => document.querySelector("form").requestSubmit(document.querySelector("#submit")));
            await page.waitForFunction(() => document.querySelector("#late").getAttribute("aria-invalid") === "true");
            assert.equal(await page.evaluate(() => submissions), 0, "late unnamed constraints remain enforced");
            await page.evaluate(() => {
              document.querySelector("#late").value = "Valid";
              document.querySelector("#late").dispatchEvent(new Event("input", { bubbles: true }));
              document.querySelector("form").requestSubmit(document.querySelector("#submit"));
              document.querySelector("form").requestSubmit(document.querySelector("#submit"));
            });
            await page.waitForFunction(() => submissions === 1);
            await page.evaluate(() => {
              const date = document.querySelector("#date");
              date.min = "2026-10-26T00:00";
              date.value = "invalid-date";
              document.querySelector("form").requestSubmit(document.querySelector("#submit"));
            });
            await page.waitForFunction(() => document.querySelector("#date").getAttribute("aria-invalid") === "true");
            assert.equal(
              await page.evaluate(() => submissions),
              1,
              "text picker cannot bypass native date constraints"
            );
            await page.evaluate(() => {
              const date = document.querySelector("#date");
              date.value = "2026-10-25T03:15";
              date.dispatchEvent(new Event("input", { bubbles: true }));
              document.querySelector("form").requestSubmit(document.querySelector("#submit"));
            });
            await new Promise(resolve => setTimeout(resolve, 20));
            assert.equal(await page.evaluate(() => submissions), 1, "calendar minimum is retained");
            await page.evaluate(() => {
              const date = document.querySelector("#date");
              date.value = "2026-10-26T03:15";
              date.dispatchEvent(new Event("input", { bubbles: true }));
              document.querySelector("form").requestSubmit(document.querySelector("#submit"));
            });
            await page.waitForFunction(() => submissions === 2);
            const removed = await page.evaluate(async () => {
              const field = document.querySelector("#outside-form");
              const descriptor = Object.getOwnPropertyDescriptor(field, "value");
              field.remove();
              await new Promise(resolve => setTimeout(resolve, 0));
              return {
                owned: !!descriptor?.set,
                restored: !Object.hasOwn(field, "value"),
                vendor: !!jQuery(field).data("select2")
              };
            });
            assert.deepEqual(removed, { owned: true, restored: true, vendor: false });
            const cycles = await page.evaluate(async () => {
              const root = document.querySelector("[data-admin-root]"),
                panel = document.querySelector("#panel");
              for (let i = 0; i < 20; i++) {
                panel.replaceChildren();
                const form = document.createElement("form"),
                  select = document.createElement("select");
                select.append(new Option("One", "1"));
                form.append(select);
                panel.append(form);
                await new Promise(resolve => setTimeout(resolve, 0));
                if (!jQuery(select).data("select2")) return false;
                App.ui.unmount(root);
                if (jQuery(select).data("select2") || Object.hasOwn(select, "value")) return false;
                App.ui.mount(root);
                await new Promise(resolve => setTimeout(resolve, 0));
                if (panel.querySelectorAll(".select2-container").length !== 1) return false;
              }
              App.ui.unmount(root);
              return panel.querySelectorAll(".select2-container").length === 0;
            });
            assert.ok(cycles);
            assert.equal(
              await page.evaluate(async () => {
                await document.fonts.ready;
                return document.documentElement.scrollWidth <= innerWidth + 1;
              }),
              true
            );
            assert.deepEqual(errors, []);
            await page.close();
            console.log(`UI6 boundary ${lang}/${mode}/${width} PASS`);
          }
    } finally {
      await browser.close();
      await new Promise(resolve => server.close(resolve));
    }
  }
);
