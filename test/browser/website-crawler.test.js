const { sessionCookies } = require("../helpers/core-client");
const path = require("node:path");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  puppeteer = require("puppeteer-core");
const { setup } = require("../helpers/crawler-fixture");
test(
  "Website Crawler Metronic vi/en 390/1280: real form, realtime completion, credentials clearing, XSS-safe URL, delete cancellation",
  { timeout: 180000 },
  async () => {
    const h = await setup("app_ci_crawler_browser");
    const socket = process.env.WEBSITE_CRAWLER_CHROMIUM_SOCKET;
    const pilot = process.env.WEBSITE_CRAWLER_CHROMIUM_USERS;
    process.env.WEBSITE_CRAWLER_CHROMIUM_SOCKET = path.join(h.root, "no-worker.sock");
    process.env.WEBSITE_CRAWLER_CHROMIUM_USERS = String(h.users[0]._id);
    let browser;
    const errors = [];
    try {
      await h.queue.init();
      browser = await puppeteer.launch({
        executablePath: process.env.BANKING_CHROMIUM_PATH || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      for (const lang of ["vi", "en"])
        for (const width of [390, 1280]) {
          const context = await browser.createBrowserContext(),
            page = await context.newPage();
          await page.setViewport({ width, height: 1000 });
          await page.setCookie(...(await sessionCookies(h.base, h.sessions[0].token)), {
            name: "lang",
            value: lang,
            url: h.base
          });
          page.on("pageerror", e => errors.push(e.message));
          await page.goto(h.base + "/addons/website-crawler", { waitUntil: "domcontentloaded" });
          await page.waitForSelector("[data-crawler-start]", { timeout: 60000 });
          assert.equal(await page.$("[name=maxAssets]"), null);
          assert.equal(await page.$("[name=externalAssets]"), null);
          assert.ok(!(await page.$eval('[data-addon-page="website-crawler"]', e => e.innerText)).includes("tAddon("));
          await page.waitForSelector("[data-crawler-mode]", { visible: true });
          assert.equal(await page.$eval('[name="engine"][value="http"]', e => e.checked), true);
          // Keep the pointer outside the Metronic rail so its hover menu does not cover the mode switch.
          await page.mouse.move(width - 45, 110);
          await page.evaluate(() => document.fonts.ready);
          await page.waitForFunction(() => {
            const radio = document.querySelector('[name="engine"][value="chromium"]');
            const r = radio.getBoundingClientRect();
            return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === radio;
          });
          await page.locator('[name="engine"][value="chromium"]').click();
          assert.equal(await page.$eval('[name="method"]', e => e.disabled), true);
          assert.equal(await page.$eval('[name="maxPages"]', e => e.max), "10");
          await page.locator('[name="url"]').fill("https://crawler.fixture.invalid/");
          await page.click('[name="scroll"]');
          const chromiumResponse = page.waitForResponse(
            r => r.url() === h.base + "/api/addons/website-crawler/jobs" && r.request().method() === "POST"
          );
          await page.locator("[data-crawler-start]").click();
          const pilotCreated = await chromiumResponse;
          assert.equal(pilotCreated.status(), 202, await pilotCreated.text());
          const sent = pilotCreated.request().postData();
          assert.equal(JSON.parse(sent).scroll, false);
          assert.equal(JSON.parse(sent).auth, undefined);
          const chromiumId = (await pilotCreated.json()).data.id;
          await page.waitForFunction(
            (id, message) => document.querySelector('[data-job="' + id + '"]')?.innerText.includes(message),
            {},
            chromiumId,
            lang === "vi" ? "Chờ lượt Chromium" : "Waiting for Chromium"
          );
          await h.clients[0].request("/api/addons/website-crawler/jobs/" + chromiumId + "/cancel", "POST", {});
          await h.clients[0].request("/api/addons/website-crawler/jobs/" + chromiumId, "DELETE");
          await page.click('[name="engine"][value="http"]');
          assert.equal(await page.$eval('[name="maxPages"]', e => e.value), "25");
          await page.locator('[name="url"]').fill(h.target);
          await page.locator("[data-request-settings] summary").click();
          await page.select('[name="auth"]', "bearer");
          await page.locator('[name="token"]').fill("target-secret");
          await page.locator("[data-login-settings] summary").click();
          await page.locator('[name="loginUrl"]').fill(h.target + "/login");
          await page.locator('[name="loginBody"]').fill("username=test&password=private");
          await page.locator('[name="maxPages"]').fill("2");
          const response = page.waitForResponse(
            r => r.url() === h.base + "/api/addons/website-crawler/jobs" && r.request().method() === "POST"
          );
          await page.locator("[data-crawler-start]").click();
          const created = await response;
          assert.equal(created.status(), 202, await created.text());
          const id = (await created.json()).data.id;
          await page.waitForFunction(
            id => {
              const n = document.querySelector('[data-job="' + id + '"]');
              return n && /Hoàn tất|Completed/.test(n.innerText);
            },
            { timeout: 60000 },
            id
          );
          assert.equal(await page.$eval('[name="token"]', e => e.value), "");
          assert.equal(await page.$eval('[name="loginBody"]', e => e.value), "");
          assert.equal(
            await page.$eval(
              '[data-addon-page="website-crawler"]',
              e => e.scrollWidth <= document.documentElement.clientWidth
            ),
            true
          );
          const [, one] = h.clients;
          assert.equal((await one.request("/api/addons/website-crawler/jobs/" + id)).status, 404);
          // Exercise actual action menu and cancellation: no DELETE request after Escape.
          let deletes = 0;
          page.on("request", r => {
            if (r.method() === "DELETE") deletes++;
          });
          await page.locator('[data-job="' + id + '"] button').click();
          await page.waitForSelector('[data-job="' + id + '"] .dropdown-menu.show', { timeout: 60000 });
          const text = lang === "vi" ? "Xóa tác vụ và file" : "Delete job and files";
          await page.evaluate(text => {
            const buttons = [...document.querySelectorAll(".dropdown-menu.show button,.dropdown-menu.show a")];
            buttons.find(x => x.textContent.trim() === text)?.click();
          }, text);
          await page.waitForSelector(".swal2-popup", { timeout: 60000 });
          await page.keyboard.press("Escape");
          await page.waitForFunction(() => !document.querySelector(".swal2-popup"), { timeout: 60000 });
          assert.equal(deletes, 0);
          await h.Job.updateOne(
            { _id: id },
            { $set: { revision: 999, url: "<img src=x onerror=window.crawlerAttack=1>" } }
          );
          require("../../services/realtime").emitLocalUser(String(h.users[0]._id), "addon:website-crawler:job", {
            ...(await h.clients[0].request("/api/addons/website-crawler/jobs/" + id)).payload.data,
            revision: 999,
            url: "<img src=x onerror=window.crawlerAttack=1>"
          });
          await page.waitForFunction(
            () => document.querySelector("[data-crawler-jobs]").innerText.includes("<img src=x"),
            { timeout: 60000 }
          );
          assert.equal(await page.evaluate(() => window.crawlerAttack), undefined);
          assert.equal(await page.$("[data-crawler-jobs] img"), null);
          await h.clients[0].request("/api/addons/website-crawler/jobs/" + id, "DELETE");
          await page.waitForFunction(id => !document.querySelector('[data-job="' + id + '"]'), { timeout: 60000 }, id);
          if (process.env.CRAWLER_SCREEN_DIR && lang === "vi" && width === 390)
            await page.screenshot({ path: process.env.CRAWLER_SCREEN_DIR + "/crawler-mobile.png", fullPage: true });
          await context.close();
        }
      assert.deepEqual(errors, []);
    } finally {
      if (socket === undefined) delete process.env.WEBSITE_CRAWLER_CHROMIUM_SOCKET;
      else process.env.WEBSITE_CRAWLER_CHROMIUM_SOCKET = socket;
      if (pilot === undefined) delete process.env.WEBSITE_CRAWLER_CHROMIUM_USERS;
      else process.env.WEBSITE_CRAWLER_CHROMIUM_USERS = pilot;
      await browser?.close();
      await h.close();
    }
  }
);
