const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core"),
  crypto = require("crypto"),
  fs = require("fs");
const createApp = require("../../app"),
  User = require("../../models/User"),
  Referral = require("../../models/AffiliateReferral"),
  Commission = require("../../models/AffiliateCommission"),
  Session = require("../../models/AuthSession"),
  Transaction = require("../../models/WalletTransaction"),
  services = require("../../services"),
  affiliate = require("../../services/affiliate"),
  commerce = require("../../services/commerce");
test(
  "affiliate Metronic vi/en mobile/desktop: policy forms, approval, live settlement, cancellations, reauth and lost committed response",
  { timeout: 600000 },
  async () => {
    const uri = process.env.UI3_COMPLETION_MONGO_URI || process.env.WALLET_MONGO_URI || "";
    if (process.env.UI3_COMPLETION_MONGO_URI)
      assert.equal(uri, "mongodb://127.0.0.1:37179/app_ci?directConnection=true");
    else assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci(?:_wallet)?$/);
    await mongoose.connect(uri, { dbName: "app_ci_affiliate_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    let browser, testError;
    const oldUrl = process.env.APP_URL;
    try {
      await new Promise(r => server.once("listening", r));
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
      const users = await User.create(
        ["admin", "referrer", "buyer", "reader"].map(name => ({
          name,
          username: "affiliate_browser_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "admin" ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["affiliate.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      await User.updateOne(
        { _id: users[1]._id },
        { $set: { passwordHash: await require("bcrypt").hash("Test-only12345", 10) } }
      );
      const sessions = [];
      for (const u of users)
        sessions.push(await services.auth.createSession(u, { get: () => "Affiliate browser", ip: "127.0.0.1" }));
      const req = { user: users[0], lang: "vi" },
        buyer = { user: users[2], lang: "vi" };
      await Referral.create({
        buyer: users[2]._id,
        referrer: users[1]._id,
        expiresAt: new Date(Date.now() + 30 * 86400000)
      });
      const product = await commerce.saveProduct(req, null, {
        sku: "affiliate_browser",
        name: "Product <img onerror=attack()>",
        description: "Public",
        kind: "digital",
        price: 100,
        active: true,
        delivery: "private",
        addon: "",
        days: 0,
        requirePurchase: false
      });
      await services.wallet.adjust(req, String(users[2]._id), {
        type: "credit",
        amount: 10000,
        reason: "Isolated",
        idempotencyKey: crypto.randomUUID()
      });
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || process.env.BANKING_CHROMIUM_PATH || "/usr/bin/chromium",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      fs.mkdirSync("/tmp/m4-shots", { recursive: true });
      const pageFor = async (context, index, lang, width, matrixTheme = "light") => {
        const isolated = await browser.createBrowserContext();
        const p = await isolated.newPage();
        await p.setViewport({ width, height: 850 });
        await p.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), matrixTheme);
        await p.setCookie(...(await sessionCookies(base, sessions[index].token)), {
          name: "lang",
          value: lang,
          url: base
        });
        return p;
      };
      // Fixed mobile navigation is inside the viewport: verify the actual click target.
      const clickAction = async (page, selector) => {
        await page.$eval(selector, el => el.scrollIntoView({ block: "center" }));
        await page.waitForFunction(
          selector => {
            const el = document.querySelector(selector),
              rect = el?.getBoundingClientRect();
            return rect && el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
          },
          {},
          selector
        );
        await page.locator(selector).click();
      };
      for (const lang of ["vi", "en"])
        for (const [matrixTheme, width] of process.env.UI3_COMPLETION_MONGO_URI
          ? ["light", "dark"].flatMap(theme => [390, 320, 1280].map(width => [theme, width]))
          : [
              ["light", 390],
              ["light", 1280]
            ]) {
          require("../../middleware/rateLimit").reset();
          const context = await browser.createBrowserContext(),
            admin = await pageFor(context, 0, lang, width, matrixTheme),
            owner = await pageFor(context, 1, lang, width, matrixTheme),
            errors = [];
          admin.on("pageerror", e => errors.push(e.message));
          owner.on("pageerror", e => errors.push(e.message));
          await admin.goto(base + "/admin?tab=affiliate", { waitUntil: "domcontentloaded" });
          await admin.waitForSelector("[data-affiliate-settings]");
          await admin.waitForNetworkIdle({ idleTime: 300 });
          if (lang === "vi" && width === 390 && matrixTheme === "light") {
            await admin.locator('[data-affiliate-settings] input[name="enabled"]').click();
            await admin.locator('[data-affiliate-settings] input[name="windowDays"]').fill("30");
            const globalSaved = admin.waitForResponse(
              r => r.url().endsWith("/api/admin/affiliate/policies/global") && r.request().method() === "PUT"
            );
            await admin.locator("[data-affiliate-settings] button[type=submit]").click();
            await admin.locator(".swal2-confirm").click();
            await admin.waitForFunction(
              () =>
                document.querySelector("[data-affiliate-settings]")?.dataset.affiliateRevision === "1" &&
                !Swal.isVisible()
            );
            const globalResponse = await globalSaved;
            assert.equal(globalResponse.status(), 200);
            assert.equal(JSON.parse(globalResponse.request().postData()).enabled, true);
            await admin.waitForNetworkIdle({ idleTime: 300 });
            await admin.select('[data-affiliate-product] select[name="mode"]', "fixed");
            await admin.locator('[data-affiliate-product] input[name="value"]').fill("10");
            const productSaved = admin.waitForResponse(
              r => r.url().endsWith("/api/admin/affiliate/policies/" + product.id) && r.request().method() === "PUT"
            );
            await admin.locator("[data-affiliate-product] button[type=submit]").click();
            await admin.locator(".swal2-confirm").click();
            await admin.waitForFunction(
              () =>
                !Swal.isVisible() &&
                document.querySelector("[data-affiliate-product]")?.dataset.affiliateRevision === "1"
            );
            const productResponse = await productSaved;
            assert.equal(productResponse.status(), 200);
            assert.deepEqual(JSON.parse(productResponse.request().postData()), {
              revision: 0,
              mode: "fixed",
              value: 10
            });
            await admin.waitForNetworkIdle({ idleTime: 300 });
            assert.equal((await affiliate.settings()).enabled, true);
          }
          const cart = await commerce.getCart(buyer);
          await commerce.setCart(buyer, { revision: cart.revision, items: [{ productId: product.id, quantity: 1 }] });
          const q = await commerce.getCart(buyer);
          const order = (
            await commerce.checkout(buyer, {
              revision: q.revision,
              quoteHash: q.quoteHash,
              idempotencyKey: crypto.randomUUID()
            })
          ).order;
          const c = await Commission.findOne({ order: order.id }).lean();
          assert.ok(c, "Checkout must create a commission after the confirmed policy saves");
          assert.equal(c.amount, 10);
          await owner.goto(base + "/affiliate", { waitUntil: "domcontentloaded" });
          await owner.waitForSelector("[data-affiliate-link]");
          await owner.waitForSelector('[data-affiliate-commission="' + c._id + '"]');
          assert.ok(await owner.$('[data-affiliate-commission="' + c._id + '"]'));
          assert.equal(await owner.$("[data-affiliate-transfer]"), null);
          if (lang === "vi" && width === 390 && matrixTheme === "light") {
            const client = await require("../helpers/core-client").httpClient(
              base.replace("://localhost:", "://127.0.0.1:")
            );
            const ownSummary = await affiliate.summary({ user: users[1] });
            await client.request(ownSummary.path);
            const signup = await client.request("/api/auth/register", "POST", {
              name: "Realtime signup",
              username: "affiliate_realtime_signup",
              email: "realtime_signup@example.invalid",
              password: "Test-only12345",
              privacyConsent: true
            });
            assert.equal(signup.status, 201);
            await owner.waitForFunction(
              () =>
                document
                  .querySelector("[data-affiliate-host]")
                  ?.textContent.includes(App.t("affiliate.stats", { clicks: 1, users: 2 })),
              { timeout: 60000 }
            );
            await affiliate.savePolicy(req, "global", { enabled: false, windowDays: 30, revision: 1 });
            await owner.waitForFunction(
              () =>
                document.querySelector("[data-affiliate-host]")?.textContent.includes(App.t("affiliate.disabled_hint")),
              { timeout: 60000 }
            );
            await affiliate.savePolicy(req, "global", { enabled: true, windowDays: 30, revision: 2 });
            await owner.waitForFunction(
              () =>
                document.querySelector("[data-affiliate-host]")?.textContent.includes(App.t("affiliate.enabled_hint")),
              { timeout: 60000 }
            );
          }

          await admin.waitForNetworkIdle({ idleTime: 500 });
          await admin.waitForSelector(
            '[data-affiliate-commission="' + c._id + '"] [data-affiliate-decision="approve"]'
          );
          await clickAction(admin, '[data-affiliate-commission="' + c._id + '"] [data-affiliate-decision="approve"]');
          await admin.waitForFunction(() => Swal.isVisible() && !!Swal.getInput());
          const reasonInput = await admin.evaluateHandle(() => Swal.getInput());
          await reasonInput.type("Review <img onerror=attack()>");
          await reasonInput.dispose();
          await admin.locator(".swal2-confirm").click();
          await admin.waitForFunction(() => Swal.isVisible() && !Swal.getInput());
          await admin.locator(".swal2-confirm").click();
          await owner.waitForSelector("[data-affiliate-transfer]");
          assert.equal(await owner.$("[data-affiliate-commission] img"), null);
          await clickAction(owner, "[data-affiliate-transfer]");
          await owner.locator(".swal2-cancel").click();
          await owner.waitForFunction(() => !Swal.isVisible());
          assert.equal((await Commission.findById(c._id)).status, "available");
          if (lang === "en" && width === 1280) {
            await Session.updateMany({ user: users[1]._id }, { $set: { reauthenticatedAt: new Date(0) } });
            await clickAction(owner, "[data-affiliate-transfer]");
            await owner.locator(".swal2-confirm").click();
            await owner.waitForSelector("[data-recent-auth-password]", { visible: true });
            await owner.locator(".swal2-cancel").click();
            await owner.waitForFunction(
              () => !Swal.isVisible() && !document.querySelector("[data-affiliate-transfer]")?.disabled
            );
            assert.equal((await Commission.findById(c._id)).status, "available");
            await owner.evaluate(() => {
              const original = App.request;
              let once = true;
              App.request = async (url, options) => {
                const r = await original(url, options);
                if (once && /\/transfer$/.test(url)) {
                  once = false;
                  throw new Error("Lost committed response");
                }
                return r;
              };
            });
          }
          await clickAction(owner, "[data-affiliate-transfer]");
          await owner.locator(".swal2-confirm").click();
          if (lang === "en" && width === 1280) {
            await owner.waitForSelector("[data-recent-auth-password]", { visible: true });
            await owner.locator("[data-recent-auth-password]").fill("Test-only12345");
            await owner.locator(".swal2-confirm").click();
          }
          await owner.waitForFunction(() => !Swal.isVisible() && !document.querySelector("[data-affiliate-transfer]"));
          assert.equal((await Commission.findById(c._id)).status, "paid");
          assert.equal((await services.wallet.get(users[1]._id)).balance, 10);
          assert.equal(await Transaction.countDocuments({ source: "affiliate_payment", sourceId: c._id }), 1);
          if (lang === "en" && width === 1280) {
            await owner.reload({ waitUntil: "domcontentloaded" });
            await owner.waitForSelector("[data-affiliate-link]");
            assert.equal(await owner.$("[data-affiliate-transfer]"), null);
          }
          await owner.waitForFunction(
            () =>
              document.querySelector("[data-affiliate-host]")?.textContent.includes("Review <img onerror=attack()>"),
            { timeout: 15000 }
          );

          await owner.screenshot({
            path: "/tmp/m4-shots/user-" + lang + "-" + matrixTheme + "-" + width + ".png",
            fullPage: true
          });
          await admin.screenshot({
            path: "/tmp/m4-shots/admin-" + lang + "-" + matrixTheme + "-" + width + ".png",
            fullPage: true
          });
          await commerce.refund(req, order.id, { reason: "Full refund" });
          await owner.waitForFunction(() =>
            document.querySelector("[data-affiliate-commission]")?.textContent.includes("Full refund")
          );
          assert.equal((await services.wallet.get(users[1]._id)).balance, 0);
          assert.deepEqual(errors, []);
          const read = await pageFor(context, 3, lang, width);
          await read.goto(base + "/admin?tab=affiliate", { waitUntil: "domcontentloaded" });
          await read.waitForFunction(() =>
            document.querySelector("[data-admin-panel]")?.textContent.includes("Full refund")
          );
          assert.equal(await read.$("[data-affiliate-settings]"), null);
          assert.equal(await read.$("[data-affiliate-decision]"), null);
          await admin.browserContext().close();
          await owner.browserContext().close();
          await read.browserContext().close();
          await context.close();
        }
    } catch (error) {
      testError = error;
      throw error;
    } finally {
      await browser?.close();
      services.realtime.close();
      await new Promise(r => server.close(r));
      try {
        if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
      } catch (cleanupError) {
        if (!testError) throw cleanupError;
      } finally {
        await mongoose.disconnect();
      }
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
