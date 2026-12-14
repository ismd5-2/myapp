"use strict";
// Standalone browser acceptance. The fixture uses the real parser and assets, no provider credentials or writes.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const puppeteer = require("puppeteer-core");
const { inspect } = require("../services/workflowStudio");
const scoped = require("../services/frontendI18n");
const i18n = require("../services/i18n");
const root = path.join(__dirname, "..");
async function main() {
  const app = express();
  // Discover lazy dependencies from the Admin entry, just as the production page does.
  const keys = scoped.select(["/api/admin/assets/js/admin.js"]);
  app.use(express.json({ limit: "1mb" }), express.static(path.join(root, "public"), { index: false }));
  const filename = ".github/workflows/deploy.yml";
  const source = fs.readFileSync(path.join(root, filename), "utf8");
  const sha = "a".repeat(40),
    id = "b".repeat(24);
  const task = {
    id,
    kind: "github.workflow.run",
    sourceId: "12:456:2",
    sourceNamespace: "github-actions",
    status: "failed",
    isTerminal: true,
    progress: 67,
    metadata: { repositoryId: 12, runId: 456, runAttempt: 2, workflow: filename, sha },
    capabilities: { manage: true, retry: false }
  };
  const api = "/api/admin/code-editor";
  let saved = [];
  const file = "test/unit/workflow-studio.test.js";
  const suite = require("../services/ciSelection");
  const cases = suite.cases(fs.readFileSync(path.join(root, file), "utf8"));
  const requests = [];
  app.get("/api/admin/system/updates/ci/registry", (req, res) =>
    res.json(
      require("../services/ciEconomy").registry({
        ...req.query,
        page: Number(req.query.page),
        pageSize: Number(req.query.limit)
      })
    )
  );
  app.get(api + "/workflows/cases", (req, res) => res.json({ synced: req.query.file === file, cases }));
  app.post(api + "/workflows/selected", (req, res) => {
    requests.push(req.body);
    res.json({ accepted: true, requestId: "d".repeat(24) });
  });
  app.get("/", (_req, res) =>
    res.send(
      '<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/plugins/global/plugins.bundle.css"><link rel="stylesheet" href="/css/style.bundle.css"><div class="container py-5"><div class="card p-5" id="host"></div></div>'
    )
  );
  app.get(api + "/workflows", (_req, res) =>
    res.json({
      level: 4,
      files: [{ path: filename, tracked: true }],
      baseSha: sha,
      repository: "example/app",
      repositoryId: 12,
      generation: "c".repeat(64),
      runtimeSha: sha
    })
  );
  app.get(api + "/file", (_req, res) => res.json({ path: filename, content: source, revision: "base" }));
  app.post(api + "/workflows/inspect", (req, res) => res.json(inspect(req.body.content)));
  app.post(api + "/workflows/save", (req, res) => {
    saved.push(req.body);
    res.json({ revision: "next" });
  });
  app.get("/api/admin/system/tasks/list", (_req, res) => res.json({ items: [task] }));
  app.get("/api/admin/system/tasks/" + id, (_req, res) =>
    res.json({
      task,
      ciProgress: {
        jobs: [
          {
            name: "Smoke",
            status: "failed",
            steps: [{ name: "Check", status: "failed", number: 1 }],
            errors: ["<b>fixture error</b>"]
          }
        ]
      }
    })
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  server.unref();
  const browser = await puppeteer.launch({
    executablePath: process.env.BANKING_CHROMIUM_PATH || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    for (const lang of ["vi", "en"])
      for (const width of [320, 360, 390, 412, 1280]) {
        const page = await browser.newPage(),
          errors = [];
        page.on("pageerror", e => errors.push(e.message));
        page.setDefaultTimeout(7000);
        const mobile = width < 700;
        const resize = height => page.setViewport({ width, height, isMobile: mobile, hasTouch: mobile });
        await resize(820);
        await page.goto("http://127.0.0.1:" + server.address().port);
        await page.addScriptTag({ content: scoped.bootstrap({ lang, messages: i18n.bundle(lang, keys) }) });
        await page.addScriptTag({ path: path.join(root, "public/js/i18n.js") });
        await page.evaluate(
          theme => {
            document.documentElement.dataset.bsTheme = theme;
            document.documentElement.lang = window.App.i18n.language;
            window.messages = [];
            Object.assign(window.App, {
              toast: (message, bad) => {
                if (bad) window.messages.push(message);
              },
              request: async (url, options = {}) => {
                const res = await fetch(url, {
                  ...options,
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(options.body)
                });
                if (!res.ok) throw Error(url);
                return { data: await res.json() };
              },
              confirm: async () => true,
              ensureRecentAuth: async () => true,
              formatDateTime: value => value
            });
            window.TaskCenterLive = {
              acquire() {
                return () => {
                  window.liveReleased = true;
                };
              }
            };
          },
          lang === "vi" ? "light" : "dark"
        );
        for (const script of ["workflow-edits", "workflow-studio"])
          await page.addScriptTag({ path: path.join(root, "admin-assets/js", script + ".js") });
        await page.evaluate(async () => {
          window.dispose = await window.renderWorkflowStudio(document.querySelector("#host"), {
            vi: window.App.i18n.language === "vi",
            has: () => true,
            visible: () => true,
            fullCi: document.body
          });
        });
        const idle = () => page.waitForFunction(() => !document.querySelector("[aria-busy=true]"));
        const click = async query => {
          await page.waitForSelector(query, { visible: true });
          if (mobile) {
            const size = await page.$eval(query, el => [el.offsetWidth, el.offsetHeight]);
            assert.ok(Math.min(...size) >= 44, JSON.stringify({ lang, width, query, size }));
            await page.tap(query);
          } else await page.click(query);
          await idle();
        };
        const fit = async () => {
          const data = await page.evaluate(() => [
            document.documentElement.scrollWidth,
            innerWidth,
            window.messages,
            /(?:workflow_studio\.|frontend\.task_center_v2\.status_|code_editor\.change_)/.test(document.body.innerText)
          ]);
          assert.ok(data[0] <= data[1] + 1, JSON.stringify({ lang, width, data }));
          assert.deepEqual(data.slice(2), [[], false]);
        };
        await fit();
        for (const tab of ["files", "tests", "runs", "overview", "releases"]) {
          assert.equal(
            await page.$eval('[data-ci-tab="' + tab + '"]', el => el.textContent),
            i18n.translate(lang, "workflow_studio." + tab)
          );
        }
        const sourceLabel = i18n.translate(lang, "workflow_studio.source", { runtime: sha.slice(0, 10) });
        assert.ok(await page.evaluate(label => document.body.innerText.includes(label), sourceLabel));
        await click("[data-ci-path]");
        await fit();
        await click('[data-ci-job="deploy-isolated"]');
        await click('[data-ci-field="timeout-minutes"]');
        const target = '[data-ci-input="timeout-minutes"]';
        assert.equal(await page.$eval(target, el => el.value), "25");
        // Emulate the reduced viewport, a brief network loss and a tab switch while editing.
        if (mobile) {
          await resize(375);
          await page.tap(target);
        } else await page.click(target);
        await page.keyboard.press("End");
        await page.keyboard.press("Backspace");
        await page.keyboard.press("Backspace");
        await page.keyboard.type("30");
        if (mobile) {
          await page.setOfflineMode(true);
          const background = await browser.newPage();
          await background.bringToFront();
          await page.bringToFront();
          await background.close();
          await page.setOfflineMode(false);
        }
        assert.equal(await page.$eval(target, el => el.value), "30");
        await fit();
        await click('[data-ci-apply="timeout-minutes"]');
        if (mobile) await resize(820);
        await click('[data-ci-tab="review"]');
        assert.equal(
          await page.$$eval("#host pre", rows => rows.map(r => r.textContent.trim().slice(-2)).join("/")),
          "25/30"
        );
        await fit();
        const changed = await page.$eval("[data-ci-changes]", el => el.textContent);
        assert.ok(changed.includes("deploy-isolated") && !changed.includes("deploy,"));
        await click('[data-ci-tab="simulate"]');
        assert.equal(await page.$$eval("#host details", els => els.length), 3);
        assert.equal(saved.length, 0);
        await click("[data-ci-save]");
        assert.equal(saved.length, 1);
        assert.equal(
          saved[0].content,
          source.slice(0, source.indexOf("  deploy-isolated:")) +
            source.slice(source.indexOf("  deploy-isolated:")).replace("timeout-minutes: 25", "timeout-minutes: 30")
        );
        assert.equal(saved[0].revision, "base");
        saved = [];
        await click('[data-ci-tab="tests"]');
        await fit();
        await page.$eval("[data-ci-query]", el => {
          el.value = "workflow-studio";
          el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        });
        await idle();
        await click("[data-ci-select]");
        assert.ok(await page.$("[data-ci-start]"));
        await click("[data-ci-cases]");
        await click("[data-ci-case]");
        await fit();
        await page.evaluate(() => {
          const b = document.querySelector("[data-ci-start]");
          b.click();
          b.click();
        });
        await idle();
        assert.equal(requests.length, 1);
        const request = requests.pop();
        assert.deepEqual(request.files, [file]);
        assert.equal(request.sha, sha);
        assert.equal(request.repositoryId, 12);
        assert.equal(request.caseId, cases[0].id);
        assert.ok(await page.evaluate(() => document.body.innerText.includes("d".repeat(24))));
        await fit();
        await click('[data-ci-tab="runs"]');
        await page.evaluate(
          label =>
            Array.from(document.querySelectorAll("button"))
              .find(b => b.textContent === label)
              .click(),
          i18n.translate(lang, "workflow_studio.details")
        );
        await idle();
        await fit();
        assert.equal(await page.$eval("#host pre", el => el.textContent), "<b>fixture error</b>");
        assert.equal(await page.$("#host pre b"), null);
        assert.ok(await page.$('a[href*="/attempts/2"]'));
        assert.equal(
          await page.evaluate(() => {
            window.dispose();
            return window.liveReleased;
          }),
          true
        );
        assert.deepEqual(errors, []);
        await page.close();
        console.log("Workflow studio browser OK", lang, width);
      }
  } finally {
    await browser.close();
    server.close();
  }
}
main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
