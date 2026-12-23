const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const manager = require("../../services/addons/manager");
const native = require("../../services/addons/native");
const example = require("../../services/addons/example");
const pkg = require("../../services/addons/package");
const User = require("../../models/User");
const rateLimit = require("../../middleware/rateLimit");
const i18n = require("../../services/i18n");
const uri = process.env.MONGO_URI || "";
test(
  "F2 installed addon: guest UI, three order modes, coupon, edit, languages, themes and keyboard",
  {
    skip: uri !== "mongodb://127.0.0.1:27017/app_food_f2_ci" && "requires isolated food-order Mongo",
    timeout: 180000
  },
  async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "food-f2-"));
    const previousRoot = process.env.ADDON_ROOT;
    process.env.ADDON_ROOT = root;
    let server, browser;
    try {
      await mongoose.connect(uri);
      await mongoose.connection.dropDatabase();
      globalThis.configs = Object.freeze({ setup_completed: true, site_theme: "system" });
      const actor = await User.create({
        name: "Food QA",
        email: "food-f2@example.invalid",
        passwordHash: "unused",
        role: "admin"
      });
      const archive = await example("food-order"),
        parsed = await pkg.inspect(archive);
      await manager.install({ archive: archive.toString("base64"), digest: parsed.digest }, actor._id);
      await manager.enabled("food-order", true);
      const Menu = mongoose.model("food-order:Menu"),
        Order = mongoose.model("food-order:Order");
      const menu = await Menu.findById("main").lean();
      await Menu.updateOne(
        { _id: "main" },
        {
          $set: {
            restaurant: {
              ...menu.restaurant,
              name: "Food QA",
              cover: "",
              acceptOrders: true,
              minimumOrder: 0,
              deliveryFee: 15000
            },
            categories: [
              { id: "meal", name: "Meal" },
              { id: "drink", name: "Drink" }
            ],
            products: [
              {
                id: "rice",
                categoryId: "meal",
                name: "ĐẬU",
                description: "<img src=x onerror=alert(1)>",
                price: 10000,
                available: true,
                featured: true,
                groups: [
                  {
                    id: "size",
                    name: "Size",
                    kind: "size",
                    options: [
                      { id: "regular", name: "Regular", price: 0 },
                      { id: "large", name: "Large", price: 5000 }
                    ]
                  },
                  {
                    id: "extra",
                    name: "Toppings",
                    kind: "topping",
                    options: [{ id: "egg", name: "Egg", price: 3000, unit: "egg" }]
                  }
                ]
              },
              {
                id: "tea",
                categoryId: "drink",
                name: "Tea",
                description: "",
                price: 5000,
                available: false,
                groups: []
              }
            ],
            coupons: [{ code: "SAVE", type: "fixed", value: 1000, minimum: 0, enabled: true }]
          }
        }
      );
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      let expected = 0;
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            const context = await browser.createBrowserContext(),
              page = await context.newPage(),
              errors = [];
            page.on("pageerror", e => errors.push(e.message));
            await page.setViewport({ width, height: 850 });
            await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
            await page.setCookie({ name: "lang", value: lang, url: base });
            await page.goto(base + "/addons/restaurant/B1", { waitUntil: "networkidle0" });
            assert.equal(await page.$eval("html", e => e.lang), lang);
            assert.equal(await page.$eval("html", e => e.dataset.bsTheme), theme);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
            assert.equal(await page.$eval(".product-info p", e => e.textContent), "<img src=x onerror=alert(1)>");
            assert.equal(await page.$(".product-info p img"), null);
            if (process.env.FOOD_QA_IMAGES && lang === "en") {
              await page.screenshot({
                path: path.join(process.env.FOOD_QA_IMAGES, width + "-" + theme + ".png"),
                fullPage: true
              });
            }
            await page.select("[data-sort]", "asc");
            assert.equal(await page.$eval(".product-open", e => e.disabled), true);
            await page.select("[data-sort]", "desc");
            assert.equal(await page.$eval(".product-open", e => e.disabled), false);
            await page.click(".category-btn:nth-child(2)");
            assert.equal(await page.$eval(".category-btn:nth-child(2)", e => e.getAttribute("aria-pressed")), "true");
            assert.equal(await page.$$eval(".product-card", cards => cards.length), 1);
            assert.doesNotMatch(await page.$eval("body", e => e.innerText), /food_order\./);
            await page.type("[data-search]", "dau");
            assert.equal(await page.$$eval(".product-card", e => e.length), 1);
            await page.type("[data-search]", "xyz");
            assert.equal(await page.$eval("[data-empty]", e => !e.hidden), true);
            await page.click("[data-clear-search]");
            await page.focus(".product-open");
            await page.keyboard.press("Enter");
            await page.waitForSelector("[data-dialog][open] form");
            await page.click("input[value=large]");
            await page.$eval(".topping-count", e => {
              e.value = "1";
              e.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await page.type("[data-dialog] textarea", "less salt");
            await page.click("[data-dialog] button[type=submit]");
            assert.equal(await page.$eval("[data-in-cart]", e => e.hidden), false);
            if (width <= 390) await page.click("[data-mobile-cart]");
            const editSelector =
              width <= 390 ? "[data-dialog] .cart-line .btn-light-primary" : "[data-cart] .btn-light-primary";
            await page.click(editSelector);
            assert.equal(await page.$eval("input[value=large]", e => e.checked), true);
            assert.equal(await page.$eval(".topping-count", e => e.value), "1");
            assert.equal(await page.$eval("[data-dialog] textarea", e => e.value), "less salt");
            await page.$eval("[data-dialog] textarea", e => {
              e.value = "no chili";
            });
            await page.click("[data-dialog] button[type=submit]");
            for (const mode of ["dine_in", "takeaway", "delivery"]) {
              rateLimit.reset();
              if (mode !== "dine_in") {
                // Restore the same cart for an independent, intentional order.
                await page.evaluate(() =>
                  localStorage.setItem(
                    "food-order.cart",
                    JSON.stringify([
                      {
                        productId: "rice",
                        quantity: 1,
                        selections: [
                          { groupId: "size", optionId: "large", quantity: 1 },
                          { groupId: "extra", optionId: "egg", quantity: 1 }
                        ],
                        note: "no chili"
                      }
                    ])
                  )
                );
                await page.reload({ waitUntil: "networkidle0" });
              }
              if (width <= 390) {
                await page.click("[data-mobile-cart]");
                await page.click("[data-cart-next]");
              } else await page.click("[data-checkout]");
              const form = "[data-dialog] form";
              await page.select(form + " select", mode);
              const fields = await page.$$(form + " .field input");
              // Name, phone, table, address, then coupon.
              if (mode === "delivery") {
                assert.equal(await page.$eval(form, e => e.checkValidity()), false);
                await fields[1].type("0900000000");
                await fields[3].type("QA address");
              }
              if (mode === "dine_in") assert.equal(await fields[2].evaluate(e => e.value), "B1");
              if (mode === "takeaway") assert.equal(await fields[1].evaluate(e => e.parentElement.hidden), true);
              await fields[4].type("SAVE");
              const applyText = lang === "vi" ? "Áp dụng" : "Apply";
              await page.evaluate(
                text =>
                  [...document.querySelectorAll("[data-dialog] button")].find(e => e.textContent === text).click(),
                applyText
              );
              await page.waitForFunction(() => !document.querySelector("[data-dialog] button[type=submit]").disabled);
              assert.equal(await page.$eval(form, e => e.checkValidity()), true);
              const submit = await page.$(form + " button[type=submit]");
              await submit.focus();
              await page.keyboard.press("Enter");
              await page.waitForSelector(".receipt-code");
              assert.equal(await page.$$eval(".order-progress span", els => els.length), mode === "delivery" ? 7 : 5);
              const doc = await Order.findOne().sort({ createdAt: -1 }).lean();
              expected++;
              assert.equal(await Order.countDocuments(), expected);
              assert.equal(doc.customer.mode, mode);
              assert.equal(doc.total, mode === "delivery" ? 32000 : 17000);
              assert.equal(doc.items[0].note, "no chili");
              assert.equal(await page.$eval("[data-dialog]", e => e.scrollWidth <= e.clientWidth + 1), true);
              await page.click("[data-close]");
            }
            if (theme === "light" && width === 390) {
              rateLimit.reset();
              const validation = await page.evaluate(async () => {
                const csrf = decodeURIComponent(
                  document.cookie
                    .split("; ")
                    .find(c => c.startsWith("csrf_token="))
                    .slice(11)
                );
                const menu = await (await fetch("/share/food-order/menu")).json();
                const response = await fetch("/share/food-order/quote", {
                  method: "POST",
                  headers: { "content-type": "application/json", "x-csrf-token": csrf },
                  body: JSON.stringify({
                    menuRevision: menu.data.revision,
                    mode: "takeaway",
                    items: [{ productId: "rice", quantity: 1, selections: [{ groupId: "size", optionId: "regular" }] }],
                    couponCode: "MISSING"
                  })
                });
                return {
                  status: response.status,
                  message: (await response.json()).message
                };
              });
              assert.equal(validation.status, 400);
              // Backend-only errors are not in the storefront's page-specific i18n bundle.
              assert.equal(validation.message, i18n.translate(lang, "food_order.errors.coupon_unavailable"));
            }
            assert.deepEqual(errors, []);
            // The language switch uses the real cookie-setting route and preserves the table URL.
            await page.select("[data-language]", lang === "vi" ? "en" : "vi");
            await page.waitForFunction(old => document.documentElement.lang !== old, {}, lang);
            assert.equal(new URL(page.url()).pathname, "/addons/restaurant/B1");
            await page.click("[data-theme-toggle]");
            assert.equal(await page.$eval("html", e => e.dataset.bsTheme), theme === "dark" ? "light" : "dark");
            await context.close();
          }
    } finally {
      if (browser) await browser.close();
      if (server) {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
      }
      await native.unload("food-order").catch(() => {});
      await mongoose.disconnect();
      if (previousRoot === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = previousRoot;
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);
