"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const puppeteer = require("puppeteer-core");
const dictionary = require("../../locales");

test("App.prompt keeps focused text and password inputs centered inside SweetAlert", { timeout: 60000 }, async t => {
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || process.env.CHROME_PATH || "/usr/bin/chromium-browser",
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const asset = file => path.resolve(__dirname, "../../public", file);
  await page.setContent('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">');
  for (const file of ["plugins/global/plugins.bundle.css", "css/style.bundle.css", "css/ui-feedback.css"])
    await page.addStyleTag({ path: asset(file) });
  await page.addScriptTag({ path: asset("plugins/global/plugins.bundle.js") });
  await page.addScriptTag({ path: asset("js/ui-feedback.js") });

  for (const [lang, theme] of [
    ["vi", "light"],
    ["en", "dark"]
  ]) {
    const labels = dictionary(lang);
    await page.evaluate(
      ({ lang, theme, ok, cancel }) => {
        document.documentElement.lang = lang;
        document.documentElement.dataset.bsTheme = theme;
        App.t = key => (key === "common.cancel" ? cancel : ok);
      },
      { lang, theme, ok: labels.frontend.ui_feedback.ok, cancel: labels.common.cancel }
    );
    for (const width of [320, 390, 1280]) {
      await page.setViewport({ width, height: 844 });
      for (const password of [true, false]) {
        const message = password ? labels.login_security.password_confirm : labels.shop.quantity;
        await page.evaluate(
          (message, password) => {
            window.answer = App.prompt(message, password ? "" : "1", { password });
          },
          message,
          password
        );
        await page.waitForSelector(`.swal2-input[type="${password ? "password" : "text"}"]:focus`);
        const { left, right, overflow } = await page.evaluate(async () => {
          const popup = Swal.getPopup();
          await Promise.all(popup.getAnimations().map(animation => animation.finished));
          const box = popup.getBoundingClientRect();
          const input = Swal.getInput().getBoundingClientRect();
          return {
            left: input.left - box.left,
            right: box.right - input.right,
            overflow: popup.scrollWidth - popup.clientWidth
          };
        });
        const context = `${lang} ${theme} ${width}px ${password ? "password" : "text"}`;
        assert.ok(left > 0 && right > 0 && Math.abs(left - right) < 1, `${context}: left ${left}, right ${right}`);
        assert.equal(overflow, 0, context);
        await page.keyboard.press(password ? "Escape" : "Enter");
        assert.equal(await page.evaluate(() => window.answer), password ? null : "1");
        await page.waitForSelector(".swal2-popup", { hidden: true });
      }
    }
  }
});
