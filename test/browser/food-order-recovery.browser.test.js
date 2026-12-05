const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const ejs = require("ejs");
const puppeteer = require("puppeteer-core");
const addon = "examples/addons/food-order/";
const cart = [{ productId: "rice", quantity: 1, selections: [], note: "" }];
function flatten(object, prefix = "", result = {}) {
  for (const [key, value] of Object.entries(object)) {
    const name = prefix ? prefix + "." + key : key;
    if (value && typeof value === "object") flatten(value, name, result);
    else result[name] = value;
  }
  return result;
}
test("guest checkout reload recovery on mobile/desktop vi/en with real DOM", { timeout: 90000 }, async () => {
  const menu = {
    revision: 1,
    restaurant: {
      name: "Test restaurant",
      tagline: "",
      description: "",
      hours: "",
      accent: "#126848",
      acceptOrders: true,
      modes: ["takeaway"],
      deliveryFee: 0
    },
    categories: [{ id: "meal", name: "Meal" }],
    products: [
      { id: "rice", categoryId: "meal", name: "Rice", description: "", price: 10000, available: true, groups: [] }
    ]
  };
  let attempts = [],
    orders = new Map(),
    lose = true;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost"),
      route = url.pathname;
    if (route === "/share/food-order/orders") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      attempts.push(body);
      if (!orders.has(body.token))
        orders.set(body.token, {
          id: "test-order",
          code: "QD-TEST",
          customer: body.customer,
          status: "new",
          total: 10000,
          items: [{ ...body.items[0], name: "Rice", total: 10000 }],
          canFeedback: false
        });
      if (lose) {
        lose = false;
        res.writeHead(502, { "content-type": "text/html" });
        res.end("upstream response lost");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: true, data: orders.get(body.token) }));
      return;
    }
    const assets = {
      "/api/addons/food-order/assets/assets/checkout.js": addon + "assets/checkout.js",
      "/api/addons/food-order/assets/assets/menu.js": addon + "assets/menu.js",
      "/api/addons/food-order/assets/assets/menu.css": addon + "assets/menu.css",
      "/js/i18n.js": "public/js/i18n.js",
      "/js/ui-feedback.js": "public/js/ui-feedback.js",
      "/css/ui-feedback.css": "public/css/ui-feedback.css",
      "/plugins/global/plugins.bundle.css": "public/plugins/global/plugins.bundle.css",
      "/css/style.bundle.css": "public/css/style.bundle.css"
    };
    if (assets[route]) {
      res.setHeader("content-type", route.endsWith(".css") ? "text/css" : "application/javascript");
      res.end(fs.readFileSync(assets[route]));
      return;
    }
    if (route !== "/share/food-order") {
      res.writeHead(404);
      res.end();
      return;
    }
    const language = url.searchParams.get("lang") || "vi";
    const messages = flatten(JSON.parse(fs.readFileSync("locales/" + language + ".json")));
    res.setHeader("content-type", "text/html; charset=utf-8");
    const bootstrap = JSON.stringify({ lang: language, messages }).replace(/</g, "\\u003c");
    const html = ejs.render(fs.readFileSync(addon + "views/menu.ejs", "utf8"), {
      menu,
      csrfToken: "test",
      presentation: {},
      user: null,
      t: (key, vars = {}) => String(messages[key] || key).replace(/{{(\\w+)}}/g, (_, name) => vars[name] ?? ""),
      i18n: { language, messages }
    });
    res.end(html.replace("<head>", "<head><script>window.__appI18nBootstrap=" + bootstrap + ";</script>"));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    for (const lang of ["vi", "en"])
      for (const width of [390, 1280]) {
        attempts = [];
        orders = new Map();
        lose = true;
        const page = await browser.newPage(),
          errors = [];
        page.on("pageerror", e => errors.push(e.message));
        await page.setViewport({ width, height: 850 });
        const url = "http://127.0.0.1:" + server.address().port + "/share/food-order?lang=" + lang;
        await page.goto(url);
        await page.evaluate(items => localStorage.setItem("food-order.cart", JSON.stringify(items)), cart);
        await page.reload();
        await page.evaluate(() => document.querySelector("[data-checkout]").click());
        await page.waitForSelector("[data-dialog] form button[type=submit]");
        await page.click("[data-dialog] form button[type=submit]");
        await page.waitForFunction(() => !!sessionStorage.getItem("food-order.pending-checkout"));
        await page.waitForFunction(() => !document.querySelector("[data-dialog] form button[type=submit]").disabled);
        assert.equal(attempts.length, 1);
        await page.reload();
        await page.waitForSelector("[data-dialog][open]");
        const title = await page.$eval("[data-dialog-title]", node => node.textContent);
        assert.equal(title, lang === "vi" ? "Kiểm tra đơn vừa gửi" : "Check your last order");
        await page.click("[data-dialog-body] button");
        await page.waitForSelector(".receipt-code");
        assert.equal(attempts.length, 2);
        assert.deepEqual(attempts[0], attempts[1]);
        assert.equal(orders.size, 1);
        assert.equal(await page.evaluate(() => sessionStorage.getItem("food-order.pending-checkout")), null);
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("food-order.receipts")).length), 1);
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("food-order.cart")).length), 0);
        assert.deepEqual(errors, []);
        await page.close();
      }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
