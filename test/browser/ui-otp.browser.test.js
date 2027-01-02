"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const puppeteer = require("puppeteer-core");
const dictionary = require("../../locales");

const file = name => path.resolve(__dirname, "../..", name);
const fields = name =>
  fs
    .readFileSync(file("views/themes/default/" + name + ".ejs"), "utf8")
    .match(/<input [^>]*autocomplete="one-time-code"[^>]*>/g)
    .map(tag => '<div class="fv-row">' + tag + "</div>")
    .join("");

async function paste(page, selector, value) {
  await page.$eval(
    selector,
    (input, value) => {
      input.focus();
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", value);
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    },
    value
  );
}

async function checkLayout(page, selector) {
  const { widths, inBounds, centered } = await page.$eval(selector, async input => {
    const popup = input.closest(".swal2-popup");
    if (popup) await Promise.all(popup.getAnimations().map(animation => animation.finished));
    const cells = input.nextElementSibling;
    const rects = [...cells.children].map(el => el.getBoundingClientRect());
    const box = (popup || input.closest(".fv-row")).getBoundingClientRect();
    const bounds = input.getBoundingClientRect();
    return {
      widths: rects.map(r => r.width),
      inBounds:
        rects.every(r => r.left >= box.left && r.right <= box.right && r.top === rects[0].top) &&
        bounds.left === rects[0].left &&
        Math.abs(bounds.right - rects[5].right) < 1 &&
        (!popup || popup.scrollWidth === popup.clientWidth),
      centered: Math.abs(bounds.left - box.left - (box.right - bounds.right)) < 1
    };
  });
  assert.equal(widths.length, 6);
  assert.ok(Math.min(...widths) >= 24 && Math.max(...widths) - Math.min(...widths) < 1, String(widths));
  assert.ok(inBounds && centered, selector);
}

test("OTP uses one native input across login, profile, dialogs, Admin and Banking", { timeout: 60000 }, async t => {
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || process.env.CHROME_PATH || "/usr/bin/chromium-browser",
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setContent(
    '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<main class="auth-system-page p-6"><form data-ui-validate data-auth-validation>' +
      fields("auth/login") +
      '</form></main><section class="p-6">' +
      fields("account/settings") +
      "</section>"
  );
  for (const name of [
    "plugins/global/plugins.bundle.css",
    "css/style.bundle.css",
    "css/auth-system.css",
    "css/ui-feedback.css",
    "css/ui-otp.css"
  ])
    await page.addStyleTag({ path: file("public/" + name) });
  const translate = async (lang, theme) => {
    const labels = dictionary(lang);
    await page.evaluate(
      ({ lang, theme, labels }) => {
        document.documentElement.lang = lang;
        document.documentElement.dataset.bsTheme = theme;
        window.config = { site: { timeZone: "Asia/Ho_Chi_Minh" } };
        window.App ||= {};
        App.t = key => key.split(".").reduce((value, name) => value?.[name], labels) || key;
      },
      {
        lang,
        theme,
        labels: {
          auth: labels.auth,
          frontend: { ui_feedback: labels.frontend.ui_feedback, admin_operations: labels.frontend.admin_operations },
          common: labels.common,
          shop: labels.shop
        }
      }
    );
  };
  await translate("vi", "light");
  for (const name of [
    "plugins/global/plugins.bundle.js",
    "js/site-time.js",
    "js/ui-feedback.js",
    "js/ui-components.js",
    "js/ui-otp.js",
    "js/ui-forms.js",
    "js/recent-auth.js"
  ])
    await page.addScriptTag({ path: file("public/" + name) });
  await t.test("editing, validation, leading zeros, recovery and remount", async () => {
    const login = "#login-two-factor";
    const telegram = "#telegram-login-code";
    assert.equal(await page.$$eval(".app-otp", nodes => nodes.length), 5);
    assert.equal(await page.evaluate(() => App.forms.validate(document.querySelector("form"))), false);
    assert.equal(await page.$eval(telegram, el => el.getAttribute("aria-invalid")), "true");
    await page.type(telegram, "a01");
    assert.equal(
      await page.$eval(
        telegram,
        el => el.nextElementSibling.querySelector(".active") === el.nextElementSibling.children[2]
      ),
      true
    );
    await paste(page, telegram, "012 345");
    await page.click(telegram + " + .app-otp-cells > :nth-child(3)");
    await page.keyboard.type("9");
    assert.equal(await page.$eval(telegram, el => new FormData(el.form).get("telegramCode")), "019345");
    await page.keyboard.press("Backspace");
    assert.equal(await page.$eval(telegram, el => el.nextElementSibling.textContent), "01345");
    await paste(page, telegram, "012-345");
    await paste(page, login, "012345");
    assert.equal(await page.evaluate(() => App.forms.validate(document.querySelector("form"))), true);
    await paste(page, login, "012345678901");
    assert.equal(await page.$eval(login, el => el.value), "012345678901");
    const button = "form .app-otp-switch";
    await page.click(button);
    assert.equal(await page.$eval(login, el => el.inputMode), "numeric");
    await page.click(button);
    await page.keyboard.type("ABCD-1234-EF56");
    assert.deepEqual(await page.$eval(login, el => [el.inputMode, new FormData(el.form).get("twoFactorCode")]), [
      "text",
      "ABCD-1234-EF56"
    ]);
    await page.evaluate(() => document.querySelector("form").reset());
    assert.equal(await page.$eval(login, el => el.nextElementSibling.textContent + el.inputMode), "numeric");
    await page.evaluate(() => {
      const section = document.querySelector("section");
      App.ui.unmount(section);
      App.ui.mount(section);
      App.ui.mount(section);
    });
    for (const id of ["two-factor-disable-code", "two-factor-confirm-code"]) {
      await page.type("#" + id, "0123456");
      assert.deepEqual(await page.$eval("#" + id, el => [el.value, el.nextElementSibling.textContent]), [
        "012345",
        "012345"
      ]);
    }
    assert.equal(await page.$$eval("section .app-otp", nodes => nodes.length), 2);
  });
  await t.test("a rejected profile request leaves setup and disable available for retry", async () => {
    await page.evaluate(() => {
      const section = document.querySelector("section");
      section.id = "two-factor-card";
      section.insertAdjacentHTML("beforeend", "<button data-2fa-setup></button><button data-2fa-disable></button>");
      App.request = async (url, options) => {
        window.proof = options.body;
        throw new Error("Invalid code");
      };
    });
    await page.addScriptTag({ path: file("public/js/profile-settings-2.js") });
    for (const selector of ["[data-2fa-setup]", "[data-2fa-disable]"]) {
      await page.$eval(selector, button => button.click());
      assert.equal(await page.$eval(selector, button => button.disabled), false, selector);
    }
    assert.equal(await page.evaluate(() => window.proof.code), "012345");
  });
  await t.test("narrow screens, both themes and Passkey dialog keyboard handling", async () => {
    for (const [lang, theme] of [
      ["vi", "light"],
      ["en", "dark"]
    ]) {
      await translate(lang, theme);
      for (const width of [320, 390, 1280]) {
        await page.setViewport({ width, height: 844 });
        for (const selector of ["#telegram-login-code", "#login-approval-code", "#login-two-factor"])
          await checkLayout(page, selector);
        await page.evaluate(() => {
          window.result = App.prompt(App.t("auth.two_factor_or_recovery"), "", { otp: true });
        });
        const input = ".swal2-popup .app-otp input";
        await page.waitForSelector(input + ":focus");
        await checkLayout(page, input);
        assert.equal(
          await page.$eval(".swal2-popup .app-otp-switch", el => el.textContent),
          dictionary(lang).auth.use_recovery_code
        );
        await page.keyboard.type("012345");
        await page.keyboard.press(width === 390 ? "Escape" : "Enter");
        assert.equal(await page.evaluate(() => window.result), width === 390 ? null : "012345");
        await page.waitForSelector(".swal2-popup", { hidden: true });
      }
    }
  });
  await t.test("reauthentication and Admin preserve the original credential policy", async () => {
    await page.setViewport({ width: 320, height: 680 });
    await page.evaluate(() => {
      App.request = async (url, options) => {
        if (options.body) window.proof = options.body;
        return { data: { twoFactor: true, twoFactorRequired: true, recent: Boolean(options.body) } };
      };
    });
    for (const sensitive of [false, true]) {
      await page.evaluate(sensitive => {
        window.result = App.ensureRecentAuth({ sensitive, force: true });
      }, sensitive);
      await page.waitForSelector("#recent-auth-password:focus");
      await checkLayout(page, "#recent-auth-code");
      assert.equal(Boolean(await page.$(".recent-auth-dialog .app-otp-switch")), !sensitive);
      await page.type("#recent-auth-code", "012345");
      await page.click(".swal2-confirm");
      assert.equal(await page.evaluate(() => window.result), true);
      assert.equal(await page.evaluate(() => window.proof.code), "012345");
      await page.waitForSelector(".swal2-popup", { hidden: true });
    }
    // TOTP on an ordinary Admin action must establish the same proof as a sensitive one.
    await page.evaluate(() => {
      document.body.dataset.reauthScope = "admin";
      const request = App.request;
      App.request = async (url, options) => {
        if (options.body) window.proofUrl = url;
        return request(url, options);
      };
      window.result = App.ensureRecentAuth();
    });
    await page.waitForSelector("#recent-auth-password:focus");
    assert.ok(await page.$(".recent-auth-dialog .app-otp-switch"), "ordinary actions retain recovery codes");
    await page.type("#recent-auth-code", "012345");
    await page.click(".swal2-confirm");
    assert.equal(await page.evaluate(() => window.result), true);
    assert.equal(await page.evaluate(() => window.proofUrl), "/api/auth/admin-access/action/verify");
    assert.equal(await page.evaluate(() => window.proof.method), "totp");
    await page.waitForSelector(".swal2-popup", { hidden: true });
    await page.evaluate(() => delete document.body.dataset.reauthScope);
    await page.addScriptTag({ path: file("admin-assets/js/admin-access.js") });
    await page.evaluate(() => {
      const root = document.createElement("div");
      root.innerHTML = "<div data-admin-access></div><div data-admin-content></div>";
      document.body.append(root);
      window.result = verifyAdminEntry(root);
    });
    await page.waitForSelector("#admin-device-code + .app-otp-cells");
    await page.type("#admin-device-password", "test");
    await paste(page, "#admin-device-code", "ABCD-1234-EF56");
    await page.click('[data-admin-access] [type="submit"]');
    assert.equal(await page.evaluate(() => window.result), true);
    assert.equal(await page.evaluate(() => window.proof.code), "ABCD-1234-EF56");
  });
  await t.test("Banking masks OTP, retains longer provider codes and leaves captcha alone", async () => {
    await page.evaluate(() => {
      const bank = document.createElement("div");
      bank.dataset.banking = "";
      bank.innerHTML = "<div data-bank-toolbar></div><div data-bank-links></div><div data-bank-content></div>";
      document.body.append(bank);
      App.ui = { ...App.ui, addonTables: false };
      App.infiniteTable = () => ({ destroy() {} });
      App.request = async url => ({
        data: url.endsWith("/jobs") ? ["otp", "captcha", "approval"].map(type => ({ type, state: "pending" })) : []
      });
    });
    await page.addScriptTag({ path: file("examples/addons/banking/ui.js") });
    const otp = '[data-banking] .app-otp input[type="password"]';
    await page.waitForSelector(otp);
    await page.type(otp, "012345");
    assert.equal(await page.$eval(otp, el => el.nextElementSibling.textContent), "••••••");
    await paste(page, otp, "01234567");
    assert.deepEqual(await page.$eval(otp, el => [el.value, el.type, el.nextElementSibling.textContent]), [
      "01234567",
      "password",
      ""
    ]);
    assert.equal(
      await page.$$eval(
        '[data-banking] input[name="code"]',
        nodes => nodes.filter(el => !el.closest(".app-otp")).length
      ),
      2
    );
  });
  assert.deepEqual(errors, []);
});
