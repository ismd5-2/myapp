const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const puppeteer = require("puppeteer-core");
async function main() {
  const app = express();
  app.use(express.json());
  let posts = 0;
  app.get("/", (_req, res) =>
    res.send('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="host"></div>')
  );
  app.get("/api/admin/core/assistant/settings", (_req, res) =>
    res.json({ data: { enabled: true, configured: true, model: "fixture" } })
  );
  app.get("/api/admin/core/assistant/conversations", (_req, res) => res.json({ data: [] }));
  app.get("/api/admin/core/assistant/snapshot", (_req, res) =>
    res.json({ data: { collectedAt: new Date().toISOString(), readiness: { ready: true } } })
  );
  app.post("/api/admin/core/assistant/chat", (_req, res) => {
    posts++;
    setTimeout(
      () =>
        res.json({
          data: {
            conversationId: "a".repeat(24),
            content: '<img src=x onerror="window.injected=true"> Evidence only',
            evidenceAt: new Date().toISOString(),
            usage: { inputTokens: 10, outputTokens: 2 }
          }
        }),
      100
    );
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const browser = await puppeteer.launch({
    executablePath: process.env.BANKING_CHROMIUM_PATH || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    for (const lang of ["vi", "en"])
      for (const width of [390, 1280]) {
        const page = await browser.newPage();
        await page.setViewport({ width, height: 800 });
        const messages = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../locales/" + lang + ".json")));
        await page.goto("http://127.0.0.1:" + server.address().port);
        await page.evaluate(messages => {
          window.App = {
            t: key => key.split(".").reduce((v, k) => v?.[k], messages) || key,
            formatDateTime: value => value,
            toast: () => {},
            request: async (url, options = {}) => {
              const res = await fetch(url, {
                method: options.method || "GET",
                headers: { "Content-Type": "application/json" },
                body: options.body ? JSON.stringify(options.body) : undefined
              });
              return res.json();
            }
          };
        }, messages);
        await page.addScriptTag({ path: path.resolve(__dirname, "../public/js/admin-assistant.js") });
        await page.evaluate(async () => {
          window.disposeAI = await renderAdminAssistant(document.querySelector("#host"));
        });
        assert((await page.$eval("#host", el => el.textContent)).includes(messages.admin_ai.title));
        assert(!(await page.$eval("#host", el => el.textContent)).includes("admin_ai."));
        await page.type("textarea", "Check status");
        const before = posts;
        await page.$eval("textarea", el => {
          el.form.requestSubmit();
          el.form.requestSubmit();
        });
        await page.waitForFunction(() => !document.querySelector("textarea").disabled);
        assert.equal(posts, before + 1);
        assert.equal(await page.$("#host img"), null);
        assert.equal(await page.evaluate(() => window.injected), undefined);
        await page.evaluate(() => disposeAI());
        await page.close();
      }
    console.log("PASS: UI vi/en at 390/1280, duplicate-submit guard, text-only output and cleanup");
  } finally {
    await browser.close();
    server.close();
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
