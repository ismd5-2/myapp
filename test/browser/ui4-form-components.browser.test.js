"use strict";
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const puppeteer = require("puppeteer-core");
const root = path.resolve(__dirname, "../..");
const chrome = process.env.CHROME_PATH || process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser";
const markup = `
<form data-ui-validate id="qa-form" class="p-4" novalidate>
 <div class="fv-row mb-4"><label for="qa-name">Name</label><input class="form-control" id="qa-name" name="name" required maxlength="12" data-ui-maxlength aria-describedby="name-hint"><span id="name-hint">Name hint</span></div>
 <div class="fv-row mb-4"><label for="qa-text">Notes</label><textarea class="form-control" id="qa-text" name="notes" rows="1" maxlength="200" data-ui-autosize data-ui-maxlength></textarea></div>
 <div class="fv-row mb-4"><label for="qa-select">Choice</label><select class="form-select" id="qa-select" name="choice" data-ui-select="search" required><option value="">Choose</option><option value="alpha">Alpha</option><option value="beta">Beta</option></select></div>
 <div class="fv-row mb-4"><label for="qa-date">Local date</label><input class="form-control" id="qa-date" name="date" data-ui-date="datetime" type="datetime-local" value="2026-10-26T14:30"></div>
 <div class="fv-row mb-4"><label for="qa-mask">Digits</label><input class="form-control" id="qa-mask" name="digits" data-ui-mask="digits"></div>
 <div class="fv-row mb-4"><label for="qa-tags">Tags</label><input class="form-control" id="qa-tags" name="tags" data-ui-tags="csv" value="one,two"></div>
 <div class="fv-row mb-4" data-ui-password-meter><label for="qa-password">Password</label><div class="position-relative"><input class="form-control" name="password" type="password" id="qa-password" required><button type="button" data-kt-password-meter-control="visibility" aria-label="Show password"><i></i><i class="d-none"></i></button></div><div class="d-flex" data-kt-password-meter-control="highlight"><div class="bg-secondary h-5px flex-grow-1"></div><div class="bg-secondary h-5px flex-grow-1"></div><div class="bg-secondary h-5px flex-grow-1"></div><div class="bg-secondary h-5px flex-grow-1"></div></div></div>
 <div class="fv-row mb-4"><label for="qa-confirm">Confirm</label><input class="form-control" id="qa-confirm" name="confirm" type="password" required data-ui-match="password"></div>
 <input type="hidden" name="_csrf" value="test-only-csrf">
 <button type="submit" name="intent" value="save" class="btn btn-primary">Save</button><button type="reset" class="btn btn-light">Reset</button>
</form>`;
test(
  "UI4 real Metronic forms: locale/theme/width matrix, modal, validation, reset and twenty lifecycles",
  { timeout: 180000 },
  async () => {
    assert.ok(fs.existsSync(chrome), "Chromium required; absence is not a pass");
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://localhost");
      if (/^\/(js|plugins|css)\//.test(url.pathname) && !url.pathname.includes("..")) {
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
      const lang = url.searchParams.get("lang") || "vi";
      const mode = url.searchParams.get("mode") || "light";
      const dictionary = JSON.parse(fs.readFileSync(path.join(root, "locales", lang + ".json")));
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(
        `<!doctype html><html lang="${lang}" data-bs-theme="${mode}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/plugins/global/plugins.bundle.css"><link rel="stylesheet" href="/css/style.bundle.css"><script>window.App={t:k=>k.split('.').reduce((a,b)=>a?.[b],${JSON.stringify(dictionary)})||k};window.submissions=[];document.addEventListener('submit',e=>{e.preventDefault();window.submissions.push(Object.fromEntries(new FormData(e.target,e.submitter)))});</script><script src="/plugins/global/plugins.bundle.js"></script><script src="/js/scripts.bundle.js"></script><script>if(location.search.includes("fallback=1")){KTComponents.init=()=>{};for(const key of ["jQuery","autosize","flatpickr","Inputmask","Tagify","FormValidation","KTPasswordMeter"])window[key]=undefined;}</script><script defer src="/js/ui-components.js"></script><script defer src="/js/ui-forms.js"></script></head><body><main id="slot"></main><div class="modal" id="modal" tabindex="-1"><div class="modal-dialog"><div class="modal-content"><div class="modal-body" id="modal-slot"></div></div></div></div></body></html>`
      );
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const browser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      for (const lang of ["vi", "en"])
        for (const mode of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            const page = modalEditorInteractions(await browser.newPage());
            await page.setViewport({ width, height: 900 });
            await page.emulateTimezone("Asia/Ho_Chi_Minh");
            const errors = [];
            page.on("pageerror", error => {
              errors.push(error.message);
              console.log("UI4_BROWSER_ERROR", error.stack);
            });
            page.on("console", message => {
              if (message.type() === "error") errors.push(message.text());
            });
            await page.goto("http://127.0.0.1:" + server.address().port + "/?lang=" + lang + "&mode=" + mode, {
              waitUntil: "load"
            });
            await page.evaluate(html => {
              document.querySelector("#slot").innerHTML = html;
              App.forms.mount(document.querySelector("#slot"));
            }, markup);
            await page.waitForSelector(".select2-container");
            await page.evaluate(() => document.querySelector("#qa-form").requestSubmit());
            await page.waitForSelector('[aria-invalid="true"]');
            assert.equal(await page.evaluate(() => submissions.length), 0);
            assert.equal(await page.evaluate(() => document.activeElement.id), "qa-name");
            assert.equal(
              await page.$eval("#qa-name", el => el.getAttribute("aria-describedby").includes("name-hint")),
              true
            );
            assert.equal(
              await page.$eval("#qa-name", el => el.parentElement.querySelector(".invalid-feedback").textContent),
              lang === "vi" ? "Vui lòng nhập trường này." : "This field is required."
            );
            const state = await page.evaluate(async () => {
              const el = id => document.querySelector("#qa-" + id);
              el("name").value = "Quang";
              el("name").dispatchEvent(new Event("input", { bubbles: true }));
              el("text").value = "one\ntwo\nthree\nfour\nfive";
              autosize.update(el("text"));
              jQuery(el("select")).val("beta").trigger("change");
              el("mask").value = "1234";
              el("mask").dispatchEvent(new Event("input", { bubbles: true }));
              el("password").value = "Example123!";
              el("password").dispatchEvent(new Event("input", { bubbles: true }));
              el("confirm").value = "wrong";
              const mismatch = await App.forms.validate(document.querySelector("#qa-form"));
              el("confirm").value = "Example123!";
              const valid = await App.forms.validate(document.querySelector("#qa-form"));
              el("date")._flatpickr.setDate("2026-12-31T23:45", false, "Y-m-d\\TH:i");
              const first = el("date").value;
              const strength = document.querySelector('[role="meter"]').getAttribute("aria-valuenow");
              el("name").focus();
              const jEvents = jQuery._data(window, "events") || {};
              return {
                mismatch,
                valid,
                first,
                strength,
                notesHeight: el("text").clientHeight,
                reset: el("date").defaultValue,
                resizeCount: (jEvents.resize || []).length,
                foreign: document.querySelectorAll(".select2-container").length
              };
            });
            assert.equal(state.mismatch, false);
            assert.equal(state.valid, true);
            assert.equal(state.first, "2026-12-31T23:45");
            assert.equal(state.strength, "100");
            assert.ok(state.notesHeight > 70);
            assert.equal(state.foreign, 1);
            assert.equal(
              await page.evaluate(async () => {
                await document.fonts.ready;
                return document.documentElement.scrollWidth <= innerWidth + 1;
              }),
              true,
              "no horizontal overflow"
            );
            if (process.env.UI4_SCREENSHOTS && width === 390 && lang === "vi") {
              fs.mkdirSync(process.env.UI4_SCREENSHOTS, { recursive: true });
              await page.screenshot({
                path: path.join(process.env.UI4_SCREENSHOTS, "ui4-" + mode + ".png"),
                fullPage: true
              });
            }
            await page.evaluate(() => {
              const f = document.querySelector("#qa-form");
              f.requestSubmit(f.querySelector('[type="submit"]'));
              f.requestSubmit(f.querySelector('[type="submit"]'));
            });
            await page.waitForFunction(() => submissions.length === 1);
            assert.equal(await page.evaluate(() => submissions[0]._csrf), "test-only-csrf");
            assert.equal(await page.evaluate(() => submissions[0].intent), "save");
            await page.click('#qa-form [type="submit"]');
            await page.waitForFunction(() => submissions.length === 2);
            await page.click('[type="reset"]');
            await page.waitForFunction(() => document.querySelector("#qa-date").value === "2026-10-26T14:30");
            assert.equal(await page.$$eval('[aria-invalid="true"]', nodes => nodes.length), 0);
            assert.equal(await page.$eval("#qa-name", el => el.getAttribute("aria-describedby")), "name-hint");
            await page.evaluate(() => {
              App.forms.unmount(document.querySelector("#slot"));
              document.querySelector("#slot").replaceChildren();
            });
            assert.equal(
              await page.$$eval(
                ".select2-container,.flatpickr-calendar,.bootstrap-maxlength,.tagify",
                nodes => nodes.length
              ),
              0
            );
            // A foreign Select2 owner must survive mount/unmount.
            assert.equal(
              await page.evaluate(() => {
                const select = document.createElement("select");
                select.dataset.uiSelect = "";
                select.className = "form-select";
                select.innerHTML = "<option>External</option>";
                document.querySelector("#slot").append(select);
                jQuery(select).select2({ language: "en", dir: "ltr" });
                const original = jQuery(select).data("select2");
                App.forms.mount(select);
                App.forms.unmount(select);
                const same = jQuery(select).data("select2") === original;
                jQuery(select).select2("destroy");
                select.remove();
                return same;
              }),
              true
            );
            // Modal focus trap requires dropdown/calendar children inside the modal.
            await page.evaluate(html => {
              document.querySelector("#modal-slot").innerHTML = html;
              window.qaModal = new bootstrap.Modal(document.querySelector("#modal"));
              qaModal.show();
            }, markup);
            await page.waitForFunction(
              () => document.querySelector("#modal").classList.contains("show") && jQuery("#qa-select").data("select2")
            );
            assert.equal(
              await page.evaluate(() => jQuery("#qa-select").data("select2").options.get("dropdownParent")[0].id),
              "modal"
            );
            await page.evaluate(() => {
              jQuery("#qa-select").select2("open");
              document.querySelector("#qa-date")._flatpickr.open();
            });
            assert.equal(await page.$eval(".flatpickr-calendar", el => el.closest(".modal")?.id), "modal");
            await page.evaluate(() => qaModal.hide());
            await page.waitForFunction(() => !jQuery("#qa-select").data("select2"));
            await page.evaluate(() => {
              qaModal.dispose();
              document.querySelector("#modal-slot").replaceChildren();
            });
            const cycles = await page.evaluate(async html => {
              const slot = document.querySelector("#slot"),
                before = (jQuery._data(window, "events")?.resize || []).length;
              let extra = 0;
              const own = () => extra++;
              window.addEventListener("ui4-ping", own);
              for (let i = 0; i < 20; i++) {
                slot.innerHTML = html;
                App.forms.mount(slot);
                App.forms.mount(slot);
                const area = slot.querySelector("textarea");
                area.focus();
                area.blur();
                area.focus();
                const input = slot.querySelector("#qa-name");
                let calls = 0;
                input.addEventListener("ui4-local", () => calls++);
                slot.querySelector("form").reset();
                App.forms.unmount(slot);
                input.dispatchEvent(new Event("ui4-local"));
                if (calls !== 1) throw Error("external listener removed");
                slot.replaceChildren();
                await Promise.resolve();
              }
              window.dispatchEvent(new Event("ui4-ping"));
              window.removeEventListener("ui4-ping", own);
              return {
                before,
                after: (jQuery._data(window, "events")?.resize || []).length,
                left: document.querySelectorAll(".select2-container,.flatpickr-calendar,.bootstrap-maxlength,.tagify")
                  .length,
                extra
              };
            }, markup);
            assert.equal(cycles.after, cycles.before, "maxlength window resize listeners leaked");
            assert.equal(cycles.left, 0);
            assert.equal(cycles.extra, 1);
            assert.deepEqual(errors, []);
            console.log("UI4 matrix PASS", lang, mode, width);
            await page.close();
          }
      const pendingPage = modalEditorInteractions(await browser.newPage());
      await pendingPage.goto("http://127.0.0.1:" + server.address().port, { waitUntil: "load" });
      const pendingResults = await pendingPage.evaluate(async html => {
        const slot = document.querySelector("#slot");
        const original = FormValidation.formValidation;
        const results = [];
        for (const action of ["reset", "input", "depart"]) {
          slot.innerHTML = html;
          let release;
          FormValidation.formValidation = function (...args) {
            const instance = original.apply(this, args);
            instance.validate = () =>
              new Promise(resolve => {
                release = resolve;
              });
            return instance;
          };
          App.forms.mount(slot);
          FormValidation.formValidation = original;
          const form = slot.querySelector("form");
          form.elements.name.value = "Ready";
          form.elements.choice.value = "beta";
          form.elements.password.value = "Example123!";
          form.elements.confirm.value = "Example123!";
          // Defaults are valid too: Reset must cancel the request even when validation could pass.
          for (const field of [form.elements.name, form.elements.password, form.elements.confirm])
            field.defaultValue = field.value;
          form.elements.choice.options[2].defaultSelected = true;
          form.requestSubmit(form.querySelector('[type="submit"]'));
          if (action === "reset") form.reset();
          if (action === "input") form.elements.name.dispatchEvent(new Event("input", { bubbles: true }));
          if (action === "depart") App.forms.unmount(slot);
          release("Valid");
          await new Promise(resolve => setTimeout(resolve, 20));
          results.push(submissions.length);
          App.forms.unmount(slot);
          slot.replaceChildren();
        }
        return results;
      }, markup);
      assert.deepEqual(pendingResults, [0, 0, 0], "pending validation cannot replay after reset/edit/departure");
      await pendingPage.close();
      const fallback = modalEditorInteractions(await browser.newPage());
      const failures = [];
      fallback.on("pageerror", e => failures.push(e.message));
      await fallback.goto("http://127.0.0.1:" + server.address().port + "/?fallback=1", { waitUntil: "load" });
      await fallback.evaluate(html => {
        document.querySelector("#slot").innerHTML = html;
        App.forms.mount(document.querySelector("#slot"));
      }, markup);
      assert.equal(await fallback.evaluate(() => App.forms.validate(document.querySelector("#qa-form"))), false);
      assert.equal(await fallback.$eval("#qa-name", el => el.getAttribute("aria-invalid")), "true");
      assert.equal(await fallback.evaluate(() => document.querySelector("#qa-date").value), "2026-10-26T14:30");
      await fallback.evaluate(() => App.forms.unmount(document.querySelector("#slot")));
      assert.deepEqual(failures, []);
      await fallback.close();
    } finally {
      await browser.close();
      await new Promise(resolve => server.close(resolve));
    }
  }
);
