"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const chromium = require("puppeteer-core");

test("Proxy and VPN tabs, file selection and mobile layout", async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    args: ["--no-sandbox"]
  });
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
      await page.setContent(
        '<!doctype html><html data-bs-theme="' +
          (width === 390 ? "dark" : "light") +
          '"><body><div class="container p-4" id="root"></div></body></html>'
      );
      await page.addStyleTag({ path: "public/plugins/global/plugins.bundle.css" });
      await page.addStyleTag({ path: "public/css/style.bundle.css" });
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
          window.App = {
            ui: {
              unmount() {},
              mount() {},
              snapshotTable(opts) {
                opts.append(opts.items, { target: opts.target });
                return { destroy() {} };
              }
            },
            formatDateTime: () => new Date().toLocaleString(),
            confirm: async () => true,
            toast(m, err) {
              if (err) throw Error(m);
            },
            t: key => {
              const val = key.split(".").reduce((a, k) => a?.[k], dict);
              if (!val) throw Error(key);
              return val;
            },
            actionMenu: (items, opts) => el("button", opts.label, "btn btn-sm btn-light"),
            request: async (path, init) => {
              if (init.body) window.sent.push(init.body);
              return { data: state };
            }
          };
          window.tableShell = labels => {
            const wrap = el("div", "", "table-responsive"),
              table = el("table", "", "table align-middle"),
              tr = el("tr"),
              body = el("tbody");
            labels.forEach(label => tr.append(el("th", label)));
            table.append(tr, body);
            wrap.append(table);
            return { wrap, body };
          };
        },
        { egress: require(process.cwd() + "/locales/" + lang + ".json").egress }
      );
      await page.addScriptTag({ path: "admin-assets/js/egress.js" });
      await page.evaluate(() => {
        window.destroy = window.renderEgress(document.querySelector("#root"), () => true, window.tableShell);
      });
      const click = async action => page.click('[data-egress="' + action + '"]');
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
        const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (over > 1) errs.push(tab + " overflow " + over);
      }
      await click("save");
      await page.waitForFunction(() => window.sent.length === 1);
      await page.evaluate(() => {
        if (!sent[0]?.row.conf || sent[0].row.enabled) throw Error("failed import");
        destroy();
      });
      assert.deepEqual(errs, [], width + " px " + lang);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
