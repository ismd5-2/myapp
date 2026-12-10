const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core");
const createApp = require("../../app"),
  User = require("../../models/User"),
  Config = require("../../models/Config"),
  Deposit = require("../../models/WalletDeposit"),
  Transaction = require("../../models/WalletTransaction"),
  services = require("../../services");
async function approveButton(page, selector) {
  await page.$eval(selector, button => button.scrollIntoView({ block: "center" }));
  await page.waitForFunction(
    sel => {
      const button = document.querySelector(sel);
      if (!button) return false;
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return hit === button || button.contains(hit);
    },
    { timeout: 10000 },
    selector
  );
  await page.locator(selector).click();
}
test(
  "deposit Metronic vi/en 390/1280: create, safe instructions, cancel/approve, realtime, lost response retry, read-only",
  { timeout: 600000 },
  async () => {
    const uri = process.env.UI3_COMPLETION_MONGO_URI || process.env.WALLET_MONGO_URI || "";
    if (process.env.UI3_COMPLETION_MONGO_URI)
      assert.equal(uri, "mongodb://127.0.0.1:37179/app_ci?directConnection=true");
    else assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci(?:_wallet)?$/);
    await mongoose.connect(uri, { dbName: "app_ci_deposits_browser" });
    assert.ok((await mongoose.connection.db.admin().command({ hello: 1 })).setName);
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const oldUrl = process.env.APP_URL;
    try {
      require("node:fs").mkdirSync("/tmp/m2-shots", { recursive: true });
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
      services.realtime.init(server);
      await Config.create({
        key: "wallet_deposit_settings",
        type: "object",
        value: {
          enabled: true,
          minimum: 100,
          maximum: 10000,
          hours: 24,
          instructions: "<img src=x onerror=window.depositXss=true> Payment instructions"
        }
      });
      const users = await User.create(
        ["admin", "owner", "reader"].map(name => ({
          name,
          username: "deposit_browser_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "admin" ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["deposits.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      const sessions = [];
      for (const u of users)
        sessions.push(await services.auth.createSession(u, { get: () => "Deposit browser", ip: "127.0.0.1" }));
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      for (const lang of ["vi", "en"])
        for (const [matrixTheme, width] of process.env.UI3_COMPLETION_MONGO_URI
          ? ["light", "dark"].flatMap(theme => [390, 320, 1280].map(width => [theme, width]))
          : [
              ["light", 390],
              ["light", 1280]
            ]) {
          require("../../middleware/rateLimit").reset();
          const context = await browser.createBrowserContext(),
            page = await context.newPage();
          page.on("pageerror", e => errors.push(e.message));
          await page.setViewport({ width, height: 850 });
          await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), matrixTheme);
          await page.setCookie(...(await sessionCookies(base, sessions[1].token)), {
            name: "lang",
            value: lang,
            url: base
          });
          await page.goto(base + "/wallet/deposits", { waitUntil: "domcontentloaded" });
          await page.waitForSelector('[data-deposit-form="create"]');
          await page.locator('[name="amount"]').fill("100");
          await page.locator('[name="note"]').fill("<img src=x onerror=window.depositXss=true>");
          if (lang === "en" && width === 1280)
            await page.evaluate(() => {
              const original = App.request;
              let once = true;
              App.request = async (url, options) => {
                const d = await original(url, options);
                if (once && options?.method === "POST" && url === "/api/wallet/deposits") {
                  once = false;
                  throw new Error("Lost committed response");
                }
                return d;
              };
            });
          await page.locator("[data-deposit-submit]").click();
          if (lang === "en" && width === 1280) {
            await page.waitForFunction(
              () =>
                !document.querySelector("[data-deposit-submit]").disabled &&
                document.querySelector('[name="amount"]').readOnly
            );
            const count = await Deposit.countDocuments();
            await page.reload({ waitUntil: "domcontentloaded" });
            await page.waitForFunction(() => document.querySelector('[name="amount"]')?.readOnly);
            await page.locator("[data-deposit-submit]").click();
            await page.waitForFunction(
              () =>
                document.querySelector('[name="amount"]')?.value === "" &&
                !document.querySelector("[data-deposit-submit]").disabled
            );
            assert.equal(await Deposit.countDocuments(), count);
          } else
            await page.waitForFunction(
              () =>
                document.querySelector('[name="amount"]')?.value === "" &&
                !document.querySelector("[data-deposit-submit]").disabled
            );
          const d = await Deposit.findOne({ user: users[1]._id, status: "pending" }).sort({ _id: -1 }).lean();
          await page.waitForSelector('[data-deposit-id="' + d._id + '"]');
          assert.equal(await page.evaluate(() => Boolean(window.depositXss)), false);
          assert.equal(
            await page.$eval('[data-deposit-id="' + d._id + '"]', e => Boolean(e.querySelector("img"))),
            false
          );
          const adminContext = await browser.createBrowserContext(),
            admin = await adminContext.newPage();
          admin.on("pageerror", e => errors.push(e.message));
          await admin.setViewport({ width, height: 850 });
          await admin.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), matrixTheme);
          await admin.setCookie(...(await sessionCookies(base, sessions[0].token)), {
            name: "lang",
            value: lang,
            url: base
          });
          await admin.goto(base + "/admin?tab=deposits", { waitUntil: "domcontentloaded" });
          const selector = '[data-deposit-id="' + d._id + '"] [data-deposit-approve]';
          await admin.waitForSelector(selector);
          if (lang === "vi" && width === 390 && matrixTheme === "light") {
            await admin
              .locator('[data-deposit-form="settings"] [name="instructions"]')
              .fill("Verified bank payment instructions");
            const saveSettings = admin.waitForResponse(
              response =>
                response.request().method() === "PUT" && response.url().endsWith("/api/admin/deposits/settings")
            );
            await approveButton(admin, '[data-deposit-form="settings"] [data-deposit-submit]');
            assert.equal((await saveSettings).status(), 200);
            await admin.waitForFunction(
              () => !document.querySelector('[data-deposit-form="settings"] [data-deposit-submit]').disabled
            );
            // The settings submit re-enables its button before the save is
            // visible to a server-side read under CI load, so wait for the real
            // postcondition instead of asserting on the first read.
            const settingsDeadline = Date.now() + 15000;
            while ((await services.walletDeposits.settings()).instructions !== "Verified bank payment instructions") {
              if (Date.now() >= settingsDeadline) break;
              await new Promise(resolve => setTimeout(resolve, 100));
            }
            assert.equal((await services.walletDeposits.settings()).instructions, "Verified bank payment instructions");
          }

          await approveButton(admin, selector);
          await admin.waitForSelector(".swal2-cancel", { timeout: 8000 });
          await admin.locator(".swal2-cancel").click();
          await admin.waitForFunction(() => !Swal.isVisible());
          assert.equal(await Transaction.countDocuments({ sourceId: d._id }), 0);
          await approveButton(admin, selector);
          await admin.waitForSelector(".swal2-input", { visible: true });
          await admin.locator(".swal2-input").fill("Verified actual payment");
          await admin.locator(".swal2-confirm").click();
          await admin.waitForFunction(() => Swal.isVisible() && !Swal.getInput()?.offsetParent);
          await admin.locator(".swal2-confirm").click();
          await page.waitForFunction(
            id =>
              document.querySelector('[data-deposit-id="' + id + '"]')?.textContent.includes("Verified actual payment"),
            {},
            String(d._id)
          );
          assert.equal(await Transaction.countDocuments({ sourceId: d._id }), 1);
          await page.screenshot({
            path: "/tmp/m2-shots/user-" + lang + "-" + matrixTheme + "-" + width + ".png",
            fullPage: true
          });
          await admin.screenshot({
            path: "/tmp/m2-shots/admin-" + lang + "-" + matrixTheme + "-" + width + ".png",
            fullPage: true
          });
          await adminContext.close();
          await context.close();
        }
      const reader = await browser.newPage();
      await reader.setCookie(...(await sessionCookies(base, sessions[2].token)));
      await reader.goto(base + "/admin?tab=deposits", { waitUntil: "domcontentloaded" });
      await reader.waitForSelector("[data-admin-panel] select");
      assert.equal(await reader.$('[data-deposit-form="settings"]'), null);
      assert.equal(await reader.$("[data-deposit-approve]"), null);
      assert.deepEqual(errors, []);
      assert.equal(
        (await services.wallet.get(users[1]._id)).balance,
        process.env.UI3_COMPLETION_MONGO_URI ? 1200 : 400
      );
    } finally {
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
      await browser?.close();
      services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
