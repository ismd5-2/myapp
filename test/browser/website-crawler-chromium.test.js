const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const puppeteer = require("puppeteer-core");
const { crawlChromium, limitFor } = require("../../examples/addons/website-crawler/chromium");
const { normalize, LIMITS } = require("../../examples/addons/website-crawler/crawler");
const { connect } = require("../../examples/addons/website-crawler/chromium-transport");
const { requestOnce } = require("../../examples/addons/website-crawler/http");

const libraries = {
  htmlparser2: require("htmlparser2"),
  domSerializer: require("dom-serializer"),
  postcssValueParser: require("postcss-value-parser"),
  yazl: require("yazl")
};

test(
  "isolated Chromium crawls SPA, lazy resources and same-origin redirects",
  {
    timeout: 60000,
    skip: !process.env.CRAWLER_TEST_SOCKET && !process.env.CRAWLER_TEST_BROWSER
  },
  async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "crawler-browser-"));
    const upstream = [];
    const server = http.createServer((req, res) => {
      upstream.push([req.method, req.url]);
      const html = body => res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
      if (req.url === "/robots.txt") return res.end("User-agent: *\nDisallow: /denied\n");
      if (req.url === "/start") return res.writeHead(302, { Location: "/" }).end();
      if (req.url === "/")
        return html(`<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head><body>
      <main id="main"></main><a href="/next#saved">Next</a><div style="height:3200px"></div><img src="/lazy.png" loading="lazy">
      <script type="module" src="/app.js"></script></body></html>`);
      if (req.url === "/app.js")
        return res.writeHead(200, { "Content-Type": "application/javascript" }).end(`
      const data = await (await fetch("/api?q=private-marker")).json();
      document.querySelector("#main").textContent = data.title;
      void import("/chunk.js");
      void fetch("/mutate", {method:"POST"}).catch(() => {});
      void fetch("/denied").catch(() => {});
      void fetch("/outside").catch(() => {});
      void fetch("http://localhost/blocked").catch(() => {});
    `);
      if (req.url === "/chunk.js")
        return res.writeHead(200, { "Content-Type": "application/javascript" }).end("export const example = true;");
      if (req.url === "/api?q=private-marker")
        return res
          .writeHead(200, { "Content-Type": "application/json" })
          .end('{"title":"Nội dung SPA","other":"API-RAW-MARKER"}');
      if (req.url === "/style.css")
        return res.writeHead(200, { "Content-Type": "text/css" }).end("body{background-image:url('/background.png')}");
      if (["/lazy.png", "/background.png"].includes(req.url))
        return res
          .writeHead(200, { "Content-Type": "image/png" })
          .end(
            Buffer.from(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/fYQAAAAASUVORK5CYII=",
              "base64"
            )
          );
      if (req.url === "/outside") return res.writeHead(302, { Location: "http://localhost/blocked" }).end();
      if (req.url === "/next")
        return html('<!doctype html><html><head></head><body><p id="saved">Second page</p></body></html>');
      res.writeHead(404).end();
    });
    t.after(async () => {
      server.close();
      await fs.rm(root, { recursive: true, force: true });
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const url = "http://crawler-fixture.test/start";
    const controller = new AbortController();
    const browserConnection = async signal => {
      if (process.env.CRAWLER_TEST_SOCKET)
        return connect(puppeteer, { local: true, socket: process.env.CRAWLER_TEST_SOCKET }, signal);
      const browser = await puppeteer.launch({
        executablePath: process.env.CRAWLER_TEST_BROWSER,
        pipe: true,
        headless: true
      });
      const child = browser.process();
      t.after(() => child?.kill());
      return browser;
    };
    const result = await crawlChromium(normalize({ url, engine: "chromium" }, limitFor(LIMITS)), root, {
      signal: controller.signal,
      check: async () => {},
      progress: async () => {},
      limits: { ...LIMITS, depth: 10 },
      libraries,
      connect: browserConnection,
      transport: async (target, options) => {
        assert.equal(target.hostname, "crawler-fixture.test");
        const local = new URL(target.pathname + target.search, "http://127.0.0.1:" + server.address().port);
        return {
          ...(await requestOnce(local, options, async () => ({ address: "127.0.0.1", family: 4 }))),
          url: target.href
        };
      }
    });
    assert.equal(result.archive, true, JSON.stringify(result));
    assert.equal(result.pages, 2, JSON.stringify(result));
    assert.equal(result.status, "partial");
    assert.equal(
      upstream.some(([, url]) => ["/denied", "/mutate", "/blocked"].includes(url)),
      false
    );
    assert.ok(
      upstream.some(([, url]) => url === "/lazy.png"),
      JSON.stringify(upstream)
    );
    const page = await fs.readFile(path.join(root, "site/index.html"), "utf8");
    assert.match(page, /Nội dung SPA/);
    assert.match(page, /next\/index.html#saved/);
    assert.doesNotMatch(page, /<script|http:\/\/localhost|API-RAW-MARKER/);
    assert.match(await fs.readFile(path.join(root, "site/style.css"), "utf8"), /url\(['"]?background\.png/);
    await fs.access(path.join(root, "raw/chunk.js"));
    const manifest = await fs.readFile(path.join(root, "manifest.json"), "utf8");
    assert.doesNotMatch(manifest, /private-marker|API-RAW-MARKER/);
    const parsed = JSON.parse(manifest);
    assert.ok(parsed.api);
    assert.ok(parsed.issues.origin_changed);
    assert.ok(parsed.issues.robots_denied);

    if (process.env.CRAWLER_TEST_SOCKET) await delay(500);
    const offline = await browserConnection(controller.signal);
    try {
      const viewer = await offline.newPage();
      const external = [];
      await viewer.setRequestInterception(true);
      viewer.on("request", async request => {
        const target = new URL(request.url());
        if (target.origin !== "http://archive.test") {
          external.push(target.origin);
          return request.abort();
        }
        const file = path.join(root, "site", target.pathname);
        const type = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".png": "image/png" }[
          path.extname(file)
        ];
        const content = await fs.readFile(file).catch(() => null);
        await request.respond({ status: content ? 200 : 404, contentType: type, body: content || "" });
      });
      await viewer.goto("http://archive.test/index.html");
      assert.equal(await viewer.$eval("main", node => node.textContent), "Nội dung SPA");
      const background = await viewer.$eval("body", node => getComputedStyle(node).backgroundImage);
      assert.match(background, /http:\/\/archive\.test\/background\.png/);
      await Promise.all([viewer.waitForNavigation(), viewer.click("a")]);
      assert.equal(await viewer.$eval("#saved", node => node.textContent), "Second page");
      assert.deepEqual(external, []);
    } finally {
      offline.disconnect();
    }
  }
);
