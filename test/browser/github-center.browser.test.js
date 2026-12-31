"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const { httpClient, sessionCookies } = require("../helpers/core-client");

const repo = { repository: "sample-team/widget", repositoryId: 78102345, branch: "main", visibility: "private" };
const github = "https://github.com/" + repo.repository;
const sha = "7842af59" + "b".repeat(32);
const otherSha = "de8bc129" + "a".repeat(32);
const run = {
  title: "Fast checks",
  status: "failure",
  runId: 9142,
  attempt: 2,
  sha,
  ref: "feature/alerts",
  controllable: true,
  url: github + "/actions/runs/9142",
  updatedAt: "2026-12-23T10:00:00Z"
};
const branch = (title, sha) => ({ title, sha, status: sha.slice(0, 12), url: github + "/tree/" + title });
const actions = "/api/admin/system/updates/github/actions";
const retry = { action: "run_rerun_failed", runId: 9142, runAttempt: 2, runSha: sha };

test(
  "GitHub Center keeps scoped filters, handles partial pages and binds run controls to the displayed attempt",
  { timeout: 90000 },
  async t => {
    assert.equal(process.env.MONGO_URI, "mongodb://127.0.0.1:27017/app_ci");
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_github_center_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const oldUrl = process.env.APP_URL;
    let browser;
    t.after(async () => {
      await browser?.close();
      services.systemUpdates.close();
      services.realtime.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    });
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://localhost:" + server.address().port;
    process.env.APP_URL = base;
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false,
      site_url: base,
      site_language: "vi"
    });
    const fullCi = { available: true, sha, repository: repo.repository, status: "completed", conclusion: "success" };
    const updater = services.systemUpdates;
    t.mock.method(updater, "ciStatus", async () => ({ fullCi }));
    t.mock.method(updater, "subscribe", async () => ({ fullCi }));
    const calls = [];
    const requestStarted = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    let failed = false;
    let switched = false;
    t.mock.method(updater, "run", async (command, payload) => {
      calls.push({ command, payload });
      const result = (rows, next = false) => ({ ...repo, rows, next });
      switch (command) {
        case "github-center branches 1":
          return result([
            branch("main", sha),
            branch("feature/alerts", otherSha),
            branch("fix/mobile-dashboard", sha),
            branch("feature/" + "a".repeat(130), otherSha)
          ]);
        case "github-center releases 1":
          requestStarted.resolve();
          return delayed.promise;
        case "github-center tags 1":
          return switched
            ? { ...result([branch("v2", sha)]), repositoryId: 4, repository: "other/widget" }
            : result([branch("v1", otherSha)], true);
        case "github-center tags 2":
          switched = true;
          return { ...result([branch("v3", sha)]), repositoryId: 4, repository: "other/widget" };
        case "github-center issues 1":
          return result([], true);
        case "github-center issues 2":
          if (!failed) {
            failed = true;
            throw Error("fixture");
          }
          return result([{ title: "Refresh browser", status: "open", number: 54, url: github + "/issues/54" }]);
        case "github-center pulls 1":
          return result([
            {
              title: "<img src=x> Một thay đổi",
              status: "merged",
              ref: "feature/alerts",
              sha,
              number: 55,
              url: github + "/pull/55"
            }
          ]);
        case "github-center-detail": {
          const input = JSON.parse(payload);
          const files = [
            {
              name: "lib/alerts.js",
              status: "modified",
              additions: 1,
              deletions: 1,
              patch: "@@ -1 +1 @@\n-old\n+<img src=x>"
            }
          ];
          if (input.kind === "compare")
            return {
              repositoryId: repo.repositoryId,
              files,
              url: github + "/compare/main...feature/alerts",
              ahead: 2,
              behind: 1,
              commits: []
            };
          return {
            repositoryId: repo.repositoryId,
            files,
            total: 1,
            head: sha,
            base: otherSha,
            url: github + "/pull/55/files",
            revision: sha,
            next: false
          };
        }
        case "github-center runs 1":
          return result(
            [
              run,
              {
                ...run,
                runId: 9143,
                ref: "main",
                sha: otherSha,
                status: "success",
                url: github + "/actions/runs/9143"
              },
              {
                ...run,
                runId: 9144,
                ref: "fix/mobile-dashboard",
                status: "in_progress",
                url: github + "/actions/runs/9144"
              }
            ],
            true
          );
        case "github-center runs 2":
          return result([run, { ...run, runId: 9145, ref: "main", url: github + "/actions/runs/9145" }]);
        case "github-center-run 9142":
          return {
            ...repo,
            runId: 9142,
            attempt: 2,
            sha,
            jobs: [
              {
                name: "Checks",
                url: run.url + "/job/12",
                status: "failure",
                steps: [{ name: "Lint", status: "failure" }]
              }
            ]
          };
        case "github-center-action":
          if (JSON.parse(payload).runAttempt === 1) throw Error("github_workflow_state_changed");
          return { accepted: true, runId: 9142 };
        case "github-center commits 1":
          return result([{ title: "Fix mobile layout", sha: otherSha, url: github + "/commit/" + otherSha }]);
        default:
          throw Error("Unexpected GitHub command " + command);
      }
    });
    services.realtime.init(server);
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const makeSession = async admin => {
      const username = admin ? "github_admin" : "github_reader";
      const user = await User.create({
        name: username,
        username,
        email: username + "@example.invalid",
        passwordHash: "unused",
        role: admin ? "admin" : "user",
        permissions: { admin: admin ? [] : ["updates.read"] },
        settings: { loginAlerts: false }
      });
      return (await services.auth.createSession(user, { get: () => "GitHub browser fixture", ip: "127.0.0.1" })).token;
    };
    const owner = await makeSession(true),
      reader = await makeSession(false);
    const limited = await httpClient(base, reader);
    const admin = await httpClient(base, owner);
    assert.equal((await limited.request(actions, "POST", retry)).status, 403);
    assert.equal((await admin.request(actions, "POST", { action: retry.action, runId: retry.runId })).status, 400);
    assert.equal(calls.length, 0);
    assert.equal((await admin.request(actions, "POST", { ...retry, runAttempt: 1 })).status, 409);
    for (const [lang, theme, width, writable] of [
      ["vi", "light", 1280, true],
      ["en", "dark", 390, false],
      ["vi", "dark", 320, false],
      ["en", "light", 390, true]
    ]) {
      require("../../middleware/rateLimit").reset();
      calls.length = 0;
      failed = false;
      switched = false;
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", err => errors.push(err.message));
      page.setDefaultTimeout(9000);
      await page.setViewport({ width, height: 940 });
      await page.setCookie(...(await sessionCookies(base, writable ? owner : reader)), {
        name: "lang",
        value: lang,
        url: base
      });
      await page.goto(base + "/admin?tab=core&coreTab=githubCenter", { waitUntil: "domcontentloaded" });
      const waitForRows = n =>
        page.waitForFunction(
          n =>
            document.querySelectorAll(".gh-item:not([hidden])").length === n &&
            document.querySelector("#github-results")?.getAttribute("aria-busy") === "false",
          {},
          n
        );
      const select = kind => page.click('[data-github-section="' + kind + '"]');
      await waitForRows(4);
      await page.evaluate(async theme => {
        document.documentElement.dataset.bsTheme = theme;
        await document.fonts.ready;
      }, theme);
      const noOverflow = async () =>
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          lang + " " + width
        );
      await noOverflow();
      assert.equal(await page.$eval(".gh-identity h3", el => el.textContent), repo.repository);
      assert.equal(
        await page.$eval(".gh-search input", el => el.placeholder),
        require("../../locales/" + lang + ".json").github_center.filter_loaded
      );
      assert.equal(await page.evaluate(() => typeof window.renderGithubConfiguration), "undefined");
      await select("runs");
      await waitForRows(3);
      await noOverflow();
      assert.equal(!!(await page.$(".gh-row .gh-actions")), writable);
      await page.click('[data-github-state="failure"]');
      await waitForRows(1);
      await page.type(".gh-search input", "9142");
      await select("commits");
      await waitForRows(1);
      await select("runs");
      await waitForRows(1);
      assert.equal(await page.$eval(".gh-search input", el => el.value), "9142");
      assert.equal(calls.filter(call => call.command === "github-center runs 1").length, 1);
      await page.click(".gh-controls .btn-light");
      await page.waitForFunction(
        () => document.querySelector('[data-github-state="failure"]')?.getAttribute("aria-pressed") === "true"
      );
      await waitForRows(1);
      assert.equal(calls.filter(call => call.command === "github-center runs 1").length, 2);
      await page.click(".gh-controls .btn-link");
      await page.click("#github-results .text-center > button");
      await waitForRows(4);
      await page.click(".gh-detail summary");
      await page.waitForFunction(() => document.querySelector(".gh-detail")?.textContent.includes("Lint"));
      await noOverflow();
      if (writable) {
        await page.click(".gh-row .gh-actions button");
        await page.waitForSelector(".swal2-confirm", { visible: true });
        assert.match(await page.$eval(".swal2-container", el => el.textContent), /9142/);
        await page.click(".swal2-confirm");
        await page.waitForSelector(".swal2-container", { hidden: true });
        await waitForRows(3);
        assert.deepEqual(
          calls.filter(x => x.command === "github-center-action").map(x => JSON.parse(x.payload)),
          [retry]
        );
        await select("issues");
        await waitForRows(0);
        await page.waitForSelector("#github-results .text-center > button", { visible: true });
        await page.click("#github-results .text-center > button");
        await page.waitForSelector(".gh-message.text-danger");
        await page.click("#github-results .text-center > button");
        await waitForRows(1);
        assert.equal(calls.filter(x => x.command === "github-center issues 2").length, 2);
      }
      await select("pulls");
      await page.waitForSelector('[data-github-state="merged"]');
      await page.click(".gh-detail summary");
      await page.waitForSelector(".gh-detail details summary");
      await page.click(".gh-detail details summary");
      await page.waitForSelector(".gh-add");
      assert.equal(await page.$(".gh-browser img"), null);
      assert.match(await page.$eval(".gh-add", el => el.textContent), /<img src=x>/);
      await noOverflow();
      await select("branches");
      await waitForRows(4);
      if (writable) {
        await page.click(".gh-item:nth-child(2) .dropdown-toggle");
        await page.waitForSelector(".gh-item .dropdown-menu.show");
        await page.click(".gh-item .dropdown-menu.show .dropdown-item");
      } else {
        await page.click(".gh-item:nth-child(2) .gh-actions button");
      }
      await page.waitForSelector(".gh-compare", { visible: true });
      await page.click(".gh-compare .btn-icon");
      await page.click(".gh-compare [type=submit]");
      await page.waitForSelector(".gh-tool pre");
      assert.deepEqual(JSON.parse(calls.filter(x => x.command === "github-center-detail").at(-1).payload), {
        kind: "compare",
        base: "feature/alerts",
        head: "main"
      });
      await page.click(".gh-compare .btn-icon");
      assert.equal(await page.$(".gh-tool pre"), null);
      await noOverflow();
      await page.click(".gh-tool[open] > summary");
      if (width === 1280) {
        await select("releases");
        await requestStarted.promise;
        await select("tags");
        await waitForRows(1);
        delayed.resolve({ ...repo, rows: [branch("late", sha)] });
        await page.click("#github-results .text-center > button");
        await page.waitForFunction(() => document.querySelector(".gh-identity h3")?.textContent === "other/widget");
        assert.deepEqual(await page.$$eval(".gh-title", items => items.map(item => item.textContent)), ["v2"]);
        assert.equal(await page.$(".gh-title a"), null, "a URL pointing to the previous repository cannot be opened");
      }
      await page.$eval(".gh-tools", el => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await page.click(".gh-tools .dropdown-toggle");
      await page.waitForSelector(".gh-tools .dropdown-menu.show");
      await noOverflow();
      await page.click(".gh-tools .dropdown-menu.show .dropdown-item");
      await page.waitForSelector("#github-center-repository");
      assert.deepEqual(errors, []);
      await context.close();
    }
  }
);
