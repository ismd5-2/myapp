"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const puppeteer = require("puppeteer-core");

test(
  "Task Center renders precise CI failures and timing, refreshes the open section, and respects log permissions",
  { skip: !process.env.PASSKEY_BROWSER_BIN && "requires disposable Chromium", timeout: 90000 },
  async () => {
    const labels = { en: require("../../locales/en.json"), vi: require("../../locales/vi.json") };
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const errors = [];
    try {
      for (const language of ["vi", "en"]) {
        for (const width of [320, 390, 1280]) {
          const page = await browser.newPage();
          page.on("pageerror", error => errors.push(error.message));
          await page.setViewport({ width, height: 844 });
          await page.setContent(
            '<!doctype html><html><body><main id="fixture" style="padding:8px"></main></body></html>'
          );
          await page.addStyleTag({ path: path.resolve("public/css/style.bundle.css") });
          await page.evaluate(
            ({ dictionary, language, dark }) => {
              document.documentElement.lang = language;
              document.documentElement.dataset.bsTheme = dark ? "dark" : "light";
              const id = "c".repeat(24);
              const start = new Date(Date.now() - 10000).toISOString();
              const task = {
                id,
                title: "GitHub Actions: full-ci.yml",
                kind: "github.workflow.run",
                category: "update",
                source: "github",
                sourceNamespace: "github-actions",
                sourceId: "1414460988:12345:1",
                status: "running",
                isTerminal: false,
                version: 1,
                progressMode: "determinate",
                progress: 33,
                progressCompleted: 1,
                progressTotal: 3,
                progressUnit: "steps",
                message: "Unit checks → Node assertions",
                startedAt: start,
                createdAt: start,
                lastSeenAt: start,
                metadata: { ciProgressTotalKnown: false, ciEtaState: "insufficient_history" },
                capabilities: { viewLogs: true }
              };
              window.ciData = {
                task,
                ciProgress: {
                  seen: 2,
                  completed: 0,
                  completeList: false,
                  totalKnown: false,
                  processedSteps: 1,
                  totalSteps: 3,
                  percent: 33,
                  startedAt: start,
                  checkedAt: start,
                  eta: { state: "insufficient_history" },
                  running: [
                    { job: 1, step: 2, name: "Unit checks", stepName: "Node assertions" },
                    { job: 2, step: 1, name: "Browser checks", stepName: "Chromium regression" }
                  ],
                  jobs: [
                    {
                      id: 101,
                      name: "Unit checks",
                      status: "in_progress",
                      startedAt: start,
                      url: "https://github.com/ismd5-2/myapp/actions/runs/12345/job/101",
                      steps: [
                        { number: 1, name: "Install dependencies", status: "completed", conclusion: "success" },
                        { number: 2, name: "Node assertions", status: "in_progress" }
                      ],
                      errors: []
                    },
                    {
                      id: 102,
                      name: "Browser checks",
                      status: "in_progress",
                      steps: [{ number: 1, name: "Chromium regression", status: "in_progress" }],
                      errors: []
                    }
                  ]
                }
              };
              window.detailReads = 0;
              window.releasedWatch = false;
              window.App = {
                t: (key, vars = {}) => {
                  const value = key.split(".").reduce((item, part) => item?.[part], dictionary) || key;
                  return String(value).replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? "{" + name + "}"));
                },
                formatDateTime: value => value,
                request: async url => {
                  if (url.includes("/summary")) return { data: { total: 1, active: 1, stale: 0, failed24h: 0 } };
                  if (url.includes("/list?")) return { data: { items: [structuredClone(window.ciData.task)] } };
                  if (url.includes("?nativeProgress=true")) {
                    window.detailReads++;
                    if (window.delayDetail)
                      await new Promise(resolve => {
                        window.resolveDetail = resolve;
                      });
                    return { data: structuredClone(window.ciData) };
                  }
                  throw new Error("Unexpected fixture request: " + url);
                },
                ui: {
                  remoteTable: options => {
                    const reload = async () => {
                      options.target.replaceChildren();
                      const result = await options.fetchPage({
                        limit: options.limit,
                        signal: new AbortController().signal
                      });
                      if (result.items.length) options.append(result.items);
                      else options.onEmpty?.();
                    };
                    return { reload, ready: reload(), destroy: () => {} };
                  }
                }
              };
            },
            { dictionary: labels[language], language, dark: width === 390 }
          );
          await page.addScriptTag({ path: path.resolve("admin-assets/js/task-center-live.js") });
          await page.evaluate(() => {
            window.TaskCenterLive = {
              ...window.TaskCenterLive,
              acquire: ({ onChanged, onSnapshot }) => {
                window.taskChange = onChanged;
                window.taskSnapshot = onSnapshot;
                return () => {
                  window.releasedWatch = true;
                };
              }
            };
          });
          await page.addScriptTag({ path: path.resolve("admin-assets/js/task-center-v2.js") });
          await page.evaluate(language => {
            window.unmountFixture = window.renderUnifiedTaskCenterV2(
              document.querySelector("#fixture"),
              language === "vi"
            );
          }, language);
          await page.waitForSelector("[data-task-center-row]");
          const t = labels[language].frontend.task_center_v2;
          const initialText = await page.$eval("[data-task-center-row]", item => item.textContent);
          assert.ok(initialText.includes("1 / 3"));
          assert.ok(initialText.includes("33%"));
          assert.ok(initialText.includes("Unit checks → Node assertions"));
          assert.ok(initialText.includes(t.ci_progress_known_steps));
          await page.click("[data-task-center-row] button.btn-light-primary");
          await page.waitForSelector("dialog[open] [data-ci-progress]");
          const overview = await page.$eval("dialog", item => item.textContent);
          assert.ok(overview.includes("Unit checks →"));
          assert.ok(overview.includes("Browser checks →"));
          assert.ok(overview.includes(t.ci_eta_unknown));
          await page.waitForFunction(
            label => document.querySelector("dialog [data-ci-elapsed]")?.textContent.includes(label),
            {},
            t.ci_elapsed
          );
          await page.evaluate(() => {
            const finish = new Date(Date.now() + 60000).toISOString();
            window.ciData.task.version = 2;
            window.ciData.ciProgress.eta = { state: "estimated", estimatedFinishAt: finish, samples: 4 };
            window.taskChange({ taskId: window.ciData.task.id });
          });
          await page.waitForFunction(
            label => document.querySelector("dialog")?.textContent.includes(label),
            {},
            t.ci_estimated_finish
          );
          await page.click('[data-task-center-section="steps"]');
          await page.waitForSelector('dialog [data-ci-job="102"]');
          await page.evaluate(() => {
            document.querySelector('dialog [data-ci-job="102"]').open = false;
            const result = window.ciData;
            const finish = new Date().toISOString();
            Object.assign(result.task, {
              status: "failed",
              isTerminal: true,
              version: 3,
              progress: 100,
              progressCompleted: 3,
              finishedAt: finish
            });
            Object.assign(result.ciProgress, {
              percent: 100,
              completed: 2,
              processedSteps: 3,
              completeList: true,
              totalKnown: true,
              finishedAt: finish,
              running: [],
              eta: { state: "completed" }
            });
            Object.assign(result.ciProgress.jobs[0], {
              status: "completed",
              conclusion: "failure",
              finishedAt: finish,
              errors: [
                {
                  title: "Authentication assertions failed",
                  path: "test/auth.test.js",
                  line: 42,
                  message: 'Expected HTTP 401; received 500.\n<img src=x onerror="window.ciXss=true">'
                }
              ]
            });
            Object.assign(result.ciProgress.jobs[0].steps[1], { status: "completed", conclusion: "failure" });
            Object.assign(result.ciProgress.jobs[1], { status: "completed", conclusion: "success" });
            Object.assign(result.ciProgress.jobs[1].steps[0], { status: "completed", conclusion: "success" });
            window.taskChange({ taskId: result.task.id });
          });
          await page.waitForFunction(() =>
            document.querySelector("dialog [data-ci-error]")?.textContent.includes("Expected HTTP 401; received 500.")
          );
          assert.equal(
            await page.$eval('[data-task-center-section="steps"]', button => button.getAttribute("aria-pressed")),
            "true"
          );
          assert.equal(await page.$eval('dialog [data-ci-job="102"]', item => item.open), false);
          const failedText = await page.$eval("dialog [data-ci-progress]", item => item.textContent);
          assert.ok(failedText.includes("3/3"));
          assert.ok(failedText.includes("100%"));
          assert.ok(failedText.includes("test/auth.test.js:42"));
          assert.ok(failedText.includes(t.status_failed));
          assert.equal(
            await page.evaluate(() => Boolean(window.ciXss || document.querySelector("[data-ci-error] img"))),
            false
          );
          const result = await page.evaluate(() =>
            window.TaskCenterLive.progressView(
              { ...window.ciData.task, status: "running", isTerminal: false },
              window.App.t
            )
          );
          assert.equal(result.percent, 99, "active discovery never renders completed 100%");
          await page.evaluate(() => {
            window.ciData.task.version = 4;
            window.ciData.task.capabilities.viewLogs = false;
            window.taskChange({ taskId: window.ciData.task.id });
          });
          await page.waitForFunction(() =>
            Boolean(document.querySelector('[data-task-center-section="steps"]')?.disabled)
          );
          assert.equal(await page.$("dialog [data-ci-error]"), null);
          assert.ok((await page.$eval("dialog", item => item.textContent)).includes(t.ci_logs_restricted));
          await page.evaluate(() => {
            window.delayDetail = true;
            window.taskChange({ taskId: window.ciData.task.id });
          });
          await page.waitForFunction(() => typeof window.resolveDetail === "function");
          await page.keyboard.press("Escape");
          await page.evaluate(() => window.resolveDetail());
          await page.waitForSelector("dialog[open]", { hidden: true });
          const reads = await page.evaluate(() => window.detailReads);
          await page.evaluate(() => window.unmountFixture());
          await new Promise(resolve => setTimeout(resolve, 50));
          assert.equal(await page.evaluate(() => window.detailReads), reads);
          assert.equal(await page.evaluate(() => window.releasedWatch), true);
          await page.close();
        }
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);
