const DEFAULT_TIMEOUT_MS = 45000;
const LAUNCH_TIMEOUT_MS = 20000;

function deadline(promise, ms, code) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(code), { code })), ms);
      timer.unref?.();
    })
  ]).finally(() => clearTimeout(timer));
}

function normalizeOrigin(value) {
  const url = new URL(String(value || ""));
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new Error("browser_origin_invalid");
  return url.origin;
}

async function publicMethods(origin) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(origin + "/api/auth/login/methods", {
      headers: { accept: "application/json" },
      redirect: "error",
      signal: controller.signal
    });
    if (!response.ok) throw Object.assign(new Error("browser_methods_failed"), { code: String(response.status) });
    const body = await response.json();
    if (body?.status !== true || !body.data) throw new Error("browser_methods_invalid");
    return {
      google: body.data.google === true,
      facebook: body.data.facebook === true,
      captcha: body.data.captcha === true,
      captchaProvider: String(body.data.captchaProvider || "")
    };
  } finally {
    clearTimeout(timer);
  }
}

async function run({
  origin,
  executablePath = process.env.PASSKEY_BROWSER_BIN || process.env.BANKING_CHROMIUM_PATH || "/usr/bin/chromium-browser",
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  const target = normalizeOrigin(origin);
  const expected = await publicMethods(target);
  const puppeteer = require("puppeteer-core");
  const launch = new AbortController();
  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath,
      headless: true,
      timeout: LAUNCH_TIMEOUT_MS,
      protocolTimeout: 15000,
      signal: launch.signal,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking"]
    });
  } catch (error) {
    launch.abort();
    const timedOut = error instanceof puppeteer.TimeoutError;
    const message = timedOut ? `Chromium startup timed out (limit ${LAUNCH_TIMEOUT_MS} ms)` : "Chromium launch failed";
    const detail = String(error?.message || error)
      .split("\n")[0]
      .slice(0, 240);
    throw Object.assign(new Error(`${message}: ${detail}`, { cause: error }), {
      code: timedOut ? "browser_launch_timeout" : "browser_launch_failed"
    });
  }

  try {
    return await deadline(
      (async () => {
        const page = await browser.newPage();
        const checks = [];
        const pageErrors = [];
        page.on("pageerror", error => pageErrors.push(String(error.message || error).slice(0, 200)));
        page.setDefaultNavigationTimeout(12000);
        page.setDefaultTimeout(8000);
        await page.setCacheEnabled(false);

        try {
          for (const [viewportName, viewport] of [
            ["desktop", { width: 1440, height: 900 }],
            ["mobile", { width: 390, height: 844 }]
          ]) {
            for (const lang of ["vi", "en"]) {
              pageErrors.length = 0;
              await page.setViewport(viewport);
              await page.setCookie({ name: "lang", value: lang, url: target });
              const response = await page.goto(target + "/auth/login", { waitUntil: "domcontentloaded" });
              await page.waitForFunction(
                expectedMethods => {
                  const google = !document.querySelector('[data-social-provider="google"]')?.hidden;
                  const facebook = !document.querySelector('[data-social-provider="facebook"]')?.hidden;
                  return google === expectedMethods.google && facebook === expectedMethods.facebook;
                },
                {},
                { google: expected.google, facebook: expected.facebook }
              );
              const result = await page.evaluate(() => ({
                lang: document.documentElement.lang,
                theme: document.documentElement.getAttribute("data-bs-theme"),
                overflow: document.body.scrollWidth - document.documentElement.clientWidth,
                google: !document.querySelector('[data-social-provider="google"]')?.hidden,
                facebook: !document.querySelector('[data-social-provider="facebook"]')?.hidden
              }));
              if (
                response?.status() !== 200 ||
                result.lang !== lang ||
                result.overflow > 1 ||
                pageErrors.length ||
                result.google !== expected.google ||
                result.facebook !== expected.facebook
              ) {
                throw Object.assign(new Error("Production browser login matrix failed"), {
                  code: [viewportName, lang, response?.status(), result.overflow, pageErrors[0] || ""].join(":")
                });
              }
              checks.push({
                viewport: viewportName,
                lang,
                theme: result.theme,
                google: result.google,
                facebook: result.facebook
              });
            }
          }

          if (expected.captcha) {
            pageErrors.length = 0;
            const response = await page.goto(target + "/auth/register", { waitUntil: "domcontentloaded" });
            if (expected.captchaProvider === "turnstile") {
              await page.waitForFunction(() => Boolean(window.turnstile?.render), { timeout: 10000 });
            } else if (expected.captchaProvider === "recaptcha_v2") {
              await page.waitForFunction(() => Boolean(window.grecaptcha?.render), { timeout: 10000 });
            } else {
              await page.waitForFunction(() => Boolean(window.grecaptcha?.execute), { timeout: 10000 });
            }
            if (response?.status() !== 200 || pageErrors.length) {
              throw Object.assign(new Error("Production CAPTCHA browser load failed"), {
                code: pageErrors[0] || String(response?.status() || 0)
              });
            }
            checks.push({ page: "register", captcha: expected.captchaProvider, loaded: true });
          }

          return { origin: target, expected, checks };
        } finally {
          await page.close().catch(() => {});
        }
      })(),
      timeoutMs,
      "browser_smoke_timeout"
    );
  } finally {
    try {
      await deadline(browser.close(), 3000, "browser_close_timeout");
    } catch {
      launch.abort();
    }
  }
}

module.exports = { DEFAULT_TIMEOUT_MS, normalizeOrigin, publicMethods, run };
