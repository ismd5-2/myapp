/** Isolated UI checks: mobile/desktop vi/en, AJAX form, socket lifecycle, safe rendering. */
const fs = require("node:fs");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
async function main() {
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    const source = fs.readFileSync("examples/addons/_shared/osint-ui.js", "utf8");
    const bootstrap = fs.readFileSync("public/default/css/style.bundle.css", "utf8");
    for (const lang of ["vi", "en"]) {
      const messages = JSON.parse(fs.readFileSync("locales/" + lang + ".json")).osint;
      for (const width of [390, 1280]) {
        const page = await browser.newPage();
        await page.setViewport({ width, height: 850 });
        await page.setContent(
          "<style>" +
            bootstrap +
            '</style><section class="card" data-addon-page="osint" data-lang="' +
            lang +
            '"><div class="card-body">' +
            require("ejs").render(fs.readFileSync("examples/addons/osint/views/osint.ejs", "utf8"), {
              user: { role: "admin" }
            }) +
            "</div></section>"
        );
        await page.evaluate(messages => {
          const listeners = {};
          window.calls = [];
          window.App = {
            t: key => messages[key.replace(/^osint\./, "")] || key,
            toast: () => {},
            confirm: async () => true,
            socket: {
              on: (name, callback) => {
                (listeners[name] ||= new Set()).add(callback);
              },
              off: (name, callback) => listeners[name]?.delete(callback)
            },
            actionMenu: actions => {
              const wrapper = document.createElement("div");
              for (const action of actions) {
                const button = document.createElement("button");
                button.type = "button";
                button.textContent = action.label;
                button.addEventListener("click", action.action);
                wrapper.append(button);
              }
              return wrapper;
            },
            request: async (url, options = {}) => {
              window.calls.push({ url, method: options.method, body: options.body });
              if (url.endsWith("/settings"))
                return {
                  data: {
                    endpoint: "http://osint-sherlock:8765/",
                    hasToken: true,
                    header: "Authorization",
                    bearer: true
                  }
                };
              if (url.endsWith("/scans")) return { data: { id: "a".repeat(24), status: "queued" } };
              return {
                data: {
                  provider: "ready",
                  version: "test",
                  types: ["username"],
                  items: [
                    {
                      _id: "b".repeat(24),
                      target: '<img src=x onerror="window.xss=true">',
                      status: "completed",
                      createdAt: new Date().toISOString()
                    }
                  ]
                }
              };
            }
          };
          window.listenerCount = () => Object.values(listeners).reduce((sum, list) => sum + list.size, 0);
        }, messages);
        await page.addScriptTag({ path: "public/default/plugins/global/plugins.bundle.js" });
        await page.addScriptTag({ path: "public/default/js/scripts.bundle.js" });
        await page.addScriptTag({ content: source });
        await page.waitForFunction(
          () => document.querySelector('input[name="target"]') && document.querySelector("table")
        );
        assert.equal(await page.evaluate(() => window.xss), undefined);
        assert.equal(await page.evaluate(() => document.querySelector("td img")), null);
        assert.equal(await page.$$eval("[data-osint]", nodes => nodes.length), 5);
        await page.click("#osint-tab-amass");
        await page.waitForSelector("#osint-panel-amass.active");
        await page.click("#osint-tab-sherlock");
        await page.waitForSelector("#osint-panel-sherlock.active");
        await page.type('input[name="target"]', "quang");
        const prevented = await page.evaluate(() => {
          const form = document.querySelector('input[name="target"]').form;
          return !form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
        assert(prevented);
        await page.waitForFunction(() => window.calls.some(call => call.url.endsWith("/scans")));
        assert.equal(
          await page.evaluate(() => window.calls.find(call => call.url.endsWith("/scans")).body.target),
          "quang"
        );
        assert.equal(
          await page.evaluate(() => window.calls.find(call => call.url.endsWith("/scans")).url),
          "/api/addons/osint/tools/sherlock/scans"
        );
        assert.equal(await page.evaluate(() => window.listenerCount()), 10);
        await page.evaluate(() => document.querySelector("[data-addon-page]").remove());
        await page.waitForFunction(() => window.listenerCount() === 0);
        await page.close();
      }
    }
    console.log("OSINT browser vi/en, mobile/desktop, AJAX, XSS text and socket cleanup PASS");
  } finally {
    await browser.close();
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
