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
      return res.end(fs.readFileSync(path.join(root, "admin-assets/js/admin/android.js")));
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
          window.networkRows = [];
          window.notificationRows = [];
          window.handlers = {};
          window.emits = [];
          window.xss = false;
          window.notes = [];
          window.refreshCallbacks = new Map();
          const nativeTimeout = window.setTimeout.bind(window);
          const nativeClearTimeout = window.clearTimeout.bind(window);
          window.setTimeout = (fn, delay, ...args) => {
            if (delay !== 5000) return nativeTimeout(fn, delay, ...args);
            const id = nativeTimeout(() => {}, 60000);
            window.refreshCallbacks.set(id, fn);
            return id;
          };
          window.clearTimeout = id => {
            window.refreshCallbacks.delete(id);
            nativeClearTimeout(id);
          };
          window.finishCommand = (call, state) =>
            window.handlers["android:progress"]({
              id: "a".repeat(24),
              requestId: call.options.body.requestId,
              state
            });
          window.App = {
            formatDateTime: value => new Date(value).toLocaleString(),
            t: key => key.split(".").reduce((obj, part) => obj?.[part], messages) || key,
            toast: message => (window.lastToast = message),
            socket: {
              id: "dashboard-viewer",
              on: (key, fn) => (window.handlers[key] = fn),
              off: key => delete window.handlers[key],
              emit: (key, value, ack) => {
                window.emits.push([key, value]);
                ack?.({ ok: true });
              }
            },
            actionMenu: items => {
              const menu = document.createElement("div");
              menu.style.display = "none";
              for (const item of items) {
                if (item.divider) continue;
                const b = document.createElement("button");
                b.textContent = item.label;
                b.onclick = item.action;
                menu.append(b);
              }
              return menu;
            },
            ensureRecentAuth: async () => true,
            confirm: async () => false,
            prompt: async () => "Tiếng Việt 👋",
            alert: async () => {},
            infiniteTable: options => ({ check: () => options.loadMore(), destroy() {} }),
            ui: {
              dataTable: options => {
                const lifetime = new AbortController();
                let query = options.query || {};
                const refresh = async () => {
                  if (lifetime.signal.aborted || !options.isActive()) return;
                  const result = await options.fetchPage({
                    page: 1,
                    limit: 10,
                    query,
                    signal: lifetime.signal,
                    numbered: true
                  });
                  if (lifetime.signal.aborted || !options.isActive()) return;
                  options.beforeRender?.();
                  options.target.replaceChildren();
                  await options.append(result.items || [], { target: options.target, page: 1, query, result });
                };
                return {
                  ready: refresh(),
                  refresh,
                  reload(nextQuery) {
                    query = nextQuery;
                    return refresh();
                  },
                  destroy: () => lifetime.abort()
                };
              }
            }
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
            note: (message, isError) => {
              window.lastNote = message;
              window.notes.push({ message, isError });
            },
            request: async (url, options) => {
              window.calls.push({ url, options });
              if (url.includes("/notifications"))
                return { items: window.notificationRows, total: window.notificationRows.length };
              if (url.includes("/network")) return { items: window.networkRows, total: window.networkRows.length };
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
        // The device viewer may be below the fold on 390px mobile layouts.
        // Real users scroll to the viewer before tapping, so do the same in Chromium.
        await page.$eval("img", el => el.scrollIntoView({ block: "center", inline: "nearest" }));
        const bounds = await page.$eval("img", el => {
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        });
        await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
        await page.waitForFunction(() => window.calls.some(c => c.options?.body?.name === "tap"));
        let commands = await page.evaluate(() => window.calls.filter(c => c.options?.body?.name));
        assert.ok(Math.abs(commands[0].options.body.args.x - 540) <= 5);
        assert.ok(Math.abs(commands[0].options.body.args.y - 960) <= 5);
        const overlay = await page.$eval("svg", el => {
          const r = el.getBoundingClientRect();
          return {
            width: r.width,
            height: r.height,
            viewBox: el.getAttribute("viewBox"),
            rects: el.querySelectorAll("rect").length,
            label: el.querySelector("text").textContent
          };
        });
        assert.equal(overlay.viewBox, "0 0 1080 1920");
        assert.equal(overlay.rects, 1);
        assert.equal(overlay.label, "1");
        assert.ok(Math.abs(overlay.width - bounds.width) < 1);
        assert.ok(Math.abs(overlay.height - bounds.height) < 1);
        assert.equal(await page.evaluate(() => window.notes.length), 0, "running is not success");
        // Advance the five-second timer while the phone is busy: defer inspection.
        await page.evaluate(() => {
          const callbacks = [...window.refreshCallbacks.values()];
          window.refreshCallbacks.clear();
          callbacks.forEach(fn => fn());
        });
        assert.equal(
          await page.evaluate(() => window.calls.filter(c => c.options?.body?.name === "inspect").length),
          0
        );
        await page.evaluate(() => {
          const tap = window.calls.find(c => c.options?.body?.name === "tap");
          window.finishCommand(tap, "succeeded");
          window.finishCommand(tap, "succeeded");
        });
        await page.waitForFunction(() => window.calls.some(c => c.options?.body?.name === "inspect"));
        assert.deepEqual(await page.evaluate(() => window.notes), [
          { message: messages.android_agent.tap + ": " + messages.android_agent.succeeded, isError: false }
        ]);
        await page.evaluate(() =>
          window.finishCommand(
            window.calls.find(c => c.options?.body?.name === "inspect"),
            "succeeded"
          )
        );
        await page.evaluate(() =>
          Array.from(document.querySelectorAll("button"))
            .find(b => b.textContent === window.messages.android_agent.text)
            .click()
        );
        await page.waitForFunction(() => window.calls.some(c => c.options?.body?.name === "text"));
        commands = await page.evaluate(() => window.calls.filter(c => c.options?.body?.name));
        assert.equal(commands.find(c => c.options.body.name === "text").options.body.args.text, "Tiếng Việt 👋");
        await page.evaluate(() =>
          window.finishCommand(
            window.calls.find(c => c.options?.body?.name === "text"),
            "failed"
          )
        );
        assert.deepEqual(await page.evaluate(() => window.notes.at(-1)), {
          message: messages.android_agent.text + ": " + messages.android_agent.failed,
          isError: true
        });
        await page.evaluate(() =>
          Array.from(document.querySelectorAll("button"))
            .find(b => b.textContent === window.messages.android_agent.ocr)
            .click()
        );
        await page.waitForFunction(() => window.calls.some(c => c.options?.body?.name === "ocr"));
        await page.evaluate(() => {
          const request = window.calls.find(c => c.options?.body?.name === "ocr");
          window.handlers["android:ocr"]({
            id: "a".repeat(24),
            requestId: request.options.body.requestId,
            text: 'Xin chào <img src=x onerror="window.xss=true">',
            lines: [{ text: "Xin chào", bounds: [50, 60, 300, 95] }],
            truncated: false
          });
          window.finishCommand(request, "succeeded");
        });
        assert.equal(
          await page.$eval("button[data-ocr-copy]", el => el.closest(".card").querySelector("pre").textContent),
          'Xin chào <img src=x onerror="window.xss=true">'
        );
        assert.equal(await page.evaluate(() => window.xss), false);
        await page.evaluate(() =>
          Array.from(document.querySelectorAll("button"))
            .find(b => b.textContent === window.messages.android_agent.click)
            .click()
        );
        await page.waitForFunction(() => window.calls.some(c => c.options?.body?.name === "tap_element"));
        assert.equal(await page.evaluate(() => window.refreshCallbacks.size), 1);
        await page.evaluate(() => {
          const click = window.calls.find(c => c.options?.body?.name === "tap_element");
          window.finishCommand(click, "unknown");
          window.finishCommand(click, "running");
        });
        assert.deepEqual(await page.evaluate(() => window.notes.at(-1)), {
          message: messages.android_agent.tap_element + ": " + messages.android_agent.unknown,
          isError: true
        });
        await page.evaluate(() =>
          window.finishCommand(
            window.calls.find(c => c.options?.body?.name === "tap_element"),
            "succeeded"
          )
        );
        assert.equal(await page.evaluate(() => window.notes.at(-1).isError), false);
        await page.evaluate(() =>
          Array.from(document.querySelectorAll("button"))
            .find(b => b.textContent === window.messages.android_agent.revoke)
            .click()
        );
        assert.equal(await page.evaluate(() => window.calls.some(c => c.options?.method === "DELETE")), false);
        await page.evaluate(() => {
          const event = {
            id: "a".repeat(24),
            seq: 10,
            state: "running",
            packageName: "com.example.app",
            flows: [
              {
                flowId: "flow-1",
                startedAt: Date.now(),
                packageName: "com.example.app",
                ip: "203.0.113.1",
                port: 443,
                transport: "TCP",
                hostname: '<img src=x onerror="window.xss=true">',
                hostnameSource: "sni",
                tlsOffered: "TLS1.3",
                tlsSelected: "",
                handshake: "client_hello",
                sentBytes: 123,
                receivedBytes: 456,
                state: "open",
                requestId: ""
              }
            ]
          };
          window.networkRows = event.flows;
          window.handlers["android:network"](event);
        });
        await page.waitForFunction(() => document.querySelector("#panel").textContent.includes("203.0.113.1:443"));
        assert.equal(await page.evaluate(() => window.xss), false);
        assert.equal(await page.$$eval("img", els => els.length), 1);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await page.evaluate(() => {
          const payload = {
            id: "a".repeat(24),
            items: [
              {
                eventId: "event-1",
                postedAt: Date.now(),
                appName: "Ví dụ",
                packageName: "com.example.app",
                title: '<img src=x onerror="window.xss=true">',
                text: "Thông báo tiếng Việt 👋"
              }
            ]
          };
          window.notificationRows = payload.items;
          window.handlers["android:notifications"](payload);
          window.handlers["android:notifications"](payload);
        });
        await page.waitForFunction(() =>
          document.querySelector("#panel").textContent.includes("Thông báo tiếng Việt 👋")
        );
        assert.equal(
          await page.evaluate(
            () => document.querySelector("#panel").textContent.split("Thông báo tiếng Việt 👋").length - 1
          ),
          1,
          "notification dedupe"
        );
        assert.equal(await page.evaluate(() => window.xss), false);
        assert.equal(await page.$$eval("img", els => els.length), 1);
        const notificationLoads = await page.evaluate(
          () => window.calls.filter(c => c.url.includes("/notifications")).length
        );
        await page.evaluate(() => window.handlers.connect());
        await page.waitForFunction(
          previous => window.calls.filter(c => c.url.includes("/notifications")).length === previous + 1,
          {},
          notificationLoads
        );
        await page.evaluate(async () => {
          const before = window.calls.filter(c => c.options?.method === "DELETE").length;
          for (const key of ["clear_commands", "clear_network", "clear_notifications", "clear_all", "delete_device"]) {
            Array.from(document.querySelectorAll("button"))
              .find(b => b.textContent === window.messages.android_agent[key])
              .click();
            await new Promise(resolve => setTimeout(resolve, 20));
          }
          if (window.calls.filter(c => c.options?.method === "DELETE").length !== before)
            throw Error("Cancel must not delete");
          window.App.confirm = async () => true;
          Array.from(document.querySelectorAll("button"))
            .find(b => b.textContent === window.messages.android_agent.clear_all)
            .click();
        });
        await page.waitForFunction(() =>
          window.calls.some(c => c.options?.method === "DELETE" && c.url.endsWith("/logs/all"))
        );
        assert.ok(
          await page.evaluate(() => window.notes.some(n => n.message === window.messages.android_agent.clear_done))
        );
        await page.screenshot({ path: `/tmp/android-agent-dashboard-${lang}-${width}.png`, fullPage: true });
        await page.evaluate(() => {
          const image = document.querySelector("img");
          window.handlers["android:frame"]({
            id: "a".repeat(24),
            jpeg: image.src.split(",")[1],
            screenWidth: 1920,
            screenHeight: 1080
          });
        });
        assert.equal(
          await page.evaluate(() => document.querySelectorAll("svg rect").length),
          0,
          "rotation clears old bounds"
        );
        assert.equal(
          await page.evaluate(() => window.calls.filter(c => c.url.endsWith("/claim")).length),
          1,
          "one cached control lease for successive commands"
        );
        // Exercise the real recorder with out-of-order and duplicate acknowledgements.
        const drive = async (key, state = "succeeded") => {
          const before = await page.evaluate(key => {
            const count = window.calls.filter(c => c.options?.body?.name).length;
            const b = [...document.querySelectorAll("button")].find(
              b => b.textContent === window.messages.android_agent[key]
            );
            if (!b || b.disabled) throw Error("unavailable control " + key);
            b.click();
            return count;
          }, key);
          await page.waitForFunction(n => window.calls.filter(c => c.options?.body?.name).length === n + 1, {}, before);
          return page.evaluate(state => {
            const c = window.calls.filter(c => c.options?.body?.name).at(-1);
            window.finishCommand(c, state);
            window.finishCommand(c, "succeeded");
            return c.options.body;
          }, state);
        };
        const start = await drive("record_begin");
        assert.equal(start.viewerId, "dashboard-viewer");
        assert.equal((await drive("home")).recordId, start.recordId);
        await drive("text");
        await drive("record_pause");
        await drive("recent");
        await drive("record_resume");
        await drive("back", "failed");
        await drive("recent", "unknown");
        await drive("record_resume");
        await drive("back");
        await drive("record_stop");
        await page.evaluate(() =>
          [...document.querySelectorAll("button")]
            .find(b => b.textContent === window.messages.android_agent.record_save)
            .click()
        );
        await page.waitForFunction(() => window.lastToast === window.messages.android_agent.record_saved);
        const workflow = await page.evaluate(
          () => window.calls.find(c => c.url.endsWith("/android-automation/import")).options.body.workflow
        );
        const valid = require("../../services/androidAutomationWorkflow").validateWorkflow(workflow);
        assert.deepEqual(
          valid.steps.map(step => step.operation),
          ["navigation.home", "navigation.back"]
        );
        assert.equal(JSON.stringify(workflow.steps).includes("Tiếng Việt"), false);
        await drive("record_begin");
        await drive("home");
        await page.evaluate(() => window.handlers.disconnect());
        assert.ok(
          await page.evaluate(() =>
            [...document.querySelectorAll("button")].some(
              b => b.textContent === window.messages.android_agent.record_save && !b.disabled
            )
          )
        );
        assert.ok(
          await page.evaluate(() =>
            [...document.querySelectorAll("button")].some(
              b => b.textContent === window.messages.android_agent.back && b.disabled
            )
          )
        );
        await page.evaluate(() =>
          Array.from(document.querySelectorAll("button"))
            .find(b => b.textContent === window.messages.android_agent.delete_device)
            .click()
        );
        await page.waitForFunction(() =>
          window.calls.some(c => c.options?.method === "DELETE" && c.url.endsWith("/permanent"))
        );
        await page.evaluate(() => window.feature.cleanup());
        assert.equal(await page.evaluate(() => window.refreshCallbacks.size), 0, "leaving cancels refresh");
        assert.equal(await page.evaluate(() => Object.keys(window.handlers).length), 0);
        assert.ok(await page.evaluate(() => window.emits.some(e => e[0] === "android:watch" && e[1] === null)));
        await page.close();
      }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
