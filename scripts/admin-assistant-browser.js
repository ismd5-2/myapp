const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const puppeteer = require("puppeteer-core");
async function main() {
  const app = express();
  app.use(express.json());
  app.use(express.static(path.resolve(__dirname, "../public")));
  let posts = 0,
    previews = 0,
    executions = 0,
    items = [],
    briefs = [],
    configured = true;
  let patches = [],
    repairPosts = 0,
    repairApplies = 0;
  app.get("/", (_req, res) =>
    res.send(
      '<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/plugins/global/plugins.bundle.css"><link rel="stylesheet" href="/css/style.bundle.css"><div id="host" class="container py-5"></div>'
    )
  );
  app.get("/api/admin/core/assistant/settings", (_req, res) =>
    res.json({ data: { enabled: configured, configured, model: "fixture" } })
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
  app.get("/api/admin/core/assistant/briefs", (_req, res) => res.json({ data: briefs }));
  app.get("/api/admin/core/assistant/briefs/:id", (req, res) =>
    res.json({ data: briefs.find(item => item._id === req.params.id) })
  );
  app.post("/api/admin/core/assistant/briefs", (req, res) => {
    const item = {
      _id: "d".repeat(24),
      source: req.body,
      mode: "manual_template",
      baseline: {
        capturedAt: new Date().toISOString(),
        release: { coreVersion: "fixture", releaseSha: "a".repeat(40) },
        checksCompleted: false
      },
      workflow: require("../services/adminAssistantDevelopment").workflow
    };
    briefs.push(item);
    setTimeout(() => res.json({ data: item }), 100);
  });

  app.post("/api/admin/core/assistant/briefs/:id/progress", (req, res) => {
    const item = briefs.find(value => value._id === req.params.id);
    assert.equal(req.body.revision, item.revision || 0);
    item.revision = (item.revision || 0) + 1;
    item.progress ||= [];
    item.progress.push({ ...req.body, recordedAt: new Date().toISOString(), verification: "administrator_supplied" });
    setTimeout(() => res.json({ data: item }), 100);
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
  app.get("/api/admin/core/assistant/briefs/:id/patches", (_req, res) => res.json({ data: patches }));
  app.post("/api/admin/core/assistant/briefs/:id/patches", (req, res) => {
    repairPosts++;
    assert.deepEqual(req.body.paths, ["public/js/notes.js"]);
    patches = [
      {
        _id: "e".repeat(24),
        baseSha: "a".repeat(40),
        status: "proposed",
        summary: "repair fixture",
        createdAt: new Date().toISOString(),
        files: [{ path: "public/js/notes.js", before: "old", content: "<img src=x onerror=window.injected=true>" }]
      }
    ];
    setTimeout(() => res.json({ data: patches[0] }), 100);
  });
  app.get("/api/admin/core/assistant/patches/:id", (_req, res) => res.json({ data: patches[0] }));
  app.post("/api/admin/core/assistant/patches/:id/apply", (req, res) => {
    assert.equal(req.body.confirmed, true);
    repairApplies++;
    patches[0].status = "running";
    setTimeout(() => res.json({ data: patches[0] }), 100);
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  server.unref();
  const browser = await puppeteer.launch({
    executablePath: process.env.BANKING_CHROMIUM_PATH || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    for (const keyAvailable of [true, false])
      for (const lang of ["vi", "en"])
        for (const width of [390, 1280]) {
          patches = [];
          items = [];
          briefs = [];
          configured = keyAvailable;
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
              ensureRecentAuth: async () => true,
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
          await page.addScriptTag({ path: path.resolve(__dirname, "../admin-assets/js/admin-assistant.js") });
          await page.evaluate(async () => {
            window.disposeAI = await renderAdminAssistant(document.querySelector("#host"));
          });
          assert((await page.$eval("#host", el => el.textContent)).includes(messages.admin_ai.title));
          assert(!(await page.$eval("#host", el => el.textContent)).includes("admin_ai."));
          assert(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
            "layout must fit viewport"
          );
          if (!keyAvailable) assert.equal(await page.$eval("textarea", el => el.disabled), true);
          const postsBeforeBrief = posts;
          await page.type('[data-assistant-brief="form"] [name="title"]', "<img src=x onerror=window.injected=true>");
          await page.type('[data-assistant-brief="form"] [name="description"]', "Reproduce issue");
          await page.$eval('[data-assistant-brief="form"]', el => {
            el.requestSubmit();
            el.requestSubmit();
          });
          await page.waitForFunction(() =>
            document.querySelector('[data-assistant-brief="output"]').textContent.includes("Reproduce issue")
          );
          await page.waitForFunction(
            () => document.querySelector('[data-assistant-brief="history"]').options.length === 2
          );
          assert.equal(briefs.length, 1);
          assert.equal(posts, postsBeforeBrief);
          assert.equal(await page.$("#host img"), null);
          assert.equal(await page.evaluate(() => window.injected), undefined);
          assert(
            (await page.$eval('[data-assistant-brief="output"]', el => el.textContent)).includes(
              messages.admin_ai.brief_pending
            )
          );
          await page.evaluate(() => {
            URL.createObjectURL = blob => {
              blob.text().then(text => {
                window.briefExport = JSON.parse(text);
              });
              return "blob:fixture";
            };
            URL.revokeObjectURL = () => {};
            HTMLAnchorElement.prototype.click = () => {};
          });
          await page.evaluate(
            label => [...document.querySelectorAll("button")].find(el => el.textContent === label).click(),
            messages.admin_ai.brief_export
          );
          await page.waitForFunction(() => window.briefExport);
          assert.equal(
            await page.evaluate(() => window.briefExport.workflow.every(step => step.status === "pending")),
            true
          );
          assert.equal(await page.evaluate(() => window.briefExport.mode), "manual_template");
          await page.select('[data-assistant-brief="history"]', "");
          assert.equal(await page.$eval('[data-assistant-brief="output"]', el => el.textContent), "");
          await page.select('[data-assistant-brief="history"]', "d".repeat(24));
          await page.waitForFunction(() =>
            document.querySelector('[data-assistant-brief="output"]').textContent.includes("Reproduce issue")
          );

          await page.select('[data-assistant-progress="form"] [name="step"]', "test");
          await page.select('[data-assistant-progress="form"] [name="status"]', "reported_complete");
          assert.equal(
            await page.$eval('[data-assistant-progress="form"] [name="releaseSha"]', el => el.required),
            true
          );
          await page.type('[data-assistant-progress="form"] [name="releaseSha"]', "b".repeat(40));
          await page.type(
            '[data-assistant-progress="form"] [name="note"]',
            "<img src=x onerror=window.injected=true> regression evidence"
          );
          await page.$eval('[data-assistant-progress="form"]', el => {
            el.requestSubmit();
            el.requestSubmit();
          });
          await page.waitForFunction(() =>
            document.querySelector('[data-assistant-brief="output"]').textContent.includes("regression evidence")
          );
          assert.equal(briefs[0].progress.length, 1);
          assert.equal(briefs[0].revision, 1);
          assert.equal(posts, postsBeforeBrief);
          assert.equal(await page.$("#host img"), null);
          assert(
            await page.$eval(
              '[data-assistant-brief="output"]',
              (el, label) => el.textContent.includes(label),
              messages.admin_ai.progress_status_reported_complete
            )
          );
          await page.evaluate(() => {
            window.briefExport = null;
          });
          await page.evaluate(
            label => [...document.querySelectorAll("button")].find(el => el.textContent === label).click(),
            messages.admin_ai.brief_export
          );
          await page.waitForFunction(() => window.briefExport);
          assert.equal(
            await page.evaluate(() => window.briefExport.workflow.find(step => step.step === "test").status),
            "reported_complete"
          );
          assert.equal(await page.evaluate(() => window.briefExport.progress.length), 1);
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          if (!keyAvailable) {
            if (process.env.ADMIN_AI_SCREENSHOT_DIR && lang === "vi")
              await page.screenshot({
                path: path.join(process.env.ADMIN_AI_SCREENSHOT_DIR, "assistant-" + width + ".png"),
                fullPage: true
              });
            assert.equal(posts, postsBeforeBrief);
            await page.evaluate(() => disposeAI());
            assert.equal(await page.evaluate(() => App.socket.listeners.size), 0);
            await page.close();
            continue;
          }
          const repairBefore = repairPosts,
            applyBefore = repairApplies;
          await page.type("[data-assistant-repair-paths]", "public/js/notes.js");
          await page.$eval("[data-assistant-repair-generate]", el => {
            el.click();
            el.click();
          });
          await page.waitForFunction(() =>
            document.querySelector('[data-assistant-repair="panel"]').textContent.includes("repair fixture")
          );
          assert.equal(repairPosts, repairBefore + 1);
          assert.equal(await page.$("#host img"), null);
          await page.evaluate(() => {
            App.confirm = () =>
              new Promise(resolve => {
                window.resolvePatchConfirm = resolve;
              });
          });
          await page.click("[data-assistant-repair-apply]");
          await page.waitForFunction(() => typeof window.resolvePatchConfirm === "function");
          await page.select('[data-assistant-brief="history"]', "");
          await page.evaluate(() => window.resolvePatchConfirm(true));
          await new Promise(resolve => setTimeout(resolve, 150));
          assert.equal(repairApplies, applyBefore, "changing briefs while confirming must not apply a repair");
          await page.evaluate(() => {
            App.confirm = async () => window.confirmAnswer === true;
          });
          await page.select('[data-assistant-brief="history"]', "d".repeat(24));
          await page.waitForFunction(
            () => document.querySelector("[data-assistant-repair-history]").options.length === 2
          );
          await page.select("[data-assistant-repair-history]", "e".repeat(24));
          await page.waitForFunction(() => !document.querySelector("[data-assistant-repair-apply]").disabled);
          await page.evaluate(() => (window.confirmAnswer = false));
          await page.click("[data-assistant-repair-apply]");
          await new Promise(resolve => setTimeout(resolve, 100));
          assert.equal(repairApplies, applyBefore);
          await page.evaluate(() => (window.confirmAnswer = true));
          await page.$eval("[data-assistant-repair-apply]", el => {
            el.click();
            el.click();
          });
          await new Promise(resolve => setTimeout(resolve, 250));
          assert.equal(repairApplies, applyBefore + 1);
          assert.equal(await page.$eval("[data-assistant-repair-apply]", el => el.disabled), true);
          await page.evaluate(() => (window.confirmAnswer = false));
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
      "PASS: UI vi/en at 390/1280, duplicate-submit guard, text-only output, preview-only, cancel, double confirmation, key-free briefs/export/history, repair review/cancel/duplicate guards and socket cleanup"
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
