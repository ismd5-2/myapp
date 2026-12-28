"use strict";
const { launch } = require("puppeteer-core");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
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
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width, height: 820 });
      await page.setRequestInterception(true);
      page.on("request", r =>
        r.respond({
          contentType: "text/html",
          body:
            '<html lang="' +
            lang +
            '"><meta name="viewport" content="width=device-width"><input type="password"><main></main></html>'
        })
      );
      await page.goto("https://stub.example/");
      await page.addScriptTag({ path: "admin-assets/js/telegram-roles.js" });
      const key = createHash("sha256").update("[123456789]").digest("hex");
      await page.evaluate(
        async (messages, key) => {
          const calls = (window.calls = []);
          const row = { key, mask: "•••6789", configured: ["login", "addon"], conflict: true };
          window.App = {
            t: k => messages[k.split(".").pop()] || k,
            request: async (url, options) => {
              calls.push([url, options]);
              if (url.endsWith("/apply"))
                return {
                  data: {
                    verified: true,
                    command: "/verify fixture",
                    expires: new Date(Date.now() + 300000).toISOString()
                  }
                };
              if (url.endsWith("/preview"))
                return {
                  data: {
                    ticket: "test",
                    username: "fixture_bot",
                    route: "login",
                    pending: 0,
                    configured: row.configured,
                    after: ["core"],
                    routeAfter: "core",
                    messageChange: true,
                    standaloneChange: true
                  }
                };
              return { data: { rows: [row], addon: true } };
            },
            ensureRecentAuth: async () => true,
            confirm: async () => true,
            toast: () => {}
          };
          window.watchTelegramRole(document.querySelector("input"), "core");
          await window.renderTelegramRoles(document.querySelector("main"), new AbortController().signal, () => {});
        },
        require("../locales/telegram/" + lang + ".json").messages,
        key
      );
      await page.type("input", "123456789:private_fixture");
      await page.waitForFunction(() => document.querySelector('[role="status"]').textContent.includes("OTP"), {
        timeout: 3000
      });
      assert.equal(await page.evaluate(() => JSON.stringify(window.calls).includes("private_fixture")), false);
      await page.click('[data-role-action="roleTo_core"]');
      await page.waitForSelector('[data-role-action="roleConfirm"]', { timeout: 2500 });
      assert.equal(await page.evaluate(() => window.calls.some(([p]) => p.endsWith("/apply"))), false);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await page.evaluate(() => document.body.innerText.includes("telegram.role")), false);
      await page.click('[data-role-action="roleConfirm"]');
      await page.waitForSelector("code", { timeout: 2500 });
      assert.equal(await page.$eval("code", e => e.textContent), "/verify fixture");
      assert.deepEqual(errors, []);
      await page.close();
      console.log("PASS", lang, width);
    }
  } finally {
    await browser.close();
  }
}
main().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
