"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const dictionary = require("../../locales");
test(
  "Agent panel: vi/en, mobile and desktop, untrusted text and consent-gated queries",
  {
    timeout: 90000,
    skip: !process.env.PASSKEY_BROWSER_BIN && "set PASSKEY_BROWSER_BIN"
  },
  async () => {
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      await page.setContent('<main id="mcp-work-chatgpt" class="p-4"></main>');
      for (const path of ["public/plugins/global/plugins.bundle.css", "public/css/style.bundle.css"])
        await page.addStyleTag({ path });
      await page.addScriptTag({ path: "admin-assets/js/mcp-chatgpt.js" });
      const tools = require("../../services/mcp/chatgpt/operations").list;
      for (const lang of ["vi", "en"]) {
        const missing = await page.evaluate(
          async (labels, tools, lang) => {
            document.documentElement.dataset.bsTheme = lang === "vi" ? "light" : "dark";
            const el = (tag, text = "", cls = "") => {
              const n = document.createElement(tag);
              n.textContent = text;
              n.className = cls;
              return n;
            };
            const host = document.querySelector("main");
            host.replaceChildren();
            const absent = new Set();
            const t = k => {
              if (!labels[k]) absent.add(k);
              return labels[k] || k;
            };
            const sample = "<img src=x onerror=alert(1)>";
            const data = {
              ready: true,
              enabled: false,
              available: true,
              state: "ready",
              revision: 2,
              active: "mock",
              accounts: [{ id: "mock", label: "user@example.test", connected: true, expires: 1 }],
              settings: {
                mode: "read",
                model: "sample",
                day: 12,
                month: 44,
                hour: 7,
                tools: ["system_health"],
                consent: true
              },
              tools,
              models: [{ id: "sample", label: "Sample" }],
              usage: { calls: 2, today: 1, tokens: 10 },
              notes: [{ title: "title", body: sample, expires: Date.now() + 50000, scope: "private" }],
              history: [{ role: "admin", state: "configure", at: 1 }],
              tasks: [
                {
                  link: "channel",
                  state: "draft",
                  received: sample,
                  assigned: "chatgpt",
                  files: 0,
                  at: 1,
                  answer: "draft"
                }
              ],
              links: [{ id: "channel", name: "Zalo", tool: "zalo_group_send", names: ["zalo_private_messages_list"] }],
              redirect: "https://example.test/mcp/chatgpt/local"
            };
            window.App = {
              ensureRecentAuth: async () => true,
              actionMenu: items => el("button", items[0].label),
              ui: { mount() {} }
            };
            window.calls = [];
            await window.renderMcpChatgpt(
              {
                act: ({ confirm }) => window.calls.push(confirm),
                t,
                el,
                box: cls => el("div", "", cls),
                button: (key, style, cb) => {
                  const b = el("button", t(key), "btn text-wrap");
                  b.dataset.key = key;
                  b.onclick = cb;
                  return b;
                },
                metrics: list => el("p", list.map(([k]) => t(k)).join(" ")),
                request: async () => data,
                date: () => "01/01/2027",
                note: key => el("p", t(key)),
                row: "d-flex gap-2 flex-wrap align-items-center",
                wrap: "text-break text-wrap",
                snapshot: () => ({ clients: [] })
              },
              host,
              () => true,
              async () => {}
            );
            for (const d of document.querySelectorAll("details")) d.open = true;
            return [...absent];
          },
          dictionary(lang).mcp,
          tools,
          lang
        );
        assert.deepEqual(missing, []);
        assert.equal(await page.$("main img"), null);
        await page.click('[data-key="cg_ask"]');
        assert.deepEqual(await page.evaluate(() => window.calls), ["cg_confirmAsk"]);
        for (const width of [320, 390, 1280]) {
          await page.setViewport({ width, height: 800 });
          const overflow = await page.evaluate(() =>
            document.documentElement.scrollWidth > innerWidth
              ? [...document.querySelectorAll("main *")]
                  .filter(e => e.getBoundingClientRect().right > innerWidth)
                  .slice(0, 5)
                  .map(n => n.tagName + " " + n.className + " " + n.textContent.slice(0, 42))
              : []
          );
          assert.deepEqual(overflow, []);
        }
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);
