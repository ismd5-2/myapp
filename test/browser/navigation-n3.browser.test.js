"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const puppeteer = require("puppeteer-core");
const securityHeaders = require("../../middleware/securityHeaders");
const navigation = require("../../services/pageNavigation");
const i18n = require("../../services/i18n");
const root = path.resolve(__dirname, "../..");
const chrome = process.env.CHROME_PATH || "/usr/bin/chromium";
const fixtureScript = [
  '(function(){const root=document.querySelector("[data-route]");if(!root)return;',
  "window.mountRoots.push(root.dataset.route);window.live++;const id=++window.instanceCounter;window.tickMap[id]=0;",
  'const ping=()=>window.pings++;document.addEventListener("n3:ping",ping);',
  'const changed=()=>{};App.socket.on("changed",changed);',
  "const timer=setInterval(()=>{window.ticks++;window.tickMap[id]++;},25);",
  'const scope=App.pageLifecycle();scope.signal.addEventListener("abort",()=>window.aborts++,{once:true});',
  "App.onPageCleanup(()=>{window.cleanupRoots.push(root.dataset.route);window.live--;clearInterval(timer);window.disposedTicks.push({id,value:window.tickMap[id]});",
  'App.socket.off("changed",changed);document.removeEventListener("n3:ping",ping);});})();'
].join("");
function pageHtml(req, route) {
  const title = i18n.translate(req.lang, "mobile.home_title");
  return (
    '<section data-route="' +
    route +
    '"><h1 id="heading">' +
    title +
    "</h1>" +
    '<a href="/wallet?dynamic=1" id="dynamic">wallet</a><div style="height:1100px"></div>' +
    '<div id="anchor">Anchor</div><div style="height:900px"></div>' +
    '<script nonce="' +
    req.cspNonce +
    '">window.inlineRuns=(window.inlineRuns||0)+1;</script>' +
    '<script src="/js/notifications.js"></script>' +
    '<script src="/js/' +
    (req.query.case === "script-slow"
      ? "n3-slow.js"
      : req.query.case === "script-error"
        ? "n3-error.js"
        : req.query.case === "script-timeout"
          ? "n3-hang.js"
          : "n3-fixture.js") +
    "?route=" +
    encodeURIComponent(route) +
    '"></script></section>'
  );
}
function documentHtml(req) {
  const lang = req.query.lang || req.lang,
    theme = req.query.theme || "light";
  const loader = require("ejs").render(
    fs.readFileSync(path.join(root, "views/themes/default/shared/page-loader.ejs"), "utf8"),
    {
      t: key => i18n.translate(lang, key),
      systemData: { dynamicConfig: { site_logo: "" } }
    }
  );
  return (
    '<!doctype html><html lang="' +
    lang +
    '" data-bs-theme="' +
    theme +
    '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="app-layout" content="metronic"><meta name="app-csp-scope" content="protected">' +
    '<title>Initial</title><link rel="stylesheet" href="/css/style.bundle.css"><link rel="stylesheet" href="/css/custom.css"></head>' +
    '<body data-app-authenticated="false" data-page-loader-mode="' +
    (theme === "dark" ? "metronic" : "skeleton") +
    '">' +
    '<header id="kt_app_header" style="height:64px;position:fixed;top:0;left:0;right:0;z-index:200;background:teal">' +
    '<a class="menu-link" href="/wallet">Wallet</a><a class="menu-link" href="/shop">Shop</a></header>' +
    '<aside id="kt_app_sidebar"><a class="menu-link" href="/affiliate">Affiliate</a></aside>' +
    '<div id="kt_app_root"><main id="kt_app_content" style="margin-top:64px"><div id="kt_app_content_container">' +
    pageHtml(req, "/app").replace(/<script\b[\s\S]*?<\/script>/g, "") +
    "</div></main></div>" +
    '<footer data-mobile-bottom-nav style="position:fixed;bottom:0;left:0;right:0;height:60px;background:teal;z-index:200">' +
    '<a data-mobile-tab="home" href="/app">Home</a><a data-mobile-tab="addons" href="/addons">Addons</a></footer>' +
    loader +
    '<script nonce="' +
    req.cspNonce +
    '">window.config={analytics:{enabled:false},site:{theme:"' +
    theme +
    '",name:"QuangIT"}};window.boot=Math.random();window.mountRoots=[];window.cleanupRoots=[];window.live=0;' +
    "window.ticks=0;window.pings=0;window.aborts=0;window.events=[];window.violations=[];window.listeners=new Set();window.instanceCounter=0;window.tickMap={};window.disposedTicks=[];" +
    "window.App={t:k=>window.messages[k]||k,refreshTranslations:async()=>{},confirm:async()=>true,escapeHtml:s=>s," +
    "socket:{on:(event,fn)=>listeners.add(fn),off:(event,fn)=>listeners.delete(fn)}};" +
    "window.messages=" +
    JSON.stringify({
      "frontend.scripts.page_loader_server_slow": i18n.translate(lang, "frontend.scripts.page_loader_server_slow"),
      "frontend.scripts.page_loader_server_slow_detail": i18n.translate(
        lang,
        "frontend.scripts.page_loader_server_slow_detail"
      ),
      "frontend.scripts.page_loader_reload": i18n.translate(lang, "frontend.scripts.page_loader_reload"),
      "frontend.scripts.page_loader_wait_more": i18n.translate(lang, "frontend.scripts.page_loader_wait_more")
    }).replace(/</g, "\\u003c") +
    ";" +
    'addEventListener("app:page-loaded",e=>events.push({url:e.detail.url,title:document.title}));' +
    'document.addEventListener("securitypolicyviolation",e=>violations.push(e.violatedDirective));</script>' +
    '<script defer src="/js/page-loader.js"></script><script defer src="/js/scripts.js"></script><script defer src="/js/mobile-shell.js"></script>' +
    '<script defer src="/js/n3-fixture.js"></script></body></html>'
  );
}
test(
  "N3 actual CSP/contract: viewport/language/theme, history, lifecycle, races and native fallback",
  { skip: !fs.existsSync(chrome), timeout: 180000 },
  async () => {
    const app = express(),
      hits = [],
      timers = new Set();
    app.use(securityHeaders);
    app.use(navigation.middleware);
    app.use((req, res, next) => {
      req.lang = /(?:^|;\s*)language=en(?:;|$)/.test(req.headers.cookie || "") ? "en" : "vi";
      if (req.query.lang) req.lang = req.query.lang;
      next();
    });
    app.use((req, res, next) => {
      hits.push({
        url: req.originalUrl,
        ajax: req.get("X-Requested-Page") === "ajax",
        layout: req.get("X-App-From-Layout"),
        scope: req.get("X-App-From-Scope")
      });
      next();
    });
    app.get("/js/page-loader.js", (_req, res) => res.sendFile(path.join(root, "public/js/page-loader.js")));
    app.get("/js/scripts.js", (req, res) =>
      res.type("js").send(fs.readFileSync(path.join(root, "public/js/scripts.js")))
    );
    app.get("/js/mobile-shell.js", (req, res) =>
      res.type("js").send(fs.readFileSync(path.join(root, "public/js/mobile-shell.js")))
    );
    app.get("/js/notifications.js", (req, res) => res.type("js").send("window.duplicateShell=true;"));
    app.get("/js/n3-fixture.js", (req, res) => res.type("js").send(fixtureScript));
    app.get("/js/n3-error.js", (req, res) => res.status(404).end());
    app.get("/js/n3-hang.js", () => {});
    app.get("/js/n3-slow.js", (req, res) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        res.type("js").send(fixtureScript);
      }, 400);
      timers.add(timer);
    });
    app.use("/css", express.static(path.join(root, "public/css")));
    app.get("/auth/login", (req, res) => res.type("html").send('<!doctype html><h1 id="native">Auth</h1>'));
    app.get(["/app", "/wallet", "/shop", "/affiliate", "/profile", "/profile/n3-scope"], (req, res) => {
      const ajax = req.get("X-Requested-Page") === "ajax",
        scenario = req.query.case;
      if (!ajax && (scenario || req.path === "/profile/n3-scope"))
        return res.type("html").send('<!doctype html><h1 id="native">Native</h1>');
      if (!ajax) {
        res.setHeader("Set-Cookie", "language=" + req.lang + "; Path=/; SameSite=Lax");
        return res.type("html").send(documentHtml(req));
      }
      if (scenario === "redirect") return res.redirect("/auth/login");
      if (scenario === "network") return req.socket.destroy();
      if (scenario === "hang") return;
      if (/^(401|403|404|500|503)$/.test(scenario || ""))
        return res.status(Number(scenario)).json({ message: "Guarded" });
      const send = () => {
        if (
          scenario &&
          ["missing", "version", "mode", "layout", "target", "scope", "json", "attachment", "full"].includes(scenario)
        ) {
          res.set({
            "X-App-Page-Version": "1",
            "X-App-Page-Mode": "fragment",
            "X-App-Layout": "metronic",
            "X-App-CSP-Scope": "protected",
            "X-App-Fragment-Target": "#kt_app_content_container"
          });
          if (scenario === "missing") res.removeHeader("X-App-Page-Version");
          if (scenario === "version") res.set("X-App-Page-Version", "99");
          if (scenario === "mode") res.set("X-App-Page-Mode", "document");
          if (scenario === "layout") res.set("X-App-Layout", "standalone");
          if (scenario === "target") res.set("X-App-Fragment-Target", "#wrong");
          if (scenario === "scope") res.set("X-App-CSP-Scope", "profile");
          if (scenario === "attachment") res.set("Content-Disposition", "attachment; filename=page.html");
          return res
            .type(scenario === "json" ? "json" : "html")
            .send(scenario === "full" ? "<!--prefix--><!doctype html><html>Full</html>" : pageHtml(req, req.path));
        }
        const partial = navigation.fragment(req, res);
        navigation.sendHtml(req, res, partial ? pageHtml(req, req.path) : documentHtml(req), {
          partial,
          title: i18n.translate(req.lang, "mobile.home_title")
        });
      };
      if (scenario === "slow") {
        const timer = setTimeout(() => {
          timers.delete(timer);
          send();
        }, 350);
        timers.add(timer);
      } else send();
    });
    const server = await new Promise(resolve => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const origin = "http://127.0.0.1:" + server.address().port;
    const browser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const ready = async (page, route) =>
      page.waitForFunction(
        route =>
          document.querySelector("[data-route]")?.dataset.route === route &&
          window.live === 1 &&
          !document.querySelector(".page-loader").classList.contains("show"),
        {},
        route
      );
    try {
      for (const width of [320, 390, 1280])
        for (const lang of ["vi", "en"])
          for (const theme of ["light", "dark"]) {
            const page = await browser.newPage(),
              errors = [];
            page.on("pageerror", e => errors.push(e.message));
            await page.setViewport({ width, height: 800, deviceScaleFactor: 1 });
            await page.goto(origin + "/app?lang=" + lang + "&theme=" + theme, { waitUntil: "load" });
            await ready(page, "/app");
            const boot = await page.evaluate(() => window.boot);
            // Dynamic links use the existing delegated listener.
            await page.evaluate(() => {
              const a = document.createElement("a");
              a.id = "late-link";
              a.href = "/wallet?keep=1#anchor";
              a.textContent = "Late";
              document.querySelector("#kt_app_content_container").prepend(a);
            });
            await page.click("#late-link");
            await ready(page, "/wallet");
            assert.equal(await page.evaluate(() => location.search), "?keep=1");
            assert.equal(await page.evaluate(() => location.hash), "#anchor");
            assert.equal(await page.evaluate(() => document.activeElement.id), "anchor");
            assert.equal(await page.title(), i18n.translate(lang, "mobile.home_title"));
            await page.evaluate(() => window.scrollTo(0, 600));
            await page.waitForFunction(() => Math.abs(history.state?.appNavigation?.scroll?.[1] - 600) < 2);
            await page.evaluate(() => App.navigate("/shop"));
            await ready(page, "/shop");
            assert.equal(
              await page.evaluate(() =>
                document.querySelector('#kt_app_header a[href="/shop"]').getAttribute("aria-current")
              ),
              "page"
            );
            await page.evaluate(() => history.back());
            await ready(page, "/wallet");
            assert.equal(await page.evaluate(() => location.search), "?keep=1");
            assert.ok(Math.abs((await page.evaluate(() => scrollY)) - 600) < 3);
            await page.evaluate(() => history.forward());
            await ready(page, "/shop");
            const length = await page.evaluate(() => history.length);
            await page.evaluate(() => App.navigate("/affiliate", { replace: true }));
            await ready(page, "/affiliate");
            assert.equal(await page.evaluate(() => history.length), length);
            const before = hits.filter(h => h.url === "/wallet?dup=1" && h.ajax).length;
            await page.evaluate(() => Promise.all([App.navigate("/wallet?dup=1"), App.navigate("/wallet?dup=1")]));
            await ready(page, "/wallet");
            assert.equal(hits.filter(h => h.url === "/wallet?dup=1" && h.ajax).length - before, 1);
            const ajaxCount = hits.filter(h => h.ajax).length;
            await page.evaluate(() => App.navigate("/wallet?dup=1#anchor"));
            assert.equal(hits.filter(h => h.ajax).length, ajaxCount);
            await page.evaluate(() => {
              App.navigate("/shop?case=slow");
              setTimeout(() => App.navigate("/affiliate?latest=1"), 30);
            });
            await ready(page, "/affiliate");
            await page.evaluate(() => new Promise(r => setTimeout(r, 400)));
            assert.equal(await page.evaluate(() => document.querySelector("[data-route]").dataset.route), "/affiliate");
            // An already inserted slow external script must never run against the new DOM.
            await page.evaluate(() => {
              App.navigate("/wallet?case=script-slow");
            });
            await page.waitForFunction(() => document.querySelector('script[src*="n3-slow.js"]'));
            await page.evaluate(() => App.navigate("/shop?latest=script"));
            await ready(page, "/shop");
            assert.equal(await page.evaluate(() => window.events.some(e => e.url.includes("script-slow"))), false);
            await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
            const life = await page.evaluate(() => {
              document.dispatchEvent(new Event("n3:ping"));
              return {
                timersStopped: disposedTicks.every(t => tickMap[t.id] === t.value),
                live,
                listeners: listeners.size,
                pings,
                aborts,
                inlineRuns,
                boot,
                duplicate: window.duplicateShell,
                violations,
                overflow: document.documentElement.scrollWidth > innerWidth + 1,
                titleAtEvent: events.at(-1).title,
                focus: document.activeElement.id
              };
            });
            assert.equal(life.timersStopped, true);
            assert.equal(life.live, 1);
            assert.equal(life.listeners, 1);
            assert.equal(life.pings, 1);
            assert.ok(life.aborts >= 5);
            assert.ok(life.inlineRuns >= 5);
            assert.equal(life.boot, boot);
            assert.equal(life.duplicate, undefined);
            assert.deepEqual(life.violations, []);
            assert.equal(life.overflow, false);
            assert.equal(life.titleAtEvent, i18n.translate(lang, "mobile.home_title"));
            assert.equal(life.focus, "heading");
            assert.deepEqual(errors, []);
            console.log(
              JSON.stringify({
                status: "PASS",
                width,
                lang,
                theme,
                mode: theme === "dark" ? "metronic" : "skeleton",
                live: life.live,
                scope: "protected"
              })
            );
            await page.close();
          }
      const page = await browser.newPage();
      await page.setViewport({ width: 390, height: 800 });
      await page.goto(origin + "/app?lang=vi", { waitUntil: "load" });
      await ready(page, "/app");
      const clickPolicy = await page.evaluate(() => {
        const result = [];
        document.addEventListener("click", event => {
          if (event.target.id !== "n3-policy") return;
          result.push(event.defaultPrevented);
          event.preventDefault(); // Avoid opening external tabs/downloads in this fixture.
        });
        for (const sample of [
          { ctrlKey: true },
          { metaKey: true },
          { altKey: true },
          { shiftKey: true },
          { button: 1 },
          { target: "_blank" },
          { download: "" },
          { "data-native-navigation": "" },
          { "data-no-ajax": "" },
          { "data-bs-toggle": "dropdown" },
          { "data-kt-menu-trigger": "click" },
          { href: "https://example.org/" },
          { href: "/api/data" },
          { href: "/r/code" },
          { href: "#anchor" }
        ]) {
          const a = document.createElement("a");
          a.id = "n3-policy";
          a.href = sample.href || "/wallet";
          a.textContent = "Policy";
          for (const key of [
            "target",
            "download",
            "data-native-navigation",
            "data-no-ajax",
            "data-bs-toggle",
            "data-kt-menu-trigger"
          ])
            if (Object.hasOwn(sample, key)) a.setAttribute(key, sample[key]);
          document.body.append(a);
          a.dispatchEvent(
            new MouseEvent("click", {
              bubbles: true,
              cancelable: true,
              button: sample.button || 0,
              ctrlKey: Boolean(sample.ctrlKey),
              metaKey: Boolean(sample.metaKey),
              altKey: Boolean(sample.altKey),
              shiftKey: Boolean(sample.shiftKey)
            })
          );
          a.remove();
        }
        return result;
      });
      assert.equal(clickPolicy.length, 15);
      assert.ok(clickPolicy.every(prevented => prevented === false));
      // The mobile /profile shell now shares the protected scope and may hydrate in place.
      const profileBoot = await page.evaluate(() => window.boot);
      await page.evaluate(() => App.navigate("/profile"));
      await ready(page, "/profile");
      assert.equal(await page.evaluate(() => window.boot), profileBoot);
      assert.ok(hits.some(h => h.ajax && h.url === "/profile"));
      // Invalid response metadata, auth/server errors, cross-scope, redirects and fetch failures remain native.
      for (const scenario of [
        "missing",
        "version",
        "mode",
        "layout",
        "target",
        "scope",
        "json",
        "attachment",
        "full",
        "401",
        "403",
        "404",
        "500",
        "503",
        "redirect",
        "network",
        "script-error",
        "script-timeout",
        "profile"
      ]) {
        await page.goto(origin + "/app?lang=vi", { waitUntil: "load" });
        await ready(page, "/app");
        if (scenario === "script-timeout")
          await page.evaluate(() => {
            const original = window.setTimeout;
            window.setTimeout = (fn, ms, ...args) => original(fn, ms === 12000 ? 180 : ms, ...args);
          });
        const destination = scenario === "profile" ? "/profile/n3-scope" : "/wallet?case=" + scenario;
        await page.evaluate(destination => {
          App.navigate(destination);
        }, destination);
        await page.waitForSelector("#native");
        assert.ok(
          hits.some(h => !h.ajax && (scenario === "redirect" ? h.url === "/auth/login" : h.url === destination))
        );
        console.log(JSON.stringify({ status: "PASS", native: scenario }));
      }
      await page.goto(origin + "/app?lang=vi", { waitUntil: "load" });
      await ready(page, "/app");
      const nativeReplaceLength = await page.evaluate(() => history.length);
      await page.evaluate(() => {
        App.navigate("/wallet?case=layout", { replace: true });
      });
      await page.waitForSelector("#native");
      assert.equal(await page.evaluate(() => history.length), nativeReplaceLength);
      // Simulate the existing 12-second warning clock, leaving the shipping source untouched.
      for (const lang of ["vi", "en"]) {
        await page.goto(origin + "/app?lang=" + lang, { waitUntil: "load" });
        await ready(page, "/app");
        await page.evaluate(() => {
          const original = window.setTimeout;
          window.setTimeout = (fn, ms, ...args) => original(fn, ms === 12000 ? 180 : ms, ...args);
          App.navigate("/wallet?case=hang");
        });
        await page.waitForSelector("[data-page-loader-error]", { visible: true, timeout: 3000 });
        const buttons = await page.$$eval("[data-page-loader-error] button", nodes => nodes.map(n => n.textContent));
        assert.ok(buttons.includes(i18n.translate(lang, "frontend.scripts.page_loader_wait_more")));
        await page.click("[data-page-loader-error] button:last-child");
        await page.waitForSelector("[data-page-loader-error]", { visible: true, timeout: 3000 });
        await page.evaluate(() => App.navigate("/shop?after=hang"));
        await ready(page, "/shop");
        await page.waitForSelector("[data-page-loader-error]", { hidden: true });
      }
      const negotiated = hits.filter(h => h.ajax);
      assert.ok(negotiated.length > 50);
      assert.ok(negotiated.every(h => h.layout === "metronic" && h.scope === "protected"));
      await page.close();
    } finally {
      await browser.close();
      for (const timer of timers) clearTimeout(timer);
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }
);
