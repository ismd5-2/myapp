const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const puppeteer = require("puppeteer-core");
const root = path.resolve(__dirname, "../..");

test("Android Dashboard Chromium vi/en desktop/mobile: controls, Unicode, element XSS, image coordinates and cleanup", async () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/module.js") {
      res.setHeader("Content-Type", "text/javascript");
      return res.end(fs.readFileSync(path.join(root, "public/js/admin/android.js")));
    }
    if (req.url === "/style.css") {
      res.setHeader("Content-Type", "text/css");
      return res.end(fs.readFileSync(path.join(root, "public/css/style.bundle.css")));
    }
    res.end(
      '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><main class="container p-4"><div class="card"><div class="card-body" id="panel"></div></div></main></body></html>'
    );
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--no-zygote", "--disable-gpu"]
  });
  try {
    for (const lang of ["vi", "en"])
      for (const width of [390, 1280]) {
        const page = await browser.newPage();
        await page.setViewport({ width, height: 900 });
        await page.goto(`http://127.0.0.1:${server.address().port}/`);
        const messages = JSON.parse(fs.readFileSync(path.join(root, "locales", lang + ".json")));
        await page.evaluate(messages => {
          window.messages = messages;
          window.calls = [];
          window.handlers = {};
          window.emits = [];
          window.xss = false;
          window.App = {
            t: key => key.split(".").reduce((obj, part) => obj?.[part], messages) || key,
            socket: {
              on: (key, fn) => (window.handlers[key] = fn),
              off: key => delete window.handlers[key],
              emit: (key, value, ack) => {
                window.emits.push([key, value]);
                ack?.({ ok: true });
              }
            },
            ensureRecentAuth: async () => true,
            confirm: async () => false,
            prompt: async () => "Tiếng Việt 👋",
            alert: async () => {},
            infiniteTable: options => ({ check: () => options.loadMore(), destroy() {} })
          };
          window.ctx = {
            panel: document.querySelector("#panel"),
            isActive: () => true,
            hasGrant: () => true,
            node: (tag, text = "", cls = "") => {
              const el = document.createElement(tag);
              el.textContent = text;
              el.className = cls;
              return el;
            },
            button: (text, fn, cls = "btn btn-sm btn-light-primary") => {
              const el = document.createElement("button");
              el.type = "button";
              el.textContent = text;
              el.className = cls;
              el.onclick = fn;
              return el;
            },
            heading: text => {
              const h = document.createElement("h2");
              h.textContent = text;
              document.querySelector("#panel").append(h);
            },
            cell: (row, value) => {
              const cell = document.createElement("td");
              if (value instanceof Node) cell.append(value);
              else cell.textContent = value;
              row.append(cell);
            },
            note: message => {
              window.lastNote = message;
            },
            request: async (url, options) => {
              window.calls.push({ url, options });
              if (url.includes("/history")) return { items: [], hasMore: false };
              if (url.endsWith("/commands")) {
                if (typeof options.body !== "object") throw Error("body must be structured");
                return { requestId: options.body.requestId, state: "running" };
              }
              if (options?.method === "POST") return { claimed: true };
              if (options?.method === "DELETE") return { revoked: true };
              return {
                items: [{ id: "a".repeat(24), name: '<img src=x onerror="window.xss=true">', online: true }],
                hasMore: false
              };
            }
          };
          window.AdminModuleRegistry = { define: (_name, factory) => (window.feature = factory(window.ctx)) };
        }, messages);
        await page.addScriptTag({ url: `http://127.0.0.1:${server.address().port}/module.js` });
        await page.evaluate(() => window.feature.views.android());
        await page.evaluate(() =>
          Array.from(document.querySelectorAll("button"))
            .find(b => b.textContent === window.messages.android_agent.open)
            .click()
        );
        await page.waitForSelector("img");
        await page.evaluate(() => {
          const c = document.createElement("canvas");
          c.width = 180;
          c.height = 320;
          c.getContext("2d").fillRect(0, 0, 180, 320);
          window.handlers["android:frame"]({
            id: "a".repeat(24),
            jpeg: c.toDataURL("image/jpeg").split(",")[1],
            screenWidth: 1080,
            screenHeight: 1920
          });
          window.handlers["android:snapshot"]({
            id: "a".repeat(24),
            snapshotId: "12345678-1234-1234-1234-123456789012",
            elements: [
              { id: "e1", bounds: [0, 0, 1080, 1920], text: '<img src=x onerror="window.xss=true">', enabled: true }
            ]
          });
        });
        await page.waitForFunction(
          () => document.querySelector("img").complete && document.querySelector("img").naturalWidth > 0
        );
        const bounds = await page.$eval("img", el => {
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        });
        await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
        await page.waitForFunction(() => window.calls.some(c => c.options?.body?.name === "tap"));
        let commands = await page.evaluate(() => window.calls.filter(c => c.options?.body?.name));
        assert.ok(Math.abs(commands[0].options.body.args.x - 540) <= 5);
        assert.ok(Math.abs(commands[0].options.body.args.y - 960) <= 5);
        await page.evaluate(() =>
          Array.from(document.querySelectorAll("button"))
            .find(b => b.textContent === window.messages.android_agent.text)
            .click()
        );
        await page.waitForFunction(() => window.calls.some(c => c.options?.body?.name === "text"));
        commands = await page.evaluate(() => window.calls.filter(c => c.options?.body?.name));
        assert.equal(commands[1].options.body.args.text, "Tiếng Việt 👋");
        await page.evaluate(() =>
          Array.from(document.querySelectorAll("button"))
            .find(b => b.textContent === window.messages.android_agent.revoke)
            .click()
        );
        assert.equal(await page.evaluate(() => window.calls.some(c => c.options?.method === "DELETE")), false);
        assert.equal(await page.evaluate(() => window.xss), false);
        assert.equal(await page.$$eval("img", els => els.length), 1);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await page.screenshot({ path: `/tmp/android-agent-dashboard-${lang}-${width}.png`, fullPage: true });
        await page.evaluate(() => window.feature.cleanup());
        assert.equal(await page.evaluate(() => Object.keys(window.handlers).length), 0);
        assert.ok(await page.evaluate(() => window.emits.some(e => e[0] === "android:watch" && e[1] === null)));
        await page.close();
      }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
