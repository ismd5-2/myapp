const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const puppeteer = require("puppeteer-core");
const express = require("express");
const directory = path.resolve(__dirname, "../../examples/addons/ai-voice-studio");
test("async TTS UI localizes, reconciles socket events and releases listeners on mobile/desktop", async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
    headless: true
  });
  const app = express();
  app.use(express.json());
  let posts = 0;
  const job = {
    id: "a".repeat(24),
    status: "queued",
    completedChunks: 0,
    totalChunks: 100,
    progress: 0,
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    response_format: "wav"
  };
  app.get("/api/addons/ai-voice-studio/voices", (_req, res) =>
    res.json({ data: { voices: [{ id: "diem_trinh", name: "Diễm Trinh" }] } })
  );
  app.get("/api/addons/ai-voice-studio/jobs", (_req, res) => res.json({ data: [] }));
  app.post("/api/addons/ai-voice-studio/jobs", (_req, res) => {
    posts++;
    res.status(202).json({ data: job });
  });
  app.post("/api/addons/ai-voice-studio/jobs/:id/cancel", (_req, res) =>
    res.json({ data: { ...job, status: "cancelled" } })
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  try {
    for (const lang of ["vi", "en"])
      for (const width of [390, 1280]) {
        const messages = JSON.parse(fs.readFileSync(path.join(directory, "locales", lang + ".json")));
        const t = key => key.split(".").reduce((v, k) => v?.[k], messages) || key;
        app.get("/fixture-" + lang + width, async (_req, res) =>
          res.send(await ejs.renderFile(path.join(directory, "views/voice-studio.ejs"), { tAddon: t }))
        );
        const page = await browser.newPage();
        await page.setViewport({ width, height: 800 });
        await page.goto("http://127.0.0.1:" + server.address().port + "/fixture-" + lang + width);
        await page.evaluate(messages => {
          const listeners = new Map();
          window.App = {
            addonT: (_root, key) => key.split(".").reduce((v, k) => v?.[k], messages),
            toast: () => {},
            confirm: async () => false,
            socket: { on: (name, fn) => listeners.set(name, fn), off: name => listeners.delete(name) }
          };
          window.testListeners = listeners;
        }, messages);
        await page.addScriptTag({ path: path.join(directory, "assets/voice-studio.js") });
        await page.evaluate(() => QuangVoiceStudio.init(document.querySelector('[data-addon-page="ai-voice-studio"]')));
        await page.waitForFunction(() => document.querySelector('select[name="voice"]').value === "diem_trinh");
        await page.type('textarea[name="input"]', "Xin chào QuangIT");
        await page.click('button[type="submit"]');
        await page.waitForFunction(() => document.querySelector("[data-voice-jobs]").children.length === 1);
        assert((await page.$eval("[data-voice-jobs]", node => node.textContent)).includes(t("jobs.queued")));
        const before = posts;
        await page.click("[data-voice-jobs] button"); // Confirm returns false: no cancel mutation.
        assert.equal(posts, before);
        await page.evaluate(
          job =>
            testListeners.get("addon:ai-voice-studio:job")({
              ...job,
              status: "running",
              completedChunks: 12,
              progress: 12
            }),
          job
        );
        assert.equal(await page.$eval("progress", node => node.value), 12);
        await page.evaluate(() => document.querySelector('[data-addon-page="ai-voice-studio"]').remove());
        await page.waitForFunction(() => testListeners.size === 0);
        await page.close();
      }
  } finally {
    server.close();
    await browser.close();
  }
});
