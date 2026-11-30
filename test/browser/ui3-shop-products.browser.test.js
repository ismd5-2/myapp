"use strict";
const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const User = require("../../models/User");
const Product = require("../../models/CommerceProduct");
const Config = require("../../models/Config");
const services = require("../../services");
const cache = require("../../services/cache");
const cluster = require("../../services/realtimeCluster");

test(
  "UI3 catalog/admin products paginate 55 records with legacy API, access control, editor and realtime",
  { timeout: 120000 },
  async () => {
    assert.match(process.env.MONGO_URI || "", /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_ui3_shop_products" });
    await mongoose.connection.dropDatabase();
    const server = createApp().listen(0, "127.0.0.1");
    const previous = process.env.APP_URL;
    let browser;
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://localhost:" + server.address().port;
      process.env.APP_URL = base;
      await Config.init();
      await Config.create([
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" },
        { key: "site_language", value: "vi", type: "string" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const [owner, admin] = await User.create([
        {
          name: "UI3 Catalog User",
          username: "ui3_catalog_user",
          email: "catalog-user@example.invalid",
          passwordHash: "unused",
          role: "user"
        },
        {
          name: "UI3 Products Admin",
          username: "ui3_products_admin",
          email: "products-admin@example.invalid",
          passwordHash: "unused",
          role: "admin"
        }
      ]);
      const makeProduct = i => ({
        sku: "ui3_product_" + i,
        name: "UI3 Product " + i,
        description: i === 1 ? "Public text [starter]" : "Public text",
        kind: "digital",
        price: 100,
        active: i <= 53,
        delivery: "PRIVATE SECRET " + i
      });
      await Product.insertMany(Array.from({ length: 55 }, (_, i) => makeProduct(i + 1)));
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      for (const [member, path, expected] of [
        [owner, "/shop?tab=catalog", 53],
        [admin, "/admin?tab=commerce&shopTab=products", 56]
      ]) {
        const page = modalEditorInteractions(await browser.newPage());
        const requests = [];
        page.on("pageerror", e => errors.push(e.message));
        page.on("request", req => {
          if (req.url().includes("/products")) requests.push(req.url());
        });
        await page.setViewport({ width: 390, height: 780 });
        const session = await services.auth.createSession(member, { get: () => "UI3 test", ip: "127.0.0.1" });
        await page.setCookie(...(await sessionCookies(base, session.token)));
        await page.goto(base + path, { waitUntil: "domcontentloaded" });
        const rows = "[data-ui3-shop-products] [data-shop-product]";
        const firstSize = member === owner ? 20 : 50;
        await page.waitForFunction(
          (sel, count) => document.querySelectorAll(sel).length === count,
          { timeout: 26000 },
          rows,
          firstSize
        );
        assert.equal(
          await page.evaluate(() => document.querySelectorAll("[data-app-infinite-sentinel]").length),
          member === owner ? 1 : 0
        );
        assert.ok(
          requests.some(url => {
            const params = new URL(url).searchParams;
            return params.get("limit") === String(firstSize) && (member === owner || params.get("page") === "1");
          })
        );
        const oldFormat = await page.evaluate(
          url => App.request(url).then(x => x.data),
          member === owner ? "/api/shop/products" : "/api/admin/commerce/products"
        );
        assert.equal(Array.isArray(oldFormat), true);
        assert.equal(oldFormat.length, expected);
        if (member === owner) {
          assert.equal(
            oldFormat.some(p => p.active === false || "delivery" in p),
            false
          );
          const bad = await page.evaluate(() =>
            fetch("/api/shop/products?limit=500", { credentials: "include" }).then(r => r.status)
          );
          assert.equal(bad, 400);
        } else assert.ok(oldFormat.some(p => p.delivery.startsWith("PRIVATE SECRET")));
        if (member === owner) {
          await page.$eval(rows + ":last-child", el => el.scrollIntoView({ block: "end" }));
          for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: 1550 });
          await page.waitForFunction(sel => document.querySelectorAll(sel).length > 20, { timeout: 16000 }, rows);
          assert.ok(requests.some(url => /\/products\?limit=20&before=[a-f0-9]{24}/.test(url)));
        } else {
          const beforeJump = requests.length;
          await page.$eval('[data-table-id="admin.shop-products"] input[type="number"]', input => {
            input.value = "2";
            input.form.requestSubmit();
          });
          await page.waitForFunction(
            (sel, count) => document.querySelectorAll(sel).length === count,
            { timeout: 16000 },
            rows,
            expected - firstSize
          );
          assert.deepEqual(
            requests.slice(beforeJump).map(url => new URL(url).searchParams.get("page")),
            ["2"]
          );
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
        if (member === owner) {
          await page.locator('[data-bs-toggle="offcanvas"][aria-controls="shop-catalog-filters"]').click();
          await page.waitForSelector("#shop-catalog-filters.show");
          assert.equal(await page.$eval("[data-mobile-bottom-nav]", el => getComputedStyle(el).visibility), "hidden");
          await page.locator('#shop-catalog-filters input[name="q"]').fill("[starter]");
          await page.select('#shop-catalog-filters select[name="kind"]', "digital");
          await page.locator('#shop-catalog-filters button[type="submit"]').click();
          await page.waitForFunction(() => new URLSearchParams(location.search).get("q") === "[starter]");
          await page.waitForSelector(rows);
          assert.equal(await page.$$eval(rows, tiles => tiles.length), 1);
          await page.locator(rows + ' a[href*="product="]').click();
          await page.waitForSelector(rows + " .shop-product-description");
          assert.equal(
            await page.$eval(rows + " .shop-product-description", el => el.textContent),
            "Public text [starter]"
          );
          assert.equal((await page.$eval("[data-shop-host]", el => el.textContent)).includes("PRIVATE SECRET"), false);
          assert.equal(await page.$eval("[data-mobile-bottom-nav]", el => getComputedStyle(el).visibility), "visible");
          await page.evaluate(() => App.navigate("/shop?tab=catalog"));
          await page.waitForFunction(sel => document.querySelectorAll(sel).length === 20, {}, rows);
        }
        if (member === admin) {
          const product = await page.$eval(rows, el => ({ id: el.dataset.shopProduct, sku: el.cells[1].textContent }));
          const row = '[data-shop-product="' + product.id + '"]';
          await page.locator(row + " .dropdown-toggle").click();
          await page.locator(row + " .dropdown-item").click();
          await page.waitForFunction(
            sku => document.querySelector("[data-shop-product-form] input[name=sku]")?.value === sku,
            {},
            product.sku
          );
          assert.equal(await page.$$eval(rows, elements => elements.length), expected - firstSize);
        } else {
          await page.waitForFunction(() => App.socket?.connected, { timeout: 12000 });
          await Product.create({ ...makeProduct(56), active: true });
          services.realtime.emitLocalUser(String(owner._id), "shop:changed", {});
          await page.waitForFunction(
            sel => {
              const list = [...document.querySelectorAll(sel)];
              return list.length === 20 && list[0]?.textContent.includes("UI3 Product 56");
            },
            { timeout: 16000 },
            rows
          );
        }
        await page.evaluate(() => App.navigate("/profile?tab=profile"));
        await page.waitForFunction(() => !document.querySelector("[data-ui3-shop-products]"), { timeout: 15000 });
        assert.equal(await page.evaluate(() => App.socket?.listeners("shop:changed").length || 0), 0);
        await page.close();
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      services.realtime.close();
      await cluster.stop();
      await cache.stop();
      if (server.listening) await new Promise(resolve => server.close(resolve));
      if (previous === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previous;
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
