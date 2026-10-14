// Diagnostic route pairs: real securityHeaders + shipped navigator; minimal shell, no account/database.
const assert = require("node:assert/strict"),
  express = require("express"),
  fs = require("fs"),
  puppeteer = require("puppeteer-core");
globalThis.configs = {};
const app = express();
app.use(require("../../middleware/securityHeaders"));
const hits = [];
let docId = 0;
app.get("/js/scripts.js", (req, res) => res.type("js").send(fs.readFileSync("public/js/scripts.js", "utf8")));
app.use((req, res) => {
  const p = req.path,
    ajax = req.get("X-Requested-Page") === "ajax";
  hits.push({ p, ajax });
  const body = '<section data-n1-path="' + p + '"></section>';
  if (ajax && p !== "/") {
    res.type("html").send(body);
    return;
  }
  if (p === "/") {
    res.type("html").send("<!doctype html><html><body>" + body + '<a href="/app" id="n1-next">App</a></body></html>');
    return;
  }
  const scope = res.get("X-App-CSP-Scope");
  res
    .type("html")
    .send(
      '<!doctype html><html><head><meta name="app-csp-scope" content="' +
        scope +
        '"></head><body><div id="kt_app_content_container">' +
        body +
        '</div><script nonce="' +
        req.cspNonce +
        '">window.__n1Document=' +
        ++docId +
        ';window.config={analytics:{enabled:false},site:{theme:"light"}};window.App={t:k=>k,refreshTranslations:async()=>{},confirm:async()=>true};</script><script src="/js/scripts.js"></script></body></html>'
    );
});
(async () => {
  const server = app.listen(0, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  const base = "http://127.0.0.1:" + server.address().port;
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    for (const width of [390, 1280])
      for (const [from, to, expected] of [
        ["/app", "/wallet", "ajax"],
        ["/app", "/profile", "native"],
        ["/profile", "/app", "native"],
        ["/app", "/addons/manage", "native"],
        ["/addons/manage", "/app", "native"],
        ["/addons/manage", "/", "native"],
        ["/", "/app", "native"]
      ]) {
        const page = await browser.newPage();
        await page.setViewport({ width, height: 800 });
        await page.goto(base + from, { waitUntil: "load" });
        const before = await page.evaluate(() => window.__n1Document || 0);
        hits.length = 0;
        if (from === "/") {
          await page.click("#n1-next");
        } else await page.evaluate(p => App.navigate(p), to);
        await page.waitForFunction(
          p => location.pathname === p && document.querySelector("[data-n1-path]")?.dataset.n1Path === p,
          {},
          to
        );
        const after = await page.evaluate(() => window.__n1Document || 0),
          observed = before && before === after ? "ajax" : "native";
        assert.equal(observed, expected);
        console.log(
          JSON.stringify({
            width,
            from,
            to,
            expected,
            observed,
            requests: hits.slice(),
            fixture: "minimal shell + real securityHeaders + shipped scripts.js; standalone structure"
          })
        );
        await page.close();
      }
  } finally {
    await browser.close();
    await new Promise(r => server.close(r));
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
