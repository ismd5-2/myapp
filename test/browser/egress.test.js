"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const chromium = require("puppeteer-core");
const http = require("node:http");
const fs = require("node:fs");

test("Proxy and VPN tabs, file selection and mobile layout", async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    args: ["--no-sandbox"]
  });
  const server = http.createServer((req, res) => {
    if (
      !["/plugins/custom/datatables/datatables.bundle.js", "/plugins/custom/datatables/datatables.bundle.css"].includes(
        req.url
      )
    ) {
      res.setHeader("Content-Type", "text/html");
      return res.end("<!doctype html>");
    }
    res.setHeader("Content-Type", req.url.endsWith(".css") ? "text/css" : "text/javascript");
    fs.createReadStream("public" + req.url).pipe(res);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    for (const [width, lang] of [
      [320, "vi"],
      [390, "en"],
      [1280, "vi"]
    ]) {
      const page = await browser.newPage();
      await page.setViewport({ width, height: 900 });
      page.setDefaultTimeout(6000);
      let errs = [];
      page.on("pageerror", e => errs.push(e.message));
      await page.goto("http://127.0.0.1:" + server.address().port);
      await page.setContent(
        '<!doctype html><html data-bs-theme="' +
          (width === 390 ? "dark" : "light") +
          '"><body><div class="container p-4" id="root"></div></body></html>'
      );
      await page.addStyleTag({ path: "public/plugins/global/plugins.bundle.css" });
      await page.addStyleTag({ path: "public/css/style.bundle.css" });
      await page.addScriptTag({ path: "public/plugins/global/plugins.bundle.js" });
      await page.evaluate(
        dict => {
          const el = (tag, text, cls) => {
            const x = document.createElement(tag);
            x.textContent = text || "";
            x.className = cls || "";
            return x;
          };
          window.sent = [];
          const state = {
            revision: 1,
            activeVpn: 2,
            maxActiveVpn: 6,
            enabled: 31,
            total: 31,
            online: 1,
            autoDisabled: 1,
            profiles: [
              {
                id: "p",
                name: "Kết nối thử nghiệm",
                host: "proxy.example.org",
                port: 8080,
                type: "http",
                enabled: true
              }
            ],
            groups: [],
            scopes: ["default", "cron", "google", "lara", "mymemory", "crawler", "webhook", "addon"],
            rules: {},
            events: [{ at: Date.now(), id: "p", scope: "cron", code: 200, ok: true, ms: 35, up: 200, down: 1000 }],
            health: { p: { ok: true, at: Date.now(), ip: "203.0.113.2", ms: 13 } }
          };
          const listeners = new Map();
          window.installNetworkAddon = () => {
            state.addon = { scope: "addon:forecast", label: "<img src=x> Weather" };
            listeners.get("addons:registry-changed")();
          };
          window.App = {
            socket: {
              on: (key, cb) => listeners.set(key, cb),
              off: (key, cb) => listeners.get(key) === cb && listeners.delete(key),
              listeners
            },
            adminUI: { tableText: key => key },
            formatDateTime: () => new Date().toLocaleString(),
            confirm: async () => true,
            toast(m, err) {
              if (err) throw Error(m);
            },
            t: (key, vars = {}) => {
              const val = key.split(".").reduce((a, k) => a?.[k], dict);
              if (!val) throw Error(key);
              return val.replace(/{{(\w+)}}/g, (_, k) => vars[k]);
            },
            actionMenu: (items, opts) => el("button", opts.label, "btn btn-sm btn-light"),
            request: async (path, init) => {
              const url = new URL(path, location.origin);
              if (init.body) {
                window.sent.push(init.body);
                if (init.body.action === "settings") state.maxActiveVpn = init.body.row.maxActiveVpn;
              }
              if (path.startsWith("/api/admin/table-presentation"))
                return { data: { mode: "page", pageSize: 10, userSize: true, sizes: [10, 25, 50] } };
              if (url.pathname.endsWith("/egress/profiles") || url.pathname.endsWith("/egress/choices")) {
                const term = url.searchParams.get("q") || "";
                const limit = Number(url.searchParams.get("limit"));
                const first = (Number(url.searchParams.get("page")) - 1) * limit;
                const rows = Array.from({ length: 31 }, (_, i) => ({
                  ...state.profiles[0],
                  id: "p" + i,
                  name: "East-" + (i + 1)
                })).filter(p => p.name.includes(term));
                return { data: { items: rows.slice(first, first + limit), total: rows.length, revision: 1 } };
              }
              if (url.pathname.endsWith("/egress/groups")) return { data: { items: [], total: 0, revision: 1 } };
              if (url.pathname.endsWith("/egress/rules")) {
                const items = [
                  { scope: "facebook" },
                  { scope: "weather-alerts", label: "Weather Alerts" },
                  ...(state.addon ? [state.addon] : [])
                ].map(item => ({ ...item, target: "inherit", mode: "strict" }));
                return { data: { items, total: items.length, revision: 1 } };
              }
              return { data: state };
            }
          };
          window.tableShell = labels => {
            const wrap = el("div", "", "table-responsive"),
              table = el("table", "", "table align-middle"),
              tr = el("tr"),
              body = el("tbody");
            labels.forEach(label => tr.append(el("th", label)));
            const head = el("thead");
            head.append(tr);
            table.append(head, body);
            wrap.append(table);
            return { wrap, body };
          };
        },
        { egress: require("../../locales")(lang).egress }
      );
      await page.addScriptTag({ path: "public/js/ui-components.js" });
      await page.addScriptTag({ path: "admin-assets/js/egress.js" });
      await page.evaluate(() => {
        window.destroy = window.renderEgress(document.querySelector("#root"), () => true, window.tableShell);
      });
      const click = async action => page.click('[data-egress="' + action + '"]');
      await page.waitForSelector('[data-egress="setLimit"]');
      await click("setLimit");
      await page.click('form input[type="checkbox"]');
      await click("save");
      await page.waitForFunction(
        () =>
          sent[0]?.action === "settings" &&
          sent[0].row.maxActiveVpn === null &&
          document.querySelector('[data-egress="setLimit"]')
      );
      await click("profiles");
      await page.waitForSelector('[data-table-page="last"]');
      await page.click('[data-table-page="last"]');
      await page.waitForFunction(() => document.querySelector("tbody")?.textContent.includes("East-31"));
      await page.type('input[type="search"]', "East-27");
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        () =>
          document.querySelector("tbody")?.textContent.includes("East-27") &&
          document.querySelectorAll("tbody tr").length === 1
      );
      await click("checkBatch");
      await page.waitForFunction(
        () => sent[1]?.action === "checks" && document.querySelector('input[type="search"]')?.value === "East-27"
      );
      await click("overview");
      await click("viewAll");
      await page.waitForFunction(
        () =>
          document.querySelector('input[type="search"]')?.value === "" &&
          document.querySelectorAll("tbody tr").length === 10
      );
      await click("groups");
      await click("addGroup");
      await page.click(".select2-selection");
      await page.waitForSelector(".select2-results__option");
      await click("cancel");
      await click("rules");
      await page.waitForSelector('tbody [data-egress="edit"]');
      await page.evaluate(() => {
        const text = document.querySelector("tbody").textContent;
        if (!text.includes("Facebook & Messenger") || !text.includes("Weather Alerts")) throw Error("service names");
        installNetworkAddon();
      });
      await page.waitForFunction(() =>
        document.querySelector("tbody")?.textContent.includes("<img src=x> Weather · forecast")
      );
      assert.equal(await page.$("tbody img"), null);
      await click("edit");
      await page.waitForSelector(".select2-selection");
      assert.match(await page.$eval("form", form => form.textContent), /Facebook & Messenger.*Python\/Go/);
      await page.select("form select", "direct");
      await click("save");
      await page.waitForFunction(
        () => sent[2]?.row.scope === "facebook" && sent[2].row.target === "direct" && document.querySelector("tbody tr")
      );
      await page.click('tbody tr:last-child [data-egress="edit"]');
      assert.match(await page.$eval("form strong", node => node.textContent), /forecast/);
      await click("cancel");
      for (const tab of ["overview", "profiles", "groups", "events", "rules", "profiles", "add"]) {
        await click(tab);
        if (tab === "add") {
          await page.select("form select", "wireguard");
          await page.type("form input", "VPN demo");
          await page.evaluate(() => {
            const dt = new DataTransfer();
            dt.items.add(new File(["[Interface]\n[Peer]"], "demo.conf"));
            document.querySelector("form input[type=file]").files = dt.files;
          });
        }
        if (!["overview", "add"].includes(tab)) await page.waitForSelector("tbody tr");
        const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (over > 1) errs.push(tab + " overflow " + over);
      }
      await click("save");
      await page.waitForFunction(() => window.sent.length === 4);
      await page.evaluate(() => {
        if (!sent[3]?.row.conf || sent[3].row.enabled) throw Error("failed import");
        destroy();
        if (App.socket.listeners.size) throw Error("leaked routing listener");
      });
      assert.deepEqual(errs, [], width + " px " + lang);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
