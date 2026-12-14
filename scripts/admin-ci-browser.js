const assert = require("node:assert/strict");
const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const puppeteer = require("puppeteer-core");
async function main() {
  const app = express();
  app.use(express.json());
  app.use(express.static(path.resolve(__dirname, "../public")));
  app.get("/", (_req, res) =>
    res.send(
      '<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/plugins/global/plugins.bundle.css"><link rel="stylesheet" href="/css/style.bundle.css"><div id="host" class="container py-5"></div>'
    )
  );
  let posts = 0,
    queued = false;
  const sha = "a".repeat(40);
  const status = () => ({
    available: true,
    current: { sha, version: "fixture" },
    latest: { sha },
    fullCi: { available: true, sha, status: queued ? "requested" : "not_run" },
    history: [],
    changes: [],
    versions: []
  });
  app.get("/api/admin/system/updates/ci", (_req, res) => res.json({ data: { fullCi: status().fullCi } }));
  app.post("/api/admin/system/updates/ci", (req, res) => {
    assert.equal(req.body.confirm, "FULL_CI");
    posts++;
    queued = true;
    setTimeout(() => res.status(202).json({ data: { started: true, fullCi: status().fullCi } }), 100);
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  server.unref();
  const browser = await puppeteer.launch({
    executablePath: process.env.BANKING_CHROMIUM_PATH || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    for (const lang of ["vi", "en"])
      for (const width of [390, 1280]) {
        queued = false;
        const before = posts;
        const page = await browser.newPage();
        await page.setViewport({ width, height: 800 });
        await page.goto("http://127.0.0.1:" + server.address().port);
        const messages = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../locales/" + lang + ".json")));
        await page.evaluate(messages => {
          window.authAllowed = false;
          window.App = {
            t: key => key.split(".").reduce((v, k) => v?.[k], messages) || key,
            formatDateTime: value => value,
            toast: () => {},
            ensureRecentAuth: async () => window.authAllowed,
            confirm: async () => false,
            socket: {
              connected: false,
              listeners: new Map(),
              on(name, fn) {
                this.listeners.set(name, fn);
              },
              off(name) {
                this.listeners.delete(name);
              },
              emit() {}
            },
            request: async (url, options = {}) => {
              const r = await fetch(url, {
                method: options.method || "GET",
                headers: { "Content-Type": "application/json" },
                body: options.body ? JSON.stringify(options.body) : undefined
              });
              if (!r.ok) throw Error("fixture_error");
              return r.json();
            }
          };
        }, messages);
        await page.addScriptTag({ path: path.resolve(__dirname, "../admin-assets/js/admin-github-center.js") });
        await page.evaluate(() => {
          window.cleanupCI = renderAdminFullCi(document.querySelector("#host"), { vi: true, canWrite: true });
        });
        const label = messages.frontend.admin_updates.run_full_ci;
        await page.waitForFunction(
          label => [...document.querySelectorAll("button")].some(el => el.textContent === label && !el.disabled),
          {},
          label
        );
        await page.evaluate(
          label => [...document.querySelectorAll("button")].find(el => el.textContent === label).click(),
          label
        );
        await new Promise(r => setTimeout(r, 100));
        assert.equal(posts, before, "recent-auth cancellation must not dispatch");
        await page.evaluate(label => {
          window.authAllowed = true;
          const b = [...document.querySelectorAll("button")].find(el => el.textContent === label);
          b.click();
          b.click();
        }, label);
        await page.waitForFunction(
          label => [...document.querySelectorAll("button")].find(el => el.textContent === label).disabled,
          {},
          label
        );
        await new Promise(r => setTimeout(r, 200));
        assert.equal(posts, before + 1, "double click must send one request");
        await page.evaluate(
          ({ sha }) =>
            App.socket.listeners.get("system:updates:meta")({
              fullCi: {
                available: true,
                sha,
                status: "completed",
                conclusion: "failure",
                repository: "sample-team/widget",
                url: "https://github.com/sample-team/widget/actions/runs/12",
                failures: [
                  {
                    job: "job",
                    step: "<img src=x onerror=window.injected=true>",
                    conclusion: "failure",
                    url: "https://github.com/sample-team/widget/actions/runs/12/job/100"
                  }
                ]
              }
            }),
          { sha }
        );
        assert.equal(await page.$("#host img"), null);
        assert.equal(await page.evaluate(() => window.injected), undefined);
        assert(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          "Full CI layout must fit viewport"
        );
        const hrefs = await page.$$eval("a", els => els.map(el => el.href));
        assert(hrefs.includes("https://github.com/sample-team/widget/actions/runs/12/job/100"));
        await page.evaluate(() => cleanupCI());
        assert.equal(await page.evaluate(() => App.socket.listeners.size), 0);
        await page.close();
      }
    console.log(
      "PASS: Full CI Admin Chromium vi/en 390/1280, recent-auth cancellation, one double-click request, status/errors/new-repo links, text-only rendering and socket cleanup; fixture dispatch only"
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
