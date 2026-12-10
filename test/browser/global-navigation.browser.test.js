"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const pathModule = require("node:path");
const path = pathModule;
const test = require("node:test");
const http = require("node:http");
const puppeteer = require("puppeteer-core");
const source = fs.readFileSync(path.join(__dirname, "../../public/js/scripts.js"));
let hit = [];
const html = page =>
  '<section data-route="' +
  page +
  '"><h2>' +
  page +
  '</h2><a href="/wallet" id="walletLink">wallet</a><a href="/app" id="appLink">app</a><a href="/slow" id="slowLink">slow</a><a href="/auth/login" id="loginLink">login</a><a href="#target" id="anchor">anchor</a><a href="/wallet" id="nativeLink" data-native-navigation>native</a><div id="target">Target</div></section>';
const base =
  '<!doctype html><html><head><meta name="app-layout" content="metronic"><meta name="app-csp-scope" content="protected"><title>Home</title><link rel="stylesheet" href="/css/custom.css"></head><body data-app-authenticated="false">' +
  '<header id="test-nav" style="position:fixed;top:0;left:0;right:0;height:64px;z-index:200;background:teal">Header</header>' +
  '<main id="kt_app_content" style="margin-top:64px"><div id="kt_app_content_container">' +
  html("home") +
  "</div></main>" +
  '<footer data-mobile-bottom-nav style="position:fixed;bottom:0;height:60px;left:0;right:0;background:teal;z-index:200">Footer</footer>' +
  '<div class="page-loader" style="display:none"><div class="app-skeleton-page"><div class="app-skeleton-header"></div><div class="app-skeleton-shell"><div class="app-skeleton-sidebar"></div><div class="app-skeleton-main"></div></div></div></div>' +
  '<script>window.config={analytics:{enabled:false},site:{theme:"light",name:"QuangIT"}};window.App={t:k=>k,refreshTranslations:async()=>{},confirm:async()=>true,escapeHtml:s=>s};</script><script src="/js/scripts.js"></script></body></html>';
const server = http.createServer((req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  const ajax = req.headers["x-requested-page"] === "ajax";
  hit.push({ path, ajax });
  if (ajax && !path.startsWith("/api/") && !path.startsWith("/auth/") && !path.startsWith("/download/")) {
    for (const [key, value] of Object.entries({
      "X-App-Page-Version": "2",
      "X-App-Page-Mode": "fragment",
      "X-App-Layout": "metronic",
      "X-App-CSP-Scope": "protected",
      "X-App-Fragment-Target": "#kt_app_content_container"
    }))
      res.setHeader(key, value);
  }
  if (path === "/css/custom.css") {
    res.setHeader("content-type", "text/css");
    res.end(fs.readFileSync(pathModule.join(__dirname, "../../public/css/custom.css")));
    return;
  }
  if (path === "/js/scripts.js") {
    res.setHeader("content-type", "application/javascript");
    res.end(source);
    return;
  }
  if (path === "/js/support.js") {
    res.setHeader("content-type", "application/javascript");
    res.end(fs.readFileSync(pathModule.join(__dirname, "../../public/js/support.js")));
    return;
  }
  if (path === "/support/access") {
    res.setHeader("content-type", "text/html");
    res.end(
      base
        .replace(
          html("home"),
          '<section data-support-root data-support-mode="guest"><div data-support-content></div></section>'
        )
        .replace(
          "</body>",
          '<script>window.AuthCaptcha={settingsFrom:()=>({}),mount:()=>({configure(){},dispose(){}})};</script><script src="/js/support.js"></script></body>'
        )
    );
    return;
  }
  if (path === "/api/support/guest/session") {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end('{"status":false}');
    return;
  }
  if (path === "/auth/login") {
    res.setHeader("content-type", "text/html");
    res.end('<h1 id="loginNative">Login full document</h1>');
    return;
  }
  if (path === "/api/test") {
    res.setHeader("content-type", "application/json");
    res.end('{"ok":true}');
    return;
  }
  if (path === "/download/file.zip") {
    res.setHeader("content-type", "application/zip");
    res.end("zip");
    return;
  }
  if (path === "/slow" && ajax) {
    setTimeout(() => {
      res.setHeader("content-type", "text/html");
      res.end(html("slow"));
    }, 350);
    return;
  }
  if (ajax) {
    res.setHeader("content-type", "text/html");
    res.setHeader("x-app-page-title", encodeURIComponent("Trang mới " + path));
    res.end(html(path));
    return;
  }
  res.setHeader("content-type", "text/html");
  res.end(base);
});
const browserExecutable =
  process.env.CHROME_PATH ||
  (fs.existsSync("/usr/bin/chromium-browser") ? "/usr/bin/chromium-browser" : "/usr/bin/chromium");
test(
  "same-domain routes use loadPage and preserve history, auth fallback and race safety",
  { skip: !fs.existsSync(browserExecutable) },
  async () => {
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    const browser = await puppeteer.launch({
      executablePath: browserExecutable,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      for (const width of [390, 1280]) {
        hit = [];
        const page = await browser.newPage();
        await page.setViewport({ width, height: 800, deviceScaleFactor: 1 });
        const errors = [];
        page.on("pageerror", e => errors.push(e.message));
        await page.goto("http://127.0.0.1:" + server.address().port + "/", { waitUntil: "networkidle0" });
        assert.equal(await page.evaluate(() => typeof App.loadPage), "function");
        assert.equal(await page.evaluate(() => typeof App.navigate), "function");
        const policy = await page.evaluate(() => ({
          wallet: App.canLoadPage("/wallet"),
          admin: App.canLoadPage("/admin?tab=users"),
          external: App.canLoadPage("https://example.org/test"),
          api: App.canLoadPage("/api/test"),
          auth: App.canLoadPage("/auth/login"),
          lang: App.canLoadPage("/change-language?lang=en"),
          download: App.canLoadPage("/download/file.zip"),
          css: App.canLoadPage("/css/test.css"),
          share: App.canLoadPage("/share/url/demo")
        }));
        assert.deepEqual(policy, {
          wallet: true,
          admin: true,
          external: false,
          api: false,
          auth: false,
          lang: false,
          download: false,
          css: false,
          share: false
        });
        await page.click("#walletLink");
        await page.waitForFunction(
          () => location.pathname === "/wallet" && document.querySelector('[data-route="/wallet"]')
        );
        assert.equal(await page.title(), "Trang mới /wallet");
        const walletLoads = hit.filter(x => x.path === "/wallet" && x.ajax).length;
        assert.equal(walletLoads, 1);
        await page.evaluate(() => App.navigate("/admin?tab=users#target"));
        await page.waitForFunction(
          () => location.pathname === "/admin" && document.querySelector('[data-route="/admin"]')
        );
        assert.equal(await page.evaluate(() => location.search), "?tab=users");
        assert.equal(await page.evaluate(() => location.hash), "#target");
        // Hash navigation must not fetch another page; incidental favicon/assets are independent.
        const beforeAnchor = hit.filter(x => x.ajax).length;
        await page.evaluate(() => App.navigate("/admin?tab=users#different"));
        assert.equal(hit.filter(x => x.ajax).length, beforeAnchor);
        await page.goBack({ waitUntil: "domcontentloaded" }).catch(() => {});
        await page.waitForFunction(() => location.hash === "#target");
        await page.goBack({ waitUntil: "domcontentloaded" }).catch(() => {});
        await page.waitForFunction(
          () => location.pathname === "/wallet" && document.querySelector('[data-route="/wallet"]')
        );
        // A delayed AJAX route must not overlay the fixed header or mobile footer.
        const loadingView = await page.evaluate(async () => {
          App.navigate("/slow").catch(() => {});
          await new Promise(resolve => setTimeout(resolve, 190));
          const loader = document.querySelector(".page-loader");
          const box = loader.getBoundingClientRect();
          const header = document.querySelector("#test-nav").getBoundingClientRect();
          const footer = document.querySelector("[data-mobile-bottom-nav]").getBoundingClientRect();
          return {
            shown: loader.classList.contains("show"),
            partial: loader.classList.contains("app-route-loader"),
            top: box.top,
            bottom: box.bottom,
            headerBottom: header.bottom,
            footerTop: footer.top
          };
        });
        assert.equal(loadingView.shown, true, JSON.stringify(loadingView));
        assert.equal(loadingView.partial, true, JSON.stringify(loadingView));
        assert.ok(loadingView.top >= loadingView.headerBottom, JSON.stringify(loadingView));
        assert.ok(loadingView.bottom <= loadingView.footerTop + 1, JSON.stringify(loadingView));
        await page.waitForFunction(() => document.querySelector('[data-route="slow"]'));
        await page.waitForFunction(
          () => !document.querySelector(".page-loader").classList.contains("app-route-loader")
        );
        await page.evaluate(() => {
          App.navigate("/slow").catch(() => {});
          setTimeout(() => App.navigate("/app").catch(() => {}), 50);
        });
        await page.waitForFunction(() => location.pathname === "/app" && document.querySelector('[data-route="/app"]'));
        await new Promise(r => setTimeout(r, 500));
        assert.equal(await page.evaluate(() => document.querySelector("[data-route]").dataset.route), "/app");
        const native = await page.evaluate(() => App.canLoadPage("/auth/login"));
        assert.equal(native, false);
        await page.click("#loginLink");
        await page.waitForSelector("#loginNative");
        await page.goto("http://127.0.0.1:" + server.address().port + "/support/access");
        await page.waitForSelector("[data-support-content] input[type=email]");
        await page.evaluate(() => {
          location.hash = "token=" + "a".repeat(43);
        });
        await page.waitForFunction(
          () =>
            document.querySelector("[data-support-content] button[type=submit]")?.textContent === "support.verify_link"
        );
        assert.equal(new URL(page.url()).hash, "");
        assert.equal(hit.filter(x => x.path === "/support/access").length, 1);
        assert.deepEqual(errors, [], JSON.stringify(errors));
        console.log(
          JSON.stringify({
            status: "PASS",
            width,
            policy,
            ajaxVisits: hit.filter(x => x.ajax).map(x => x.path),
            lastUrl: page.url(),
            title: "titles updated, history and redirects working"
          })
        );
        await page.close();
      }
    } finally {
      await browser.close();
      await new Promise(r => server.close(r));
    }
  }
);
