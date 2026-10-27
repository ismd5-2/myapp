"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  puppeteer = require("puppeteer-core");

test("skeleton responds to viewport, theme and reduced motion", { timeout: 60000 }, async () => {
  const css =
    fs.readFileSync(path.join(__dirname, "../../public/css/style.bundle.css"), "utf8") +
    "\n" +
    fs.readFileSync(path.join(__dirname, "../../public/css/custom.css"), "utf8");
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    for (const width of [320, 390, 768, 1280])
      for (const theme of ["light", "dark"])
        for (const motion of ["reduce", "no-preference"]) {
          const page = await browser.newPage();
          await page.setViewport({ width, height: 844 });
          await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: motion }]);
          await page.setContent(
            `<html data-bs-theme="${theme}"><style>${css}</style><main id="kt_app_content"><div class="app-skeleton-page"><button class="btn btn-primary" id="focus-test">Focus</button><div class="app-skeleton-card"><div class="app-skeleton-shape app-skeleton-title"></div><div class="app-skeleton-grid"><div class="app-skeleton-tile"><div class="app-skeleton-shape app-skeleton-metric"></div><div class="app-skeleton-shape app-skeleton-line"></div></div><div class="app-skeleton-tile"><div class="app-skeleton-shape app-skeleton-metric"></div><div class="app-skeleton-shape app-skeleton-line"></div></div></div><div class="app-skeleton-detail"><div class="app-skeleton-shape app-skeleton-detail-chart"></div></div></div></div></main></html>`
          );
          const result = await page.$eval(".app-skeleton-grid", grid => ({
            columns: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
            animation: getComputedStyle(grid.firstElementChild.firstElementChild, "::after").animationName
          }));
          assert.equal(result.columns, width < 576 ? 1 : 2, `${width}px ${theme}`);
          assert.equal(result.animation, motion === "reduce" ? "none" : "app-skeleton-shimmer");
          await page.keyboard.press("Tab");
          const focused = await page.$eval("#focus-test", button => ({
            active: document.activeElement === button,
            outline: getComputedStyle(button).outlineStyle,
            width: getComputedStyle(button).outlineWidth
          }));
          assert.deepEqual(focused, { active: true, outline: "solid", width: "2px" });
          if (width === 390 && motion === "no-preference")
            await page.screenshot({ path: `/tmp/ui8-skeleton-${theme}-390.png` });
          await page.close();
        }
  } finally {
    await browser.close();
  }
});
