const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  puppeteer = require("puppeteer-core"),
  crypto = require("crypto");
const createApp = require("../../app"),
  User = require("../../models/User"),
  Order = require("../../models/CommerceOrder"),
  services = require("../../services"),
  commerce = require("../../services/commerce");

async function manageCategoriesAndDeleteProduct(page, row) {
  const click = async selector => {
    await page.waitForSelector(selector, { visible: true });
    await page.$eval(selector, el => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.locator(selector).click();
  };
  const submit = async (selector, method, resource) => {
    const response = page.waitForResponse(
      res => res.request().method() === method && res.url().includes("/api/admin/commerce/" + resource)
    );
    await click(selector);
    assert.equal((await response).status(), 200);
  };
  await page.waitForSelector("[data-shop-product-form]", { hidden: true });
  await page.waitForNetworkIdle({ idleTime: 300 });
  await click(row + " .dropdown-toggle");
  await click(row + " .dropdown-item.text-danger");
  await click(".swal2-cancel");
  await page.waitForSelector(".swal2-container", { hidden: true });
  assert.ok(await page.$(row));
  await click(row + " .dropdown-toggle");
  await click(row + " .dropdown-item.text-danger");
  await submit(".swal2-confirm", "DELETE", "products/");
  await page.waitForSelector(".swal2-container", { hidden: true });
  await page.waitForSelector(row, { hidden: true });
  await click('[data-shop-tab="categories"]');
  await click('[data-shop-create="categories"]:not(:disabled)');
  const form = "[data-shop-category-form]";
  await page.locator(form + " [name=category_name]").fill("Đồ họa");
  assert.equal(await page.$eval(form + " [name=category_slug]", el => el.value), "do-hoa");
  await submit(form + " [type=submit]", "POST", "categories");
  const item = "[data-shop-category]";
  await page.waitForSelector(item);
  await page.waitForNetworkIdle({ idleTime: 300 });
  await click(item + " .dropdown-toggle");
  await click(item + " .dropdown-item");
  await page.locator(form + " [name=category_name]").fill("Thiết kế");
  await submit(form + " [type=submit]", "PUT", "categories/");
  await page.waitForFunction(() => document.querySelector("[data-shop-category]")?.textContent.includes("Thiết kế"));
  await page.waitForNetworkIdle({ idleTime: 300 });
  await click(item + " .dropdown-toggle");
  await click(item + " .dropdown-item.text-danger");
  await submit(".swal2-confirm", "DELETE", "categories/");
  await page.waitForSelector(".swal2-container", { hidden: true });
  await page.waitForSelector(item, { hidden: true });
}
test(
  "shop Metronic vi/en 390/1280: product form, cart, wallet purchase, private text, realtime, cancellation, refund and lost response retry",
  { timeout: 600000 },
  async () => {
    const uri = process.env.UI3_COMPLETION_MONGO_URI || process.env.WALLET_MONGO_URI || "";
    if (process.env.UI3_COMPLETION_MONGO_URI)
      assert.equal(uri, "mongodb://127.0.0.1:37179/app_ci?directConnection=true");
    else assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci(?:_wallet)?$/);
    await mongoose.connect(uri, { dbName: "app_ci_commerce_browser" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    require("node:fs").mkdirSync("/tmp/m3-shots", { recursive: true });
    let browser;
    const oldUrl = process.env.APP_URL;
    try {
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
      const users = await User.create(
        ["admin", "owner", "reader"].map(name => ({
          name,
          username: "shop_browser_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: name === "admin" ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["commerce.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      await User.updateOne(
        { _id: users[1]._id },
        { $set: { passwordHash: await require("bcrypt").hash("Test-only12345", 10) } }
      );
      const sessions = [];
      for (const u of users)
        sessions.push(await services.auth.createSession(u, { get: () => "Shop browser", ip: "127.0.0.1" }));
      await services.wallet.adjust({ user: users[0] }, String(users[1]._id), {
        type: "credit",
        amount: 10000,
        reason: "Isolated test",
        idempotencyKey: crypto.randomUUID()
      });
      const p = await commerce.saveProduct({ user: users[0] }, null, {
        sku: "browser_product",
        name: "Product",
        description: "Public product",
        kind: "digital",
        price: 100,
        active: true,
        delivery: "<img src=x onerror=window.shopXss=true> PRIVATE DELIVERY",
        addon: "",
        days: 0,
        requirePurchase: false
      });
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
          const ac = await browser.createBrowserContext(),
            admin = await ac.newPage();
          const adminScripts = new Set();
          admin.on("request", request => {
            if (request.resourceType() === "script") adminScripts.add(new URL(request.url()).pathname);
          });
          await admin.setViewport({ width, height: 850 });
          await admin.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), matrixTheme);
          admin.on("pageerror", e => errors.push(e.message));
          await admin.setCookie(...(await sessionCookies(base, sessions[0].token)), {
            name: "lang",
            value: lang,
            url: base
          });
          await admin.goto(base + "/admin?tab=commerce", { waitUntil: "domcontentloaded" });
          await admin.waitForSelector('[data-shop-create="products"]:not(:disabled)');
          await admin.waitForNetworkIdle({ idleTime: 300 });
          assert.ok(adminScripts.has("/api/admin/assets/js/admin/commerce.js"));
          assert.ok(!adminScripts.has("/js/shop.js"));
          if (lang === "vi" && width === 390 && matrixTheme === "light") {
            await admin.locator('[data-shop-create="products"]').click();
            await admin.waitForSelector("[data-shop-product-form]", { visible: true });
            await admin.locator('[name="sku"]').fill("BROWSER_CREATED");
            await admin.locator('[name="name"]').fill("Created through UI");
            await admin.locator('[name="delivery"]').fill("Private receipt");
            await (await admin.$('[name="imageUpload"]')).uploadFile("public/media/illustrations/lake.png");
            await admin.waitForFunction(() => document.querySelector(".commerce-preview")?.src.startsWith("blob:"));
            // The fixed mobile footer is outside viewport intersection checks.
            // Scroll the real submit button clear of the footer, then verify its hit target.
            await admin.$eval("[data-shop-save]", el => el.scrollIntoView({ block: "center" }));
            assert.equal(
              await admin.$eval("[data-shop-save]", el => {
                const r = el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
              }),
              true
            );
            const saved = admin.waitForResponse(
              response =>
                response.url().endsWith("/api/admin/commerce/products") && response.request().method() === "POST"
            );
            await admin.locator("[data-shop-save]").click();
            assert.equal((await saved).status(), 200);
            await admin.waitForFunction(() =>
              Array.from(document.querySelectorAll("[data-shop-product]")).some(e =>
                e.textContent.includes("Created through UI")
              )
            );
            await admin.waitForNetworkIdle({ idleTime: 300 });
            const created = (await commerce.catalog({}, true)).find(item => item.sku === "browser_created");
            const row = '[data-shop-product="' + created.id + '"]';
            assert.ok(created.imageUrl);
            await admin.waitForFunction(sel => document.querySelector(sel + " img")?.naturalWidth > 0, {}, row);
            assert.equal(await admin.$eval(row, el => el.tagName), "TR");
            await admin.$eval(row + " .dropdown-toggle", el => el.scrollIntoView({ block: "center" }));
            await admin.locator(row + " .dropdown-toggle").click();
            await admin.locator(row + " .dropdown-item").click();
            await admin.waitForFunction(
              () => document.querySelector('[data-shop-product-form] [name="sku"]').value === "browser_created"
            );
            await admin.locator('[data-shop-product-form] [name="name"]').fill("My unsaved change");
            await commerce.saveProduct({ user: users[0] }, created.id, { ...created, price: 12500 });
            const waitForUpdate = () =>
              admin.waitForResponse(
                response =>
                  response.url().endsWith("/api/admin/commerce/products/" + created.id) &&
                  response.request().method() === "PUT"
              );
            await admin.$eval("[data-shop-save]", el => el.scrollIntoView({ block: "center" }));
            const stale = waitForUpdate();
            await admin.locator("[data-shop-save]").click();
            assert.equal((await stale).status(), 409);
            await admin.waitForSelector('[data-shop-revision="stale"]');
            assert.equal(await admin.$eval("[data-shop-save]", el => el.disabled), true);
            await admin.$$eval("[data-shop-revision] .alert button", elements => elements[0].click());
            await admin.waitForFunction(() => !document.querySelector("[data-shop-save]").disabled);
            assert.equal(
              await admin.$eval('[data-shop-product-form] [name="name"]', el => el.value),
              "My unsaved change"
            );
            assert.equal((await commerce.adminProduct({ user: users[0] }, created.id)).name, created.name);
            const retried = waitForUpdate();
            await admin.$eval("[data-shop-save]", el => el.scrollIntoView({ block: "center" }));
            await admin.locator("[data-shop-save]").click();
            assert.equal((await retried).status(), 200);
            assert.equal((await commerce.adminProduct({ user: users[0] }, created.id)).name, "My unsaved change");
            assert.equal((await commerce.adminProduct({ user: users[0] }, created.id)).price, 12500);
            await manageCategoriesAndDeleteProduct(admin, row);
          }
          require("../../middleware/rateLimit").reset();
          const context = await browser.createBrowserContext(),
            page = await context.newPage();
          const clickVisibleControl = async selector => {
            await page.waitForFunction(
              sel => {
                const button = document.querySelector(sel);
                if (!button || button.disabled) return false;
                button.scrollIntoView({ block: "center", behavior: "instant" });
                const box = button.getBoundingClientRect();
                return button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
              },
              {},
              selector
            );
            await page.locator(selector).click();
          };
          const clickCheckout = () => clickVisibleControl("[data-shop-checkout]");
          const userScripts = new Set();
          page.on("request", request => {
            if (request.resourceType() === "script") userScripts.add(new URL(request.url()).pathname);
          });
          await page.setViewport({ width, height: 850 });
          await page.evaluateOnNewDocument(theme => localStorage.setItem("data-bs-theme", theme), matrixTheme);
          page.on("pageerror", e => errors.push(e.message));
          await page.setCookie(...(await sessionCookies(base, sessions[1].token)), {
            name: "lang",
            value: lang,
            url: base
          });
          await page.goto(base + "/shop", { waitUntil: "domcontentloaded" });
          await page.waitForSelector('[data-shop-product="' + p.id + '"]');
          assert.ok(userScripts.has("/js/shop.js"));
          assert.ok(!userScripts.has("/api/admin/assets/js/admin/commerce.js"));
          if (lang === "vi" && width === 390 && matrixTheme === "light") {
            const adminAsset = "/api/admin/assets/js/admin/commerce.js";
            assert.equal(await page.evaluate(async path => (await fetch(path)).status, adminAsset), 403);
            assert.equal(
              await page.evaluate(async path => (await fetch(path, { credentials: "omit" })).status, adminAsset),
              401
            );
            assert.equal(
              await admin.evaluate(async path => (await fetch(path)).headers.get("cache-control"), adminAsset),
              "private, no-store"
            );
          }
          assert.equal((await page.$eval("[data-shop-host]", e => e.textContent)).includes("PRIVATE DELIVERY"), false);
          await page.locator('[data-shop-product="' + p.id + '"] [data-shop-add]').click();
          await page.waitForFunction(() => !document.querySelector("[data-shop-add]")?.disabled);
          await page.locator('[data-shop-tab="cart"]').click();
          await page.waitForSelector("[data-shop-cart-item]");
          if (lang === "vi" && width === 390 && matrixTheme === "light") {
            for (const [selector, count] of [
              ["last-child", 2],
              ["first-child", 1]
            ]) {
              await clickVisibleControl(".shop-stepper button:" + selector);
              await page.waitForFunction(
                value => document.querySelector(".shop-stepper input")?.value === String(value),
                {},
                count
              );
              assert.equal((await commerce.getCart({ user: users[1] })).total, count * 100);
            }
          }
          await clickCheckout();
          await page.waitForSelector(".swal2-cancel");
          await page.locator(".swal2-cancel").click();
          await page.waitForFunction(
            () => !Swal.isVisible() && !document.querySelector("[data-shop-checkout]").disabled
          );
          assert.equal(await Order.countDocuments({ status: "fulfilled" }), 0);
          if (lang === "vi" && width === 390 && matrixTheme === "light") {
            const depositLink = '.shop-cart-summary a[href="/wallet/deposits?return=shop"]';
            await page.locator(depositLink).click();
            await page.waitForSelector("[data-deposit-page]");
            await page.waitForSelector('#kt_app_sidebar a[href="/wallet"].current-section');
            await clickVisibleControl('[data-deposit-page] a[href="/shop?tab=cart"]');
            await page.waitForSelector("[data-shop-cart-item]");
            const costly = await commerce.adminProduct({ user: users[0] }, p.id);
            await commerce.saveProduct({ user: users[0] }, p.id, { ...costly, price: 25000 });
            await clickCheckout();
            await page.waitForFunction(
              () =>
                document.querySelector('[role="status"]') &&
                [...document.querySelectorAll('[role="status"]')].some(
                  el => el.textContent === App.t("shop.review_quote")
                )
            );
            await clickCheckout();
            await page.locator(".swal2-confirm").click();
            await page.waitForFunction(() =>
              [...document.querySelectorAll('[role="status"]')].some(
                el => el.textContent === App.t("wallet.insufficient_balance")
              )
            );
            await page.waitForSelector("[data-shop-checkout]:not(:disabled)");
            assert.equal(await Order.countDocuments(), 0);
            assert.equal((await page.$(depositLink)) !== null, true);
            const latest = await commerce.adminProduct({ user: users[0] }, p.id);
            await commerce.saveProduct({ user: users[0] }, p.id, { ...latest, price: 100 });
            await clickVisibleControl("[data-shop-refresh]");
            await page.waitForFunction(() =>
              document.querySelector(".shop-cart-summary strong")?.textContent.includes("100")
            );
            await clickCheckout();
            await page.waitForSelector(".swal2-confirm", { visible: true });
            const secondTab = await context.newPage();
            await secondTab.goto(base + "/shop?tab=cart", { waitUntil: "domcontentloaded" });
            await secondTab.waitForSelector("[data-shop-cart-item]");
            await secondTab.evaluate(async productId => {
              const { data: current } = await App.request("/api/shop/cart");
              await App.request("/api/shop/cart", {
                method: "PUT",
                body: { revision: current.revision, items: [{ productId, quantity: 2 }] }
              });
            }, p.id);
            await secondTab.close();
            await page.locator(".swal2-confirm").click();
            await page.waitForFunction(
              () => !Swal.isVisible() && !document.querySelector("[data-shop-checkout]").disabled
            );
            assert.equal(await Order.countDocuments({ status: "fulfilled" }), 0);
            assert.equal((await services.wallet.get(users[1]._id)).balance, 10000);
            const newer = await commerce.getCart({ user: users[1] });
            await commerce.setCart(
              { user: users[1] },
              { revision: newer.revision, items: [{ productId: p.id, quantity: 1 }] }
            );
            await page.waitForFunction(() =>
              document.querySelector("[data-shop-cart-item]")?.textContent.includes("100")
            );
          }

          if (lang === "en" && width === 1280) {
            await require("../../models/AuthSession").updateMany(
              { user: users[1]._id },
              { $set: { reauthenticatedAt: new Date(0) } }
            );
            await clickCheckout();
            await page.locator(".swal2-confirm").click();
            await page.waitForSelector("[data-recent-auth-password]", { visible: true });
            await page.locator(".swal2-cancel").click();
            await page.waitForFunction(
              () => !Swal.isVisible() && !document.querySelector("[data-shop-checkout]").disabled
            );
            assert.equal(await Order.countDocuments({ status: "fulfilled" }), 0);
          }
          if (lang === "en" && width === 1280)
            await page.evaluate(() => {
              const original = App.request;
              let once = true;
              App.request = async (url, opts) => {
                const data = await original(url, opts);
                if (once && url === "/api/shop/checkout") {
                  once = false;
                  throw new Error("Lost committed response");
                }
                return data;
              };
            });
          await clickCheckout();
          await page.locator(".swal2-confirm").click();
          if (lang === "en" && width === 1280) {
            await page.waitForSelector("[data-recent-auth-password]", { visible: true });
            await page.locator("[data-recent-auth-password]").fill("Test-only12345");
            await page.locator(".swal2-confirm").click();
          }
          if (lang === "en" && width === 1280) {
            await page.waitForFunction(() => Object.keys(sessionStorage).some(k => k.startsWith("shop-checkout:")));
            await page.waitForFunction(() => !document.querySelector("[data-shop-checkout]")?.disabled);
            const count = await Order.countDocuments();
            assert.equal(new URL(page.url()).searchParams.get("tab"), "cart");
            await page.reload({ waitUntil: "domcontentloaded" });
            await page.waitForFunction(
              () => document.querySelector("[data-shop-checkout]")?.textContent === App.t("shop.retry")
            );
            await clickCheckout();
            await page.waitForSelector("[data-shop-order]");
            assert.equal(await Order.countDocuments(), count);
          } else await page.waitForSelector("[data-shop-order]");
          const order = await Order.findOne({ user: users[1]._id, status: "fulfilled" }).sort({ _id: -1 }).lean();
          assert.ok(order);
          await page.waitForSelector('[data-shop-order="' + order._id + '"] [data-shop-delivery]');
          assert.equal(new URL(page.url()).searchParams.get("order"), String(order._id));
          assert.equal(await page.evaluate(() => Boolean(window.shopXss)), false);
          assert.equal(await page.$eval("[data-shop-delivery]", e => Boolean(e.querySelector("img"))), false);
          await page.screenshot({
            path: "/tmp/m3-shots/user-" + lang + "-" + matrixTheme + "-" + width + ".png",
            fullPage: true
          });
          await admin.locator('[data-shop-tab="orders"]').click();
          await admin.waitForSelector('[data-shop-order="' + order._id + '"] [data-shop-refund]');
          await admin.$eval('[data-shop-order="' + order._id + '"] [data-shop-refund]', el =>
            el.scrollIntoView({ block: "center" })
          );
          await admin.waitForFunction(
            sel => {
              const el = document.querySelector(sel);
              if (!el) return false;
              const r = el.getBoundingClientRect();
              return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
            },
            { timeout: 5000 },
            '[data-shop-order="' + order._id + '"] [data-shop-refund]'
          );
          assert.equal(
            await admin.$eval('[data-shop-order="' + order._id + '"] [data-shop-refund]', el => {
              const r = el.getBoundingClientRect();
              return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
            }),
            true,
            "refund hit target"
          );
          await admin.locator('[data-shop-order="' + order._id + '"] [data-shop-refund]').click();
          await admin.waitForSelector(".swal2-input", { visible: true });
          await admin.locator(".swal2-input").fill("Browser refund");
          await admin.locator(".swal2-confirm").click();
          await admin.waitForFunction(() => Swal.isVisible() && !Swal.getInput()?.offsetParent);
          await admin.locator(".swal2-confirm").click();
          await page.waitForFunction(
            id => document.querySelector('[data-shop-order="' + id + '"]')?.textContent.includes("Browser refund"),
            {},
            String(order._id)
          );
          assert.equal(await page.$('[data-shop-order="' + order._id + '"] [data-shop-delivery]'), null);
          await admin.screenshot({
            path: "/tmp/m3-shots/admin-" + lang + "-" + matrixTheme + "-" + width + ".png",
            fullPage: true
          });
          await ac.close();
          await context.close();
        }
      const reader = await browser.newPage();
      await reader.setCookie(...(await sessionCookies(base, sessions[2].token)));
      await reader.goto(base + "/admin?tab=commerce", { waitUntil: "domcontentloaded" });
      await reader.waitForSelector("[data-shop-product]");
      assert.equal(await reader.$("[data-shop-product-form]"), null);
      assert.equal(await reader.$("[data-shop-create]"), null);
      assert.deepEqual(errors, []);
      assert.equal((await services.wallet.get(users[1]._id)).balance, 10000);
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
