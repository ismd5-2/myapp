"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const services = require("../../services");
const realtime = require("../../services/realtime");
const limiter = require("../../middleware/rateLimit");
const User = require("../../models/User");
const Config = require("../../models/Config");
const Profile = require("../../models/AdminAssistantProfile");
const Brief = require("../../models/AdminAssistantBrief");
const Snapshot = require("../../models/AdminAssistantSnapshot");
const { httpClient, sessionCookies, until } = require("../helpers/core-client");
const { createProviderFixture } = require("../helpers/admin-assistant-provider-fixture");

test(
  "assistant workspace real Chromium: vi/en, light/dark, 320/390/1280, no-key, custom API, stop and cleanup",
  { timeout: 300000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:(?:37441|27017)\/app_ci(?:_assistant_v2)?$/);
    console.log("assistant browser: Mongo connect");
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_assistant_v2_browser" });
    await mongoose.connection.dropDatabase();
    const previousUrl = process.env.APP_URL,
      previousKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const fixture = await createProviderFixture();
    const server = createApp().listen(0, "127.0.0.1");
    let browser, activePage, caseName;
    const output = path.resolve(".tmp/assistant-v2-browser");
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" }
      ]);
      await services.config.load();
      console.log("assistant browser: config ready");
      await Promise.all([Profile.init(), Brief.init(), Snapshot.init()]);
      console.log("assistant browser: indexes ready");
      const user = await User.create({
        username: "assistant_browser",
        email: "assistant-browser@example.invalid",
        name: "Assistant Browser",
        role: "admin",
        passwordHash: bcrypt.hashSync("isolated-browser-password", 8),
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(user, {
        get: () => "assistant browser fixture",
        ip: "127.0.0.1"
      });
      await httpClient(base, session.token);
      console.log("assistant browser: session ready");
      realtime.init(server);
      await fs.mkdir(output, { recursive: true });
      browser = await puppeteer.launch({
        executablePath:
          process.env.PASSKEY_BROWSER_BIN || process.env.BANKING_CHROMIUM_PATH || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      console.log("assistant browser: Chromium ready");
      let profileId = "";
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [1280, 390, 320]) {
            console.log("assistant browser: case " + lang + " " + theme + " " + width);
            limiter.reset();
            const context = await browser.createBrowserContext();
            const page = await context.newPage();
            activePage = page;
            caseName = lang + "-" + theme + "-" + width;
            const errors = [];
            page.on("pageerror", error => errors.push(error.message));
            await page.setViewport({ width, height: 1000 });
            await page.setCookie(
              ...(await sessionCookies(base, session.token)),
              {
                name: "lang",
                value: lang,
                url: base
              },
              {
                name: "qit_cookie_consent",
                value: "v1_necessary",
                url: base
              }
            );
            const fill = async (selector, value) =>
              page.$eval(
                selector,
                (el, text) => {
                  el.value = text;
                  el.dispatchEvent(new Event("input", { bubbles: true }));
                },
                value
              );
            const clickControl = async selector => {
              await page.$eval(selector, el => el.scrollIntoView({ block: "center", inline: "nearest" }));
              await page.waitForFunction(
                selector => {
                  const el = document.querySelector(selector),
                    r = el.getBoundingClientRect();
                  return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
                },
                { timeout: 5000 },
                selector
              );
              await page.locator(selector).click();
            };
            const tab = async id => {
              await clickControl('[data-assistant-tab="' + id + '"]');
              await page.waitForFunction(
                id =>
                  document.querySelector('[data-assistant-tab="' + id + '"]').getAttribute("aria-selected") === "true",
                {},
                id
              );
            };
            const responseFor = (suffix, method = "POST") =>
              page.waitForResponse(
                response =>
                  response.url().endsWith("/api/admin/core/assistant" + suffix) &&
                  response.request().method() === method,
                { timeout: 20000 }
              );
            await page.goto(base + "/admin?tab=core&coreTab=assistant", { waitUntil: "networkidle2", timeout: 30000 });
            await page.waitForSelector('[data-assistant-workspace="tabs"][data-assistant-ready="true"]', {
              timeout: 20000
            });
            await page.evaluate(theme => document.documentElement.setAttribute("data-bs-theme", theme), theme);
            assert.equal(await page.$$eval("[data-assistant-tab]", items => items.length), 6);
            if (!profileId) {
              await tab("chat");
              assert.equal(await page.$eval('[data-assistant-mode="select"]', el => el.value), "builtin");
              await tab("connections");
              await clickControl('[data-assistant-profile="new"]');
              await fill(
                '[data-assistant-profile="name"]',
                'Local <img src=x onerror="window.assistantInjected=true">'
              );
              await page.select('[data-assistant-profile="protocol"]', "ollama");
              await fill('[data-assistant-profile="baseUrl"]', fixture.url + "/fixture/ollama/v1");
              await fill('[data-assistant-profile="model"]', "vendor/model:fixture");
              assert.equal(
                await page.$eval('[data-assistant-profile="requestUrl"]', el => el.textContent),
                fixture.url + "/fixture/ollama/v1/api/chat"
              );
              const share = '[data-assistant-profile="editorAllowed"]';
              assert.equal(await page.$eval(share, el => el.checked), false);
              await page.$eval(share, el => el.click());
              const saved = responseFor("/profiles");
              await clickControl('[data-assistant-profile="save"]');
              const response = await saved;
              assert.equal(response.status(), 200, await response.text());
              profileId = (await response.json()).data.id;
              await page.waitForFunction(
                id => document.querySelector('[data-assistant-profile="select"]').value === id,
                {},
                profileId
              );
              assert.equal((await Profile.findById(profileId).lean()).editorAllowed, true);
              const probe = responseFor("/profiles/" + profileId + "/probe");
              await clickControl('[data-assistant-profile="probe"]');
              const checked = await probe;
              assert.equal(checked.status(), 200, await checked.text());
              for (const result of Object.values((await checked.json()).data.results)) assert.equal(result.ok, true);
              await page.waitForFunction(
                () => document.querySelector('[data-assistant-profile="probeResults"]').children.length === 4
              );
              const madeDefault = responseFor("/profiles/" + profileId + "/default");
              await clickControl('[data-assistant-profile="default"]');
              assert.equal((await madeDefault).status(), 200);
              await page.waitForFunction(() => document.querySelector('[data-assistant-profile="default"]').disabled);
            }
            await tab("overview");
            const captured = responseFor("/inspections");
            await clickControl('[data-assistant-inspection="capture"]');
            assert.equal((await captured).status(), 200);
            await page.waitForFunction(() => !document.querySelector('[data-assistant-inspection="capture"]').disabled);
            assert(await page.$eval('[data-assistant-inspection="output"]', el => el.textContent.length > 40));
            if ((await Snapshot.countDocuments()) < 2) {
              const again = responseFor("/inspections");
              await clickControl('[data-assistant-inspection="capture"]');
              assert.equal((await again).status(), 200);
              await page.waitForFunction(
                () => !document.querySelector('[data-assistant-inspection="capture"]').disabled
              );
            }
            if (lang === "vi" && theme === "light" && width === 1280) {
              const downloadDir = await fs.mkdtemp(path.join(output, "downloads-"));
              const cdp = await page.target().createCDPSession();
              await cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
              await clickControl('[data-assistant-inspection="export"]');
              await until(async () => (await fs.readdir(downloadDir)).some(name => name.endsWith(".json")), 10000);
              const filename = (await fs.readdir(downloadDir)).find(name => name.endsWith(".json"));
              const report = JSON.parse(await fs.readFile(path.join(downloadDir, filename), "utf8"));
              assert.equal(report.owner, undefined);
              assert(Array.isArray(report.findings));
              const count = await Brief.countDocuments();
              await clickControl('[data-assistant-inspection="brief"]');
              await page.waitForSelector(".swal2-popup", { visible: true });
              await clickControl(".swal2-cancel");
              await page.waitForFunction(() => !document.querySelector(".swal2-popup"));
              assert.equal(await Brief.countDocuments(), count);
              await clickControl('[data-assistant-inspection="brief"]');
              await page.waitForSelector(".swal2-input", { visible: true });
              await fill(".swal2-input", "Browser observed incident");
              const created = page.waitForResponse(
                response =>
                  /\/assistant\/inspections\/[a-f0-9]+\/brief$/.test(response.url()) &&
                  response.request().method() === "POST"
              );
              await clickControl(".swal2-confirm");
              assert.equal((await created).status(), 200);
              await page.waitForFunction(() =>
                document
                  .querySelector('[data-assistant-brief="output"]')
                  .textContent.includes("Browser observed incident")
              );
              assert.equal(await Brief.countDocuments(), count + 1);
            }
            await tab("history");
            await page.waitForFunction(() => !document.querySelector('[data-assistant-inspection="compare"]').disabled);
            const compared = responseFor("/inspections/compare");
            await clickControl('[data-assistant-inspection="compare"]');
            assert.equal((await compared).status(), 200);
            await page.waitForFunction(
              () => document.querySelector('[data-assistant-inspection="comparison"]').textContent.length > 5
            );
            await tab("tools");
            await fill('[data-assistant-knowledge="query"]', "Redis cache");
            const searched = responseFor("/builtin/query");
            await page.$eval('[data-assistant-knowledge="query"]', el => el.form.requestSubmit());
            const searchResult = await searched;
            assert.equal(searchResult.status(), 200);
            assert((await searchResult.json()).data.documents.length > 0);
            await page.waitForFunction(() =>
              document.querySelector('[data-assistant-knowledge="results"]').querySelector("details")
            );
            await tab("chat");
            await page.select('[data-assistant-mode="select"]', "builtin");
            const calls = fixture.state.calls;
            await fill('[data-assistant-chat="message"]', "Redis cache lỗi");
            const builtin = responseFor("/chat");
            await clickControl('[data-assistant-chat="send"]');
            const builtinResponse = await builtin;
            assert.equal(builtinResponse.status(), 200);
            assert.equal((await builtinResponse.json()).data.mode, "builtin");
            await page.waitForFunction(() => !document.querySelector('[data-assistant-chat="send"]').disabled);
            assert.equal(fixture.state.calls, calls);
            await page.select('[data-assistant-mode="select"]', "api");
            await page.select('[data-assistant-profile="chat"]', profileId);
            await fill('[data-assistant-chat="message"]', "normal message");
            const answered = responseFor("/chat");
            await clickControl('[data-assistant-chat="send"]');
            const answer = await answered;
            assert.equal(answer.status(), 200);
            assert.equal((await answer.json()).data.provider.id, profileId);
            await page.waitForFunction(() => !document.querySelector('[data-assistant-chat="send"]').disabled);
            assert(
              await page.$eval('[data-assistant-chat="transcript"]', el => el.textContent.includes("Fixture response"))
            );
            await fill('[data-assistant-chat="message"]', "stream sample");
            const closed = fixture.state.closedStreams;
            await clickControl('[data-assistant-chat="send"]');
            await page
              .waitForSelector('[data-assistant-stream="output"]', { visible: true, timeout: 15000 })
              .catch(async error => {
                await page.screenshot({
                  path: path.join(output, "failure-stream-" + lang + "-" + theme + "-" + width + ".png"),
                  fullPage: true
                });
                throw error;
              });
            await clickControl('[data-assistant-stream="stop"]');
            await page.waitForFunction(() => !document.querySelector('[data-assistant-chat="send"]').disabled);
            assert.equal(await page.$eval('[data-assistant-chat="message"]', el => el.value), "stream sample");
            await until(() => fixture.state.closedStreams > closed, 10000);
            await tab("history");
            const stats = responseFor("/usage", "GET");
            await clickControl('[data-assistant-usage="reload"]');
            assert.equal((await stats).status(), 200);
            await page.waitForFunction(() =>
              document.querySelector('[data-assistant-usage="output"]').textContent.includes("Local <img")
            );
            assert.equal(await page.evaluate(() => window.assistantInjected), undefined);
            assert.equal(
              await page.$eval("html", el => el.scrollWidth <= window.innerWidth + 1),
              true,
              lang + " " + theme + " " + width + " horizontal overflow"
            );
            if (width === 390) {
              await tab("overview");
              await page.screenshot({
                path: path.join(output, "assistant-" + lang + "-" + theme + "-390.png"),
                fullPage: true
              });
            }
            assert.deepEqual(errors, []);
            await page.evaluate(() => App.navigate("/admin?tab=core&coreTab=cache"));
            await page.waitForFunction(() => !document.querySelector('[data-assistant-workspace="tabs"]'), {
              timeout: 15000
            });
            assert.equal(await page.evaluate(() => App.socket?.listeners("admin:assistant:stream").length || 0), 0);
            await context.close();
            console.log("PASS assistant matrix " + lang + " " + theme + " " + width);
          }
    } finally {
      if (activePage && !activePage.isClosed())
        await activePage
          .screenshot({ path: path.join(output, "last-case-" + caseName + ".png"), fullPage: true })
          .catch(() => {});
      if (browser) await browser.close();
      realtime.close();
      server.closeAllConnections();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      await fixture.close();
      await services.cache?.close?.();
      await require("../../services/realtimeCluster").stop();
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
      if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = previousKey;
    }
  }
);
