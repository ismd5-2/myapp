const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const puppeteer = require("puppeteer-core");
async function main() {
  const app = express();
  app.use(express.json());
  let posts = 0,
    previews = 0,
    executions = 0,
    items = [];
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
  app.get("/api/admin/core/assistant/actions", (_req, res) => res.json({ data: items }));
  app.post("/api/admin/core/assistant/actions/preview", (req, res) => {
    previews++;
    items = [
      {
        _id: "b".repeat(24),
        action: req.body.action,
        status: "prepared",
        preview: { scope: "fixture", target: "<img src=x onerror=window.injected=true>" },
        expiresAt: new Date(Date.now() + 60000).toISOString()
      }
    ];
    setTimeout(() => res.json({ data: items[0] }), 50);
  });
  app.post("/api/admin/core/assistant/actions/:id/execute", (req, res) => {
    assert.equal(req.body.confirmed, true);
    executions++;
    items[0].status = "succeeded";
    setTimeout(() => res.json({ data: items[0] }), 50);
  });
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
        items = [];
        const page = await browser.newPage();
        await page.setViewport({ width, height: 800 });
        const messages = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../locales/" + lang + ".json")));
        await page.goto("http://127.0.0.1:" + server.address().port);
        await page.evaluate(messages => {
          window.App = {
            t: key => key.split(".").reduce((v, k) => v?.[k], messages) || key,
            formatDateTime: value => value,
            toast: () => {},
            confirm: async () => window.confirmAnswer === true,
            socket: {
              listeners: new Map(),
              on(event, fn) {
                this.listeners.set(event, fn);
              },
              off(event, fn) {
                if (this.listeners.get(event) === fn) this.listeners.delete(event);
              }
            },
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
        const beforePreview = previews,
          beforeExecute = executions;
        await page.evaluate(label => {
          const el = [...document.querySelectorAll("button")].find(el => el.textContent === label);
          el.click();
          el.click();
        }, messages.admin_ai.preview);
        await page.waitForFunction(
          label => [...document.querySelectorAll("button")].some(el => el.textContent === label),
          {},
          messages.admin_ai.execute
        );
        assert.equal(previews, beforePreview + 1);
        assert.equal(executions, beforeExecute);
        await page.evaluate(label => {
          [...document.querySelectorAll("button")].find(el => el.textContent === label).click();
        }, messages.admin_ai.execute);
        await page.waitForFunction(
          label => [...document.querySelectorAll("button")].some(el => el.textContent === label && !el.disabled),
          {},
          messages.admin_ai.execute
        );
        assert.equal(executions, beforeExecute);
        await page.evaluate(label => {
          window.confirmAnswer = true;
          const el = [...document.querySelectorAll("button")].find(el => el.textContent === label);
          el.click();
          el.click();
        }, messages.admin_ai.execute);
        await page.waitForFunction(
          label => document.querySelector("#host").textContent.includes(label),
          {},
          messages.admin_ai.action_succeeded
        );
        assert.equal(executions, beforeExecute + 1);
        assert.equal(await page.$("#host img"), null);
        await page.evaluate(() => disposeAI());
        assert.equal(await page.evaluate(() => App.socket.listeners.size), 0);
        await page.close();
      }
    console.log(
      "PASS: UI vi/en at 390/1280, duplicate-submit guard, text-only output, preview-only, cancel, double confirmation and socket cleanup"
    );
  } finally {
    await browser.close();
    server.close();
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
