"use strict";
const { launch } = require("puppeteer-core");
const assert = require("node:assert/strict");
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
      const page = await browser.newPage();
      await page.setViewport({ width, height: 820 });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setContent('<html lang="' + lang + '"><body><main></main></body></html>');
      await page.addScriptTag({ path: "admin-assets/js/telegram-store.js" });
      const outcome = await page.evaluate(
        async messages => {
          const vi = document.documentElement.lang === "vi";
          const menu = {
            pages: [
              {
                key: "home",
                text: { vi: "Xin chào", en: "Welcome" },
                rows: [[{ title: { vi: "Mở", en: "Open" }, action: "home" }]]
              }
            ],
            offers: [],
            terms: {},
            privacy: {},
            faq: {}
          };
          const calls = [];
          window.App = {
            t: key => messages[key.split(".")[1]],
            request: async (url, o) => {
              if (o.body) calls.push(o.body);
              return {
                data: {
                  menu,
                  version: 0,
                  release: 0,
                  paused: true,
                  products: [],
                  events: [],
                  counts: [],
                  history: [],
                  permissions: ["draft", "publish", "test"]
                }
              };
            },
            confirm: async () => true,
            toast: () => {},
            ensureRecentAuth: async () => true
          };
          await window.renderTelegramStore(document.querySelector("main"), "test", new AbortController().signal);
          const click = async label => {
            const node = [...document.querySelectorAll("button")].find(n => n.textContent === label);
            if (!node) throw Error(label);
            await node.onclick();
          };
          await click(vi ? "+ Màn hình" : "+ Screen");
          const input = document.querySelector("textarea");
          input.value = "Chào Quang";
          input.dispatchEvent(new Event("input"));
          await click(vi ? "Lưu nháp" : "Save draft");
          for (const label of vi
            ? ["Cài đặt", "Sản phẩm", "Vận hành", "Phiên bản", "Thiết kế"]
            : ["Settings", "Products", "Operations", "Releases", "Design"])
            await click(label);
          return calls[0].menu.pages[1].text.vi;
        },
        require("../locales/telegram/" + lang + ".json").messages
      );
      assert.equal(outcome, "Chào Quang");
      assert.deepEqual(errors, []);
      console.log("PASS", lang, width);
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
