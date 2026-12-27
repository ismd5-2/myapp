"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const puppeteer = require("puppeteer-core");

const siteTime = path.resolve(__dirname, "../../public/js/site-time.js");
const view = path.resolve(__dirname, "../../examples/addons/telegram-bot/views/admin.ejs");
const ui = path.resolve(__dirname, "../../examples/addons/telegram-bot/ui.js");

for (const [lang, width, numbered] of [
  ["vi", 390],
  ["en", 320],
  ["vi", 360, true]
]) {
  test(
    `Telegram broadcast selection stays stable across remote paging and search (${lang}, ${width}px)`,
    { timeout: 90000 },
    async t => {
      const chrome = process.env.PASSKEY_BROWSER_BIN || process.env.CHROME_PATH || "/usr/bin/chromium";
      assert.ok(fs.existsSync(chrome), `Chrome unavailable: ${chrome}`);
      const browser = await puppeteer.launch({
        executablePath: chrome,
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      t.after(async () => browser.close());
      const page = await browser.newPage();
      await page.setViewport({ width, height: 820 });
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      const html = ejs.render(fs.readFileSync(view, "utf8"), { lang, t: key => key });
      if (numbered) {
        await page.setRequestInterception(true);
        page.on("request", request => {
          const url = new URL(request.url());
          if (url.pathname === "/")
            return void request.respond({ contentType: "text/html", body: "<!doctype html><html></html>" });
          if (!/^\/plugins\/custom\/datatables\/datatables\.bundle\.(js|css)$/.test(url.pathname))
            return void request.abort();
          void request.respond({
            contentType: url.pathname.endsWith("js") ? "application/javascript" : "text/css",
            body: fs.readFileSync(path.join(__dirname, "../../public", url.pathname))
          });
        });
        await page.goto("http://local.invalid/");
      }
      await page.setContent(
        `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"></head><body>${html}</body></html>`
      );
      await page.evaluate(() => {
        globalThis.config = { site: {} };
        const chats = Array.from({ length: 25 }, (_, index) => ({
          chatId: String(-1000000 - index),
          title: "Store " + String(index + 1).padStart(2, "0"),
          username: "store_" + (index + 1),
          type: "group",
          botStatus: "administrator",
          lastSeenAt: new Date(Date.UTC(2026, 9, 18, 9, 0, -index)).toISOString()
        }));
        const getRows = query => {
          const term = (query.get("search") || "").trim().replace(/^@/, "").toLowerCase();
          const matches = chats.filter(
            item => !term || [item.title, item.chatId, item.username].some(text => text.toLowerCase().startsWith(term))
          );
          const limit = Number(query.get("limit") || "10");
          const offset = query.has("page")
            ? (Number(query.get("page")) - 1) * limit
            : Number(query.get("cursor") || "0");
          return {
            total: matches.length,
            items: matches.slice(offset, offset + limit),
            nextCursor: offset + limit < matches.length ? String(offset + limit) : null
          };
        };
        const handlers = new Map();
        const infinite = new Map();
        const requests = [];
        const exceptions = [];
        globalThis.__test = { requests, infinite, handlers, exceptions, chats };
        globalThis.App = {
          t: key => key,
          socket: {
            on(type, fn) {
              handlers.set(type, fn);
            },
            off(type) {
              handlers.delete(type);
            }
          },
          async request(url, options = {}) {
            requests.push({ url, method: options.method || "GET" });
            const route = new URL(url, "http://localhost");
            if (route.pathname.endsWith("/table-presentation")) return { data: { mode: "page", pageSize: 10 } };
            if (route.pathname.endsWith("/chats")) return { data: getRows(route.searchParams) };
            if (route.pathname.endsWith("/updates") || route.pathname.endsWith("/deliveries"))
              return { data: { items: [], total: 0, nextCursor: null } };
            if (route.pathname.endsWith("/settings"))
              return {
                data: {
                  chatId: "",
                  hasToken: true,
                  token: "",
                  commands: [],
                  ownerIds: [],
                  parseMode: "",
                  autoReply: true
                }
              };
            if (route.pathname.endsWith("/profile") || route.pathname.endsWith("/webhook")) return { data: {} };
            if (route.pathname.endsWith("/broadcast")) return { data: { sent: 0, failed: 0, results: [] } };
            throw Error("Unexpected request: " + url);
          },
          infiniteTable(options) {
            const key = options.target.getAttributeNames().find(name => name.startsWith("data-bot"));
            const handle = {
              options,
              destroyed: false,
              async check(force) {
                if (this.destroyed || !force || !options.hasMore()) return;
                return options.loadMore();
              },
              destroy() {
                this.destroyed = true;
              },
              reset() {}
            };
            if (key) infinite.set(key, handle);
            return handle;
          },
          actionMenu(actions, options = {}) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = options.label || "Actions";
            button.className = "mock-actions";
            button.addEventListener("click", () => {
              const entry = actions.find(action => /broadcast|phát tin/i.test(action.label || ""));
              if (entry) void entry.action();
            });
            return button;
          },
          confirm: async () => true,
          toast(message, error) {
            if (error) exceptions.push(message);
          }
        };
      });
      await page.addScriptTag({ content: fs.readFileSync(siteTime, "utf8") });
      if (numbered) {
        await page.addScriptTag({ path: path.join(__dirname, "../../public/plugins/global/plugins.bundle.js") });
        await page.addScriptTag({ path: path.join(__dirname, "../../public/js/ui-components.js") });
      }
      await page.addScriptTag({ content: fs.readFileSync(ui, "utf8") });
      await page.waitForFunction(
        () =>
          !document.querySelector("[data-bot-loading]") &&
          document.querySelectorAll("[data-bot-targets] tr").length === 10
      );
      const counts = () =>
        page.evaluate(() => ({
          targets: document.querySelectorAll("[data-bot-targets] tr").length,
          chats: document.querySelectorAll("[data-bot-chats] tr").length,
          selected: document.querySelector("[data-bot-target-count]").textContent,
          chatRequests: __test.requests.filter(item => item.url.includes("/chats?")).length
        }));
      assert.deepEqual(
        { targets: (await counts()).targets, chats: (await counts()).chats },
        { targets: 10, chats: 10 }
      );
      await page.click("[data-bot-tab=compose]");
      await page.evaluate(() => {
        const audience = document.querySelector("[data-bot-send] select[name=audience]");
        audience.value = "broadcast";
        audience.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await page.click("[data-bot-targets] input[type=checkbox]");
      assert.match((await counts()).selected, /1/);
      if (numbered) {
        const pager = '[data-table-id="account.telegram-broadcast-chats"] ';
        await page.click(pager + "[data-table-page=next]");
        await page.waitForFunction(() => document.querySelector("[data-bot-targets]").textContent.includes("Store 11"));
        await page.click("[data-bot-targets] input[type=checkbox]");
        await page.click(pager + "[data-table-page=first]");
        await page.waitForFunction(() => document.querySelector("[data-bot-targets] input[type=checkbox]")?.checked);
        assert.match((await counts()).selected, /2/);
        assert.ok(
          await page.evaluate(() => __test.requests.some(r => r.url.includes("/chats?") && r.url.includes("page=2")))
        );
        assert.deepEqual(await page.evaluate(() => __test.requests.filter(r => r.method !== "GET")), []);
        assert.deepEqual(errors, []);
        assert.deepEqual(await page.evaluate(() => __test.exceptions), []);
        await page.evaluate(() => window.dispatchEvent(new Event("app:navigate")));
        assert.equal(await page.$(pager.trim()), null);
        return;
      }
      // Two simultaneous scroll observers must only request one server page.
      await page.evaluate(async () => {
        await Promise.all([
          __test.infinite.get("data-bot-targets").check(true),
          __test.infinite.get("data-bot-chats").check(true)
        ]);
      });
      assert.equal((await counts()).targets, 20);
      assert.equal((await counts()).chats, 20);
      assert.equal((await counts()).chatRequests, 2);
      await page.evaluate(() => document.querySelectorAll("[data-bot-targets] input[type=checkbox]")[14].click());
      assert.match((await counts()).selected, /2/);
      // Search changes visible rows but must preserve both selections in the shared Set.
      await page.evaluate(() => {
        const input = document.querySelector("[data-bot-panel=chats] [data-bot-chat-filter] input");
        input.value = "Store 21";
        document.querySelector("[data-bot-panel=chats] [data-bot-chat-filter] button").click();
      });
      await page.waitForFunction(
        () =>
          document.querySelectorAll("[data-bot-chats] tr").length === 1 &&
          document.querySelector("[data-bot-chats]").textContent.includes("Store 21")
      );
      assert.match((await counts()).selected, /2/);
      assert.equal(
        await page.$eval("[data-bot-panel=compose] [data-bot-chat-filter] input", el => el.value),
        "Store 21"
      );
      await page.evaluate(() => {
        document.querySelector("[data-bot-panel=compose] [data-bot-chat-filter] input").value = "";
        document.querySelector("[data-bot-panel=compose] [data-bot-chat-filter] button").click();
      });
      await page.waitForFunction(() => document.querySelectorAll("[data-bot-targets] tr").length === 10);
      assert.equal(await page.$eval("[data-bot-targets] input[type=checkbox]", el => el.checked), true);
      assert.match((await counts()).selected, /2/);
      await page.evaluate(async () => {
        await __test.infinite.get("data-bot-chats").check(true);
      });
      assert.equal((await counts()).targets, 20);
      // Identical realtime refresh must not collapse already-loaded remote rows.
      await page.evaluate(() => {
        __test.handlers.get("telegram-bot:changed")();
      });
      await page.waitForFunction(() => __test.requests.filter(item => item.url.includes("/chats?")).length >= 6);
      assert.equal((await counts()).targets, 20);
      assert.match((await counts()).selected, /2/);
      // Native UI keeps max-20 recipient validation; avoid sending messages.
      await page.evaluate(() => document.querySelector("[data-bot-tab=compose]").click());
      const countLabel = await page.$eval("[data-bot-target-count]", el => el.textContent);
      assert.match(countLabel, /2/);
      const apiCalls = await page.evaluate(() => __test.requests.filter(item => item.method !== "GET"));
      assert.deepEqual(apiCalls, []);
      assert.deepEqual(errors, []);
      assert.deepEqual(await page.evaluate(() => __test.exceptions), []);
      await page.evaluate(() => window.dispatchEvent(new Event("app:navigate")));
      assert.equal(await page.evaluate(() => __test.infinite.get("data-bot-targets").destroyed), true);
    }
  );
}
