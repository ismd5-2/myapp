"use strict";
const { launch } = require("puppeteer-core");
const assert = require("node:assert/strict");
const schema = require("../services/telegramBot/api/schema.json");
async function main() {
  const browser = await launch({
    executablePath: process.env.BANKING_CHROMIUM_PATH || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    for (const [width, lang] of [
      [360, "vi"],
      [1280, "en"]
    ]) {
      const page = await browser.newPage(),
        errors = [];
      await page.setViewport({ width, height: 820 });
      page.on("pageerror", e => errors.push(e.message));
      await page.setContent('<html lang="' + lang + '"><body><main class="container"></main></body></html>');
      await page.addStyleTag({ path: "public/css/style.bundle.css" });
      for (const path of ["admin-assets/js/telegram-fields.js", "admin-assets/js/telegram-api.js"])
        await page.addScriptTag({ path });
      const result = await page.evaluate(
        async (schema, messages) => {
          const errors = [],
            executed = [],
            previews = [];
          const meta = {
            schema,
            updates: ["message", "my_chat_member"],
            fixed: ["message", "my_chat_member"],
            max: 40,
            active: true
          };
          let confirmed = false;
          window.App = {
            t: key => messages[key.split(".").at(-1)] || key,
            toast: (msg, bad) => {
              if (bad) errors.push(msg);
            },
            ensureRecentAuth: async () => true,
            confirm: async () => confirmed,
            prompt: async () => "setWebhook",
            formatDateTime: d => d,
            request: async (url, { body }) => {
              const op = url.split("/").at(-1);
              if (op === "rules") return { data: { enabled: false, rules: [] } };
              if (op === "list") return { data: { rows: [] } };
              if (op === "preview") {
                previews.push(body);
                return {
                  data: {
                    ...body,
                    files: [],
                    ticket: "ticket",
                    risk: body.method === "setWebhook" ? "access" : "write"
                  }
                };
              }
              if (op === "execute") {
                executed.push(body);
                return { data: { result: { text: "<img src=x onerror=alert(1)>" } } };
              }
              return { data: meta };
            }
          };
          const host = document.querySelector("main");
          await window.renderTelegramApi(
            host,
            { _id: "test", username: "fixture_bot" },
            [],
            new AbortController().signal
          );
          const all = s => Array.from(host.querySelectorAll(s));
          const click = async k => {
            const n = all("button").find(n => n.dataset.page === k || n.textContent === messages[k]);
            if (!n) throw Error(k);
            await n.onclick();
          };
          const change = (n, v) => {
            n.value = v;
            n.dispatchEvent(new Event("change", { bubbles: true }));
          };
          await click("apiExplore");
          const methods = host.querySelector("select[aria-label]");
          const overflow = [];
          for (const m of Object.keys(schema.methods)) {
            change(methods, m);
            if (!all("h4").some(n => n.textContent === m)) throw Error("missing " + m);
            if (document.documentElement.scrollWidth > innerWidth + 2) overflow.push(m);
          }
          change(methods, "sendMessage");
          const enable = host.querySelector('[data-enable="chat_id"]');
          if (!enable.checked) enable.click();
          change(host.querySelector('[name="chat_id"]'), "-123");
          const input = host.querySelector('[name="text"]');
          change(input, "first");
          await click("apiPreview");
          await click("apiExecute");
          if (executed.length) throw Error("cancelled request executed");
          change(input, "second");
          if (all("button").some(n => n.textContent === messages.apiExecute)) throw Error("stale preview");
          confirmed = true;
          await click("apiPreview");
          await click("apiExecute");
          if (host.querySelector("img")) throw Error("HTML injection");
          await click("apiHook");
          await click("apiAll");
          const locked = all("input:disabled").length;
          await click("apiPreview");
          await click("apiExecute");
          for (const key of ["apiRules", "apiInbox", "apiLog", "apiBackup", "apiTemplate", "apiQuick"])
            await click(key);
          return { executed, locked, errors, overflow, previews: previews.length, count: methods.options.length };
        },
        schema,
        require("../locales/telegram/" + lang + ".json").messages
      );
      assert.deepEqual(errors, []);
      assert.deepEqual(result.errors, []);
      assert.equal(result.count, 194);
      assert.equal(result.previews, 3);
      assert.equal(result.locked, 2);
      assert.equal(result.executed.length, 2);
      assert.deepEqual(result.executed[0].params, { text: "second", chat_id: -123 });
      assert.deepEqual(result.executed[1].params.allowed_updates, schema.updates);
      assert.deepEqual(result.overflow, []);
      await page.close();
      console.log("Telegram API browser", lang, width, result.count, "forms passed");
    }
  } finally {
    await browser.close();
  }
}
main().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
