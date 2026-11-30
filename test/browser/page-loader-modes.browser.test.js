"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const ejs = require("ejs");

const root = path.resolve(__dirname, "../..");
const browserExecutable =
  process.env.CHROME_PATH ||
  (fs.existsSync("/usr/bin/chromium-browser") ? "/usr/bin/chromium-browser" : "/usr/bin/chromium");
test(
  "Metronic and skeleton loader select correctly and support wait/reload on mobile and desktop",
  { skip: !fs.existsSync(browserExecutable) },
  async () => {
    const puppeteer = require("puppeteer-core");
    const layout = fs.readFileSync(path.join(root, "views/themes/default/container.ejs"), "utf8");
    const start = layout.indexOf("<body id=");
    const bodyEnd = layout.indexOf("<!--begin::Main-->", start);
    const loaderStart = layout.indexOf("<!--begin::Page loader-->");
    const loaderEnd = layout.indexOf("<!--end::Page loader-->");
    assert.ok(start > 0 && bodyEnd > start && loaderStart > bodyEnd && loaderEnd > loaderStart);
    // Render the real shared scope setup before the body-only loader fragment.
    const loader =
      layout.slice(0, layout.indexOf("<!DOCTYPE html>")) +
      layout.slice(start, bodyEnd) +
      layout.slice(loaderStart, loaderEnd);
    const script = fs.readFileSync(path.join(root, "public/js/page-loader.js"), "utf8").replace("12_000", "180");
    const server = http.createServer((req, res) => {
      if (req.url?.startsWith("/js/page-loader.js")) {
        res.setHeader("content-type", "text/javascript");
        res.end(script);
        return;
      }
      if (req.url?.startsWith("/css/")) {
        const file = req.url.includes("custom.css") ? "custom.css" : "style.bundle.css";
        res.setHeader("content-type", "text/css");
        res.end(fs.readFileSync(path.join(root, "public/css", file)));
        return;
      }
      if (req.url?.startsWith("/media/logos/")) {
        res.setHeader("content-type", "image/svg+xml");
        res.end(
          '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40"><rect width="100" height="40"/></svg>'
        );
        return;
      }
      const url = new URL(req.url, "http://localhost");
      const mode = url.searchParams.get("mode") || "skeleton";
      const dark = url.searchParams.get("theme") === "dark";
      const lang = url.searchParams.get("lang") || "vi";
      const messages = require("../../locales/" + lang + ".json");
      const t = key => key.split(".").reduce((value, part) => value?.[part], messages) || key;
      const body = ejs.render(
        loader,
        {
          lang,
          t,
          cspNonce: "",
          cspScope: "protected",
          currentPath: "/profile",
          systemData: {
            loggedin: true,
            dataUser: { accountControl: {} },
            render_content: "users/content",
            dynamicConfig: { site_page_loader: mode, site_logo: "/media/logos/logo.svg" }
          },
          siteLayout: {}
        },
        { filename: path.join(root, "views/themes/default/container.ejs") }
      );
      res.setHeader("content-type", "text/html");
      res.end(
        '<!doctype html><html lang="' +
          lang +
          '" data-bs-theme="' +
          (dark ? "dark" : "light") +
          '"><head><meta charset="utf-8">' +
          '<meta name="viewport" content="width=device-width,initial-scale=1">' +
          '<link rel="stylesheet" href="/css/style.bundle.css"><link rel="stylesheet" href="/css/custom.css"></head>' +
          body +
          "</body></html>"
      );
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const browser = await puppeteer.launch({
      executablePath: browserExecutable,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      for (const width of [320, 390, 1280])
        for (const mode of ["metronic", "skeleton"]) {
          const page = await browser.newPage();
          await page.setViewport({ width, height: 780, isMobile: width < 992, hasTouch: width < 992 });
          const errors = [];
          page.on("pageerror", error => errors.push(error.message));
          await page.goto(
            "http://127.0.0.1:" +
              server.address().port +
              "/?mode=" +
              mode +
              "&theme=" +
              (width === 390 ? "dark" : "light"),
            { waitUntil: "load" }
          );
          const shown = await page.evaluate(() => {
            const loader = document.querySelector(".page-loader");
            const spinner = loader.querySelector(".app-loader-metronic");
            const skeleton = loader.querySelector(".app-skeleton-page");
            return {
              spinner: getComputedStyle(spinner).display,
              skeleton: getComputedStyle(skeleton).display,
              mode: document.body.dataset.pageLoaderMode,
              scrollWidth: document.documentElement.scrollWidth,
              width: innerWidth
            };
          });
          assert.equal(shown.mode, mode);
          assert.equal(shown.spinner !== "none", mode === "metronic");
          assert.equal(shown.skeleton !== "none", mode === "skeleton");
          assert.ok(shown.scrollWidth <= shown.width + 1, JSON.stringify(shown));
          await page.waitForSelector("[data-page-loader-error]", { visible: true, timeout: 3500 });
          assert.equal(
            await page.$eval("[data-page-loader-error]", warning => Boolean(warning.closest("[data-nosnippet]"))),
            true
          );
          const buttons = await page.$$eval("[data-page-loader-error] button", els => els.map(e => e.textContent));
          assert.equal(buttons.length, 2);
          assert.ok(
            buttons.some(label => /Chờ thêm|Wait longer/.test(label)),
            JSON.stringify(buttons)
          );
          await page.evaluate(() => document.querySelectorAll("[data-page-loader-error] button")[1].click());
          await page.waitForSelector("[data-page-loader-error]", { hidden: true });
          await page.waitForSelector("[data-page-loader-error]", { visible: true, timeout: 3500 });
          assert.deepEqual(errors, []);
          await page.close();
          console.log("PASS loader", mode, width, "buttons+wait");
        }
    } finally {
      await browser.close();
      await new Promise(resolve => server.close(resolve));
    }
  }
);
