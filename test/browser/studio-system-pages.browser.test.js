const test = require("node:test"),
  assert = require("node:assert/strict");
const express = require("express"),
  path = require("node:path"),
  puppeteer = require("puppeteer-core");
const view = require("../../services/view"),
  pages = require("../../services/systemPageAppearance");
test("Auth and maintenance real-template VI/EN light/dark 320/390/1280 presentation", { timeout: 180000 }, async t => {
  const previousConfigs = globalThis.configs;
  globalThis.configs = {
    site_font: "/css/custom.css",
    site_logo: "/media/logos/favicon.ico",
    analytics_enabled: false
  };
  const app = express();
  app.use(express.static(path.resolve(__dirname, "../../public")));
  app.get("/:key", async (req, res) => {
    const key = req.params.key,
      lang = req.query.lang;
    const project = { systemPages: pages.defaults() };
    const item = project.systemPages[key];
    item.enabled = true;
    item.layout = req.query.layout;
    item.title = { vi: "Chào mừng bạn", en: "Welcome back" };
    item.description = { vi: "Nội dung giới thiệu trang xác thực", en: "Authentication page introduction" };
    const template =
      key === "reset"
        ? "auth/password-reset"
        : Object.keys(pages.templates).find(name => pages.templates[name] === key);
    const data = view.commonData(
      { lang, t: require("../../services/i18n").translator(lang) },
      { systemPagePreview: project, mode: key === "reset" ? "reset" : "forgot", token: "", verificationSent: false }
    );
    let html = await view.renderPage(template, data);
    html = html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace("<html ", '<html data-bs-theme="' + req.query.theme + '" ');
    res.send(html);
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  globalThis.configs.site_url = "http://127.0.0.1:" + server.address().port;
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  t.after(async () => {
    globalThis.configs = previousConfigs;
    await browser.close();
    await new Promise(r => server.close(r));
  });
  const page = await browser.newPage();
  const fs = require("node:fs/promises");
  if (process.env.MAINTENANCE_SCREENSHOT_DIR)
    await fs.mkdir(process.env.MAINTENANCE_SCREENSHOT_DIR, { recursive: true });
  await page.setJavaScriptEnabled(false);
  for (const lang of ["vi", "en"])
    for (const theme of ["light", "dark"])
      for (const width of [320, 390, 1280]) {
        await page.setViewport({ width, height: 900 });
        for (const key of pages.KEYS)
          for (const layout of key === "login" ? ["split", "center"] : ["split"]) {
            await page.goto(
              "http://127.0.0.1:" +
                server.address().port +
                "/" +
                key +
                "?lang=" +
                lang +
                "&theme=" +
                theme +
                "&layout=" +
                layout,
              { waitUntil: "load" }
            );
            await page.waitForSelector(".auth-studio-intro");
            assert.equal(
              await page.$eval(".auth-studio-intro h2", e => e.textContent),
              lang === "vi" ? "Chào mừng bạn" : "Welcome back"
            );
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
              true,
              key + "/" + lang + "/" + theme + "/" + width + "/" + layout
            );
            assert.equal(await page.$eval("html", e => e.dataset.bsTheme), theme);
            if (key === "maintenance") {
              assert.ok(await page.$(".maintenance-scene"));
              if (process.env.MAINTENANCE_SCREENSHOT_DIR && lang === "vi")
                await page.screenshot({
                  path: process.env.MAINTENANCE_SCREENSHOT_DIR + "/maintenance-" + theme + "-" + width + ".png",
                  fullPage: true
                });
            }
            if (key === "login") assert.ok(await page.$("#kt_sign_in_form"));
            if (key === "register") assert.ok(await page.$("#kt_sign_up_form"));
          }
      }
});
