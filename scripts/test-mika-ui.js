"use strict";
// Isolated browser check of the real Android module with a simulated admin shell and API.
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const path = require("node:path");
async function main() {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_BIN,
    headless: true,
    args: process.getuid?.() === 0 ? ["--no-sandbox"] : []
  });
  try {
    for (const [width, lang] of [
      [390, "vi"],
      [1440, "en"]
    ]) {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", e => errors.push(String(e)));
      await page.setViewport({ width, height: 900 });
      await page.setContent("<main></main>");
      await page.evaluate(() => {
        window.AdminModuleRegistry = {
          define(key, fn) {
            window.android = fn;
          }
        };
      });
      await page.addScriptTag({ path: path.resolve(__dirname, "../admin-assets/js/admin/android.js") });
      const result = await page.evaluate(
        async dict => {
          let enabled = false,
            permitted = true,
            cleaned = 0,
            submitted = 0;
          const panel = document.querySelector("main"),
            issues = [];
          const node = (tag, name = "", cls = "") => {
            const el = document.createElement(tag);
            el.textContent = name;
            el.className = cls;
            return el;
          };
          const device = { id: "a".repeat(24), name: "Lab A", online: true };
          const record = {
            id: "b".repeat(24),
            version: 1,
            status: "waiting",
            phase: "waiting_for_answer",
            channel: "task",
            source: "admin",
            question: "<img src=x onerror=alert(1)>",
            files: 0
          };
          const ctx = {
            panel,
            node,
            heading() {},
            note: e => issues.push(String(e)),
            hasGrant: () => permitted,
            isActive: () => true,
            button(title, fn) {
              const btn = node("button", title);
              btn.onclick = fn;
              return btn;
            },
            cell(row, item) {
              const cell = node("td");
              cell.append(item);
              row.append(cell);
            },
            async request(path, options = {}) {
              if (path.endsWith("/mika/")) return { enabled, items: [] };
              if (!path.includes("/mika/")) return { items: [device] };
              if (path.endsWith("/run")) {
                submitted++;
                return record;
              }
              if (path.includes("/runs/")) return record;
              if (path.includes("/runs?")) return { items: [record] };
              return {
                connection: { confirmed: true, actions: [], version: "0.1.65", revision: "abc" },
                grants: ["run", "cancel"],
                agent: true,
                flags: { enabled },
                admin: true,
                counts: [],
                proposals: []
              };
            }
          };
          window.App = {
            t: k => dict[k.split(".").pop()] || k,
            formatDateTime: String,
            confirm: async () => true,
            ensureRecentAuth: async () => true,
            ui: {
              dataTable(opts) {
                const ready = opts.fetchPage({ limit: 50 }).then(page => opts.append(page.items, opts));
                return {
                  ready,
                  destroy() {
                    cleaned++;
                  }
                };
              }
            }
          };
          const module = window.android(ctx);
          const button = s => Array.from(panel.querySelectorAll("button")).find(btn => btn.textContent === s);
          await module.views.android();
          const off = !button("Mika AI Agent");
          enabled = true;
          permitted = false;
          await module.views.android();
          const denied = !button("Mika AI Agent");
          permitted = true;
          await module.views.android();
          await button("Mika AI Agent").onclick();
          await button(dict.mikaView).onclick();
          const safe = !panel.querySelector("img") && panel.textContent.includes("<img");
          const hasCancel = !!button(dict.mikaCancel);
          await button(dict.mikaBack).onclick();
          const closed = !panel.querySelector("[data-mika-device]");
          module.cleanup();
          return { off, denied, safe, closed, hasCancel, destroyed: cleaned >= 4, issues, submitted };
        },
        require("../locales/mika/" + lang + ".json").android
      );
      assert.deepEqual(errors, []);
      assert.deepEqual(result, {
        off: true,
        denied: true,
        safe: true,
        closed: true,
        hasCancel: true,
        destroyed: true,
        issues: [],
        submitted: 0
      });
      console.log("PASS", width, lang);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
main().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
