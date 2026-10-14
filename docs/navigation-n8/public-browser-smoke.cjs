"use strict";
// Read-only guest canary: no login, form submission, API mutation or production DB access.
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
async function main() {
  const origin = new URL(process.argv[2]).origin;
  assert.equal(origin, "https://quangit.pro", "This production canary is restricted to QuangIT");
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  const evidence = [];
  try {
    for (const width of [320, 390, 1280])
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"]) {
          const context = await browser.createBrowserContext(),
            page = await context.newPage();
          const errors = [],
            violations = [],
            writes = [];
          page.on("pageerror", error => errors.push(error.message));
          await page.setRequestInterception(true);
          page.on("request", request => {
            if (!["GET", "HEAD"].includes(request.method())) {
              writes.push(new URL(request.url()).pathname);
              request.abort();
            } else request.continue();
          });
          await page.exposeFunction("n8Csp", directive => violations.push(directive));
          await page.evaluateOnNewDocument(theme => {
            if (window !== window.top) return;
            localStorage.setItem("data-bs-theme", theme);
            document.addEventListener("securitypolicyviolation", event => window.n8Csp(event.violatedDirective));
          }, theme);
          await page.setViewport({ width, height: 844 });
          await page.setCookie({ name: "lang", value: lang, url: origin });
          const home = await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
          assert.equal(home.status(), 200);
          await page.waitForFunction(() =>
            [...document.querySelectorAll('link[rel="stylesheet"]')]
              .filter(link => new URL(link.href).origin === location.origin)
              .every(link => Boolean(link.sheet))
          );
          assert.equal(
            await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1),
            true,
            "public homepage overflow"
          );
          assert.ok(await page.evaluate(() => document.body.innerText.trim().length > 0), "public page is not blank");
          const publicDocument = await page.evaluate(() => ({
            lang: document.documentElement.lang,
            theme: document.documentElement.dataset.bsTheme || null
          }));
          const login = await page.goto(origin + "/auth/login", { waitUntil: "domcontentloaded" });
          assert.equal(login.status(), 200);
          await page.waitForFunction(
            () => typeof window.App?.navigate === "function" && !document.querySelector(".page-loader.show")
          );
          assert.equal(await page.evaluate(() => document.documentElement.lang), lang);
          assert.equal(await page.evaluate(() => document.documentElement.dataset.bsTheme), theme);
          assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1), true, "login overflow");
          await page.goto(origin + "/app", { waitUntil: "domcontentloaded" });
          assert.match(page.url(), /\/auth\/login/);
          assert.equal(await page.$("[data-mobile-dashboard]"), null);
          assert.deepEqual(errors, []);
          assert.deepEqual(violations, []);
          // Non-GET/HEAD requests are blocked in the canary browser, never submitted.
          evidence.push({
            width,
            lang,
            theme,
            home: 200,
            publicDocument,
            login: 200,
            protected: "native auth redirect",
            errors: errors.length,
            cspViolations: violations.length,
            blockedPostPaths: [...new Set(writes)]
          });
          await context.close();
        }
    console.log(JSON.stringify({ origin, guestOnly: true, time: new Date().toISOString(), matrix: evidence }, null, 2));
  } finally {
    await browser.close();
  }
}
main().catch(error => {
  console.error(error.stack);
  process.exitCode = 1;
});
