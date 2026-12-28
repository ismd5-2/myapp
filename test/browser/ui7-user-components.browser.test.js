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
  "User and Addon native controls mount and clean up across locale, theme and widths",
  { timeout: 180000 },
  async () => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://local");
      if (/^\/(js|plugins|css)\//.test(url.pathname)) {
        const file = path.join(root, "public", url.pathname);
        if (!fs.existsSync(file)) {
          res.writeHead(404);
          return res.end();
        }
        res.setHeader("Content-Type", file.endsWith(".js") ? "text/javascript" : "text/css");
        return res.end(fs.readFileSync(file));
      }
      if (url.pathname === "/favicon.ico") {
        res.writeHead(204);
        return res.end();
      }
      const lang = url.searchParams.get("lang") || "vi",
        theme = url.searchParams.get("theme") || "light";
      const dict = JSON.parse(fs.readFileSync(path.join(root, "locales", lang + ".json")));
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(
        `<!doctype html><html lang="${lang}" data-bs-theme="${theme}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/plugins/global/plugins.bundle.css"><link rel="stylesheet" href="/css/style.bundle.css"><link rel="stylesheet" href="/css/ui-media.css"><script>window.App={t:k=>k.split('.').reduce((a,b)=>a?.[b],${JSON.stringify(dict)})||k};</script><script src="/plugins/global/plugins.bundle.js"></script><script defer src="/js/ui-components.js"></script><script defer src="/js/ui-forms.js"></script><script defer src="/js/ui-user.js"></script></head><body><div data-account-tabs><nav role="tablist"><a href="#profile" data-account-tab="profile" role="tab" aria-selected="true" aria-controls="account-section">Profile</a><a href="#hidden" data-account-tab="hidden" role="tab" aria-selected="false" aria-controls="account-section" class="d-none">Hidden</a><a href="#security" data-account-tab="security" role="tab" aria-selected="false" aria-controls="account-section">Security</a></nav><section id="account-section" role="tabpanel"></section></div><main data-wallet-page></main><section data-addon-page="fixture"><div data-addon-mount></div></section></body></html>`
      );
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            const page = modalEditorInteractions(await browser.newPage()),
              errors = [];
            page.on("pageerror", error => errors.push(error.message));
            await page.setViewport({ width, height: 844 });
            await page.goto(`http://127.0.0.1:${server.address().port}/?lang=${lang}&theme=${theme}`, {
              waitUntil: "networkidle0"
            });
            await page.waitForFunction(() => document.querySelector('[data-account-tab="profile"]').tabIndex === 0);
            assert.equal(
              await page.$eval("#account-section", el => el.getAttribute("aria-labelledby")),
              "account-tab-profile"
            );
            await page.focus('[data-account-tab="profile"]');
            await page.keyboard.press("ArrowRight");
            assert.equal(await page.evaluate(() => document.activeElement.dataset.accountTab), "security");
            await page.keyboard.press("Home");
            assert.equal(await page.evaluate(() => document.activeElement.dataset.accountTab), "profile");
            await page.keyboard.press("End");
            assert.equal(await page.evaluate(() => document.activeElement.dataset.accountTab), "security");
            await page.evaluate(() => {
              document.querySelector("[data-wallet-page]").innerHTML =
                '<select id="choice"><option value="a">Alpha</option><option value="b">Beta</option></select><textarea id="note" maxlength="120"></textarea><textarea id="code" class="font-monospace">{"a":1}</textarea><div data-ui-native><select id="native"><option>Native</option></select></div>';
              document.querySelector("[data-addon-mount]").innerHTML =
                '<label class="d-flex flex-column">Choice<select id="addon-choice"><option>One</option><option>Two</option></select></label>';
              window.changes = window.addonNativeClicks = 0;
              document.querySelector("#addon-choice").addEventListener("click", () => window.addonNativeClicks++);
              document.querySelector("#choice").addEventListener("change", () => changes++);
            });
            await page.waitForFunction(
              () =>
                jQuery("#choice").data("select2") &&
                jQuery("#addon-choice").data("select2") &&
                document.querySelector("#note").style.height
            );
            assert.equal(await page.$eval("#code", el => el.hasAttribute("data-ui-autosize")), false);
            assert.equal(await page.$eval("#native", el => el.hasAttribute("data-ui-select")), false);
            assert.equal(await page.$eval("#note", el => el.maxLength), 120);
            await page.click("#addon-choice + .select2 .select2-selection__rendered");
            assert.equal(await page.evaluate(() => window.addonNativeClicks), 0);
            await page.waitForSelector(".select2-results__option");
            await page.keyboard.press("ArrowDown");
            await page.keyboard.press("Enter");
            assert.equal(await page.$eval("#addon-choice", el => el.value), "Two");
            const result = await page.evaluate(async () => {
              const select = document.querySelector("#choice");
              select.value = "b";
              await new Promise(resolve => setTimeout(resolve, 0));
              const label = jQuery(select).data("select2").$selection.text().trim();
              return { value: select.value, label, changes };
            });
            assert.deepEqual(result, { value: "b", label: "Beta", changes: 0 });
            for (let i = 0; i < 20; i++) {
              const cleaned = await page.evaluate(async () => {
                const host = document.querySelector("[data-addon-mount]"),
                  select = document.createElement("select");
                select.innerHTML = "<option>Option</option>";
                host.append(select);
                await new Promise(resolve => setTimeout(resolve, 0));
                const mounted = !!jQuery(select).data("select2");
                select.remove();
                await new Promise(resolve => setTimeout(resolve, 0));
                return mounted && !jQuery(select).data("select2") && !Object.hasOwn(select, "value");
              });
              assert.equal(cleaned, true);
            }
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
            if (process.env.UI9_SCREENSHOT_DIR) {
              fs.mkdirSync(process.env.UI9_SCREENSHOT_DIR, { recursive: true });
              await page.screenshot({
                path: path.join(process.env.UI9_SCREENSHOT_DIR, `user-controls-${lang}-${theme}-${width}.png`)
              });
            }
            assert.deepEqual(errors, []);
            console.log(`UI7 components ${lang}/${theme}/${width} PASS`);
            await page.close();
          }
    } finally {
      await browser.close();
      await new Promise(resolve => server.close(resolve));
    }
  }
);
