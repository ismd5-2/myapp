const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Transaction = require("../../models/WalletTransaction");
const services = require("../../services");
async function clickWalletSubmit(page) {
  // Metronic mobile bottom bar can cover the button at its old scroll offset.
  await page.$eval("[data-wallet-submit]", button => button.scrollIntoView({ block: "center" }));
  await page.waitForFunction(
    () => {
      const button = document.querySelector("[data-wallet-submit]");
      if (!button) return false;
      const rect = button.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return hit === button || button.contains(hit);
    },
    { timeout: 10000 }
  );
  await page.locator("[data-wallet-submit]").click();
}
test(
  "wallet Metronic vi/en mobile/desktop: adjustments, owner realtime, safe text, read-only and unknown retry",
  { timeout: 600000 },
  async () => {
    const uri = process.env.UI3_COMPLETION_MONGO_URI || process.env.WALLET_MONGO_URI || process.env.MONGO_URI || "";
    if (process.env.UI3_COMPLETION_MONGO_URI)
      assert.equal(uri, "mongodb://127.0.0.1:37179/app_ci?directConnection=true");
    else assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci(?:_wallet)?$/);
    await mongoose.connect(uri, { dbName: "app_ci_wallet_browser" });
    assert.ok((await mongoose.connection.db.admin().command({ hello: 1 })).setName);
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser;
    const previousUrl = process.env.APP_URL;
    try {
      require("node:fs").mkdirSync("/tmp/wallet-shots", { recursive: true });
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
      const [admin, owner, reader] = await User.create(
        ["admin", "owner", "reader"].map(name => ({
          name,
          username: "wallet_browser_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "admin" ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["wallets.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      const sessions = [];
      for (const user of [admin, owner, reader])
        sessions.push(await services.auth.createSession(user, { get: () => "Wallet browser", ip: "127.0.0.1" }));
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const ownerContext = await browser.createBrowserContext();
      const ownerPage = await ownerContext.newPage();
      await ownerPage.setCookie({ name: "auth_token", value: sessions[1].token, url: base, httpOnly: true });
      await ownerPage.goto(base + "/wallet", { waitUntil: "domcontentloaded" });
      await ownerPage.waitForSelector("[data-wallet-balance]", { timeout: 60000 });
      const errors = [];
      let expected = 0;
      for (const lang of ["vi", "en"])
        for (const [matrixTheme, width] of process.env.UI3_COMPLETION_MONGO_URI
          ? ["light", "dark"].flatMap(theme => [390, 320, 1280].map(width => [theme, width]))
          : [
              ["light", 390],
              ["light", 1280]
            ]) {
          require("../../middleware/rateLimit").reset();
          const context = await browser.createBrowserContext();
          const page = await context.newPage();
          page.on("pageerror", error => errors.push(error.message));
          await page.setViewport({ width, height: 850 });
          await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), matrixTheme);
          await page.setCookie(
            { name: "auth_token", value: sessions[0].token, url: base, httpOnly: true },
            { name: "lang", value: lang, url: base }
          );
          await page.goto(base + "/admin?tab=wallets", { waitUntil: "domcontentloaded" });
          await page.waitForSelector('[data-wallet-user="' + owner._id + '"]', { timeout: 60000 });
          await page.locator('[data-wallet-user="' + owner._id + '"] button').click();
          await page.waitForSelector("[data-wallet-form]", { timeout: 60000 });
          await page.waitForFunction(() => document.querySelector("[data-wallet-balance]")?.textContent.length > 0, {
            timeout: 60000
          });
          const beforeCount = await Transaction.countDocuments({ user: owner._id });
          const reason = "<img src=x onerror=window.walletXss=true>";
          await page.locator('[name="amount"]').fill("125");
          await page.locator('[name="reason"]').fill(reason);
          await clickWalletSubmit(page);
          await page.waitForSelector(".swal2-confirm", { timeout: 60000 });
          await page.locator(".swal2-confirm").click();
          await page.waitForFunction(
            () =>
              document.querySelector('[name="amount"]')?.value === "" &&
              !document.querySelector("[data-wallet-submit]")?.disabled,
            { timeout: 60000 }
          );
          expected += 125;
          assert.equal(await Transaction.countDocuments({ user: owner._id }), beforeCount + 1);
          await ownerPage.waitForFunction(
            value =>
              Array.from(document.querySelectorAll("[data-wallet-history] tr")).some(
                row => row.children[5]?.textContent.replace(/\D/g, "") === String(value)
              ),
            { timeout: 60000 },
            expected
          );
          assert.equal(await page.evaluate(() => Boolean(window.walletXss)), false);
          assert.equal(await page.$eval("[data-wallet-history]", el => Boolean(el.querySelector("img"))), false);
          await page.select('[name="type"]', "debit");
          await page.locator('[name="amount"]').fill("25");
          await page.locator('[name="reason"]').fill("Browser debit");
          await clickWalletSubmit(page);
          await page.locator(".swal2-confirm").click();
          await page.waitForFunction(
            () =>
              document.querySelector('[name="amount"]')?.value === "" &&
              !document.querySelector("[data-wallet-submit]")?.disabled,
            { timeout: 60000 }
          );
          expected -= 25;
          if (lang === "en" && width === 1280) {
            // Simulate a lost response after the server committed; navigation must preserve the same request key.
            await page.evaluate(() => {
              const original = App.request;
              let once = true;
              App.request = async (url, options) => {
                const result = await original(url, options);
                if (once && url.endsWith("/adjustments")) {
                  once = false;
                  throw new Error("Lost committed response");
                }
                return result;
              };
            });
            await page.select('[name="type"]', "credit");
            await page.locator('[name="amount"]').fill("7");
            await page.locator('[name="reason"]').fill("Unknown response");
            await clickWalletSubmit(page);
            await page.locator(".swal2-confirm").click();
            await page.waitForFunction(
              () =>
                !document.querySelector("[data-wallet-submit]").disabled &&
                document.querySelector('[name="amount"]').readOnly,
              { timeout: 60000 }
            );
            const count = await Transaction.countDocuments({ user: owner._id });
            await page.reload({ waitUntil: "domcontentloaded" });
            await page.locator('[data-wallet-user="' + owner._id + '"] button').click();
            await page.waitForFunction(() => document.querySelector('[name="amount"]')?.readOnly, { timeout: 60000 });
            await page.evaluate(() => {
              const original = App.ensureRecentAuth;
              let once = true;
              App.ensureRecentAuth = async () => {
                if (once) {
                  once = false;
                  const error = new Error("Reauthentication required");
                  error.status = 403;
                  throw error;
                }
                return original();
              };
            });
            await clickWalletSubmit(page);
            await page.waitForFunction(
              () =>
                !document.querySelector("[data-wallet-submit]").disabled &&
                document.querySelector('[name="amount"]').readOnly,
              { timeout: 60000 }
            );
            assert.equal(await Transaction.countDocuments({ user: owner._id }), count);
            assert.ok(
              await page.evaluate(() =>
                Object.keys(sessionStorage).some(key =>
                  key.startsWith(
                    "wallet-adjustment:" + document.querySelector("[data-admin-root]").dataset.adminUserId + ":"
                  )
                )
              )
            );

            await clickWalletSubmit(page);
            await page.waitForFunction(
              () =>
                document.querySelector('[name="amount"]')?.value === "" &&
                !document.querySelector("[data-wallet-submit]")?.disabled,
              { timeout: 60000 }
            );
            assert.equal(await Transaction.countDocuments({ user: owner._id }), count);
            expected += 7;
          }
          await ownerPage.setViewport({ width, height: 850 });
          await ownerPage.setCookie({ name: "lang", value: lang, url: base });
          await ownerPage.goto(base + "/wallet", { waitUntil: "domcontentloaded" });
          await ownerPage.waitForFunction(
            value => document.querySelector("[data-wallet-balance]")?.textContent.replace(/\D/g, "") === String(value),
            { timeout: 60000 },
            expected
          );
          assert.equal(await ownerPage.$("[data-wallet-form]"), null);
          await ownerPage.screenshot({
            path: "/tmp/wallet-shots/user-wallet-" + lang + "-" + matrixTheme + "-" + width + ".png",
            fullPage: true
          });
          await page.screenshot({
            path: "/tmp/wallet-shots/wallet-" + lang + "-" + matrixTheme + "-" + width + ".png",
            fullPage: true
          });
          await page.close();
        }
      const readContext = await browser.createBrowserContext();
      const readPage = await readContext.newPage();
      await readPage.setCookie({ name: "auth_token", value: sessions[2].token, url: base, httpOnly: true });
      await readPage.goto(base + "/admin?tab=wallets", { waitUntil: "domcontentloaded" });
      await readPage.locator('[data-wallet-user="' + owner._id + '"] button').click();
      await readPage.waitForSelector("[data-wallet-balance]", { timeout: 60000 });
      assert.equal(await readPage.$("[data-wallet-form]"), null);
      assert.deepEqual(errors, []);
      assert.equal((await services.wallet.get(owner._id)).balance, expected);
    } finally {
      if (previousUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousUrl;
      await browser?.close();
      services.realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
