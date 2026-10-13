const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const yauzl = require("yauzl");
const {
  normalize,
  filename,
  availableFilename,
  LIMITS,
  crawl: crawlEngine
} = require("../../examples/addons/website-crawler/crawler");
const {
  client,
  publicIp,
  safeUrl,
  headers,
  CookieJar,
  resolvePublic
} = require("../../examples/addons/website-crawler/http");
const { transform: transformEngine, robotsAllowed } = require("../../examples/addons/website-crawler/transform");

test("crawler validation rejects request smuggling, private address forms and off-origin login", async () => {
  for (const ip of [
    "127.0.0.1",
    "10.1.2.3",
    "100.64.1.1",
    "169.254.169.254",
    "192.0.0.8",
    "198.18.0.1",
    "224.0.0.1",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "fc00::1",
    "fe80::1",
    "2001:db8::1",
    "2002:7f00:1::1",
    "3fff::1"
  ])
    assert.equal(publicIp(ip), false, ip);
  assert.equal(publicIp("8.8.8.8"), true);
  assert.equal(publicIp("2001:4860:4860::8888"), true);
  for (const target of ["http://127.1", "http://2130706433", "http://0x7f000001", "http://[::ffff:127.0.0.1]"])
    await assert.rejects(resolvePublic(safeUrl(target).hostname), /private_target/);
  assert.throws(() => safeUrl("file:///etc/passwd"));
  assert.throws(() => safeUrl("https://user:pass@example.com"));
  for (const value of [{ host: "evil" }, { "x-test": "bad\r\nHost: evil" }, { "content-length": "8" }])
    assert.throws(() => headers(value));
  assert.throws(() => normalize({ url: "https://example.com", login: { url: "https://other.com" } }));
  assert.throws(() => normalize({ url: "https://example.com", maxPages: 101 }));
  assert.throws(() => normalize({ url: "https://example.com", maxDepth: -1 }));
});
test("cookie jar honors origin caller scope, secure, paths, replacement and expiration", () => {
  const jar = new CookieJar("session=old; manual=ok");
  const url = new URL("https://example.com/login");
  jar.receive(
    ["session=new; Path=/; Secure", "scoped=yes; Path=/app", "bad=no; Domain=evil.com", "deleted=x; Max-Age=0; Path=/"],
    url
  );
  assert.equal(jar.header(new URL("https://example.com/apple")), "manual=ok; session=new");
  assert.match(jar.header(new URL("https://example.com/app/a")), /scoped=yes/);
  assert.doesNotMatch(jar.header(new URL("http://example.com/app")), /session=new/);
  jar.receive(["session=; Max-Age=0; Path=/"], url);
  assert.doesNotMatch(jar.header(url), /session=/);
});
test("HTML/CSS/JS extraction and downloaded-only rewrite preserve source and fragments", async () => {
  const html =
    '<html><head><base href="/sub/"><link rel="stylesheet" href="a.css" integrity="abc"></head><body><a href="next?q=1&amp;x=2#part">Next</a><img srcset="one.png 1x, two.png 2x"><style>.a{background:url(\"bg.png\")}</style><script type="module">import "./app.js";</script></body></html>';
  const found = await transform(html, "page", "https://example.com/", "index.html");
  assert.ok(found.refs.some(x => x.url === "https://example.com/sub/next?q=1&x=2" && x.kind === "page"));
  assert.ok(found.refs.some(x => x.url === "https://example.com/sub/app.js"));
  const mapping = new Map([
    ["https://example.com/sub/a.css", "assets/style.css"],
    ["https://example.com/sub/next?q=1&x=2", "pages/next.html"]
  ]);
  const result = (await transform(html, "page", "https://example.com/", "index.html", mapping)).text;
  assert.match(result, /href="pages\/next.html#part"/);
  assert.doesNotMatch(result, /integrity=/);
  assert.doesNotMatch(result, /<base href/);
  assert.match(result, /https:\/\/example.com\/sub\/one.png/);
  const css = await transform(
    '@import "nested.css";a{background:url(img.png)}',
    "css",
    "https://example.com/a.css",
    "assets/a.css"
  );
  assert.equal(css.refs.length, 2);
  const js = await transform(
    'import x from "./x.js"; const a=import("./y.js"); import z from "bare";',
    "js",
    "https://example.com/app.js",
    "assets/app.js",
    new Map([
      ["https://example.com/x.js", "assets/x.js"],
      ["https://example.com/y.js", "assets/y.js"]
    ])
  );
  assert.match(js.text, /from "\.\/x.js"/);
  assert.match(js.text, /import\("\.\/y.js"\)/);
  assert.match(js.text, /from "bare"/);
  assert.equal(
    robotsAllowed("User-agent: *\nDisallow: /private\nAllow: /private/public", "https://example.com/private/a"),
    false
  );
  assert.equal(
    robotsAllowed("User-agent: *\nDisallow: /private\nAllow: /private/public", "https://example.com/private/public/a"),
    true
  );
});

async function fixture(action) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const data of req) body += data;
    seen.push({ url: req.url, method: req.method, headers: req.headers, body });
    const send = (type, text, status = 200) => {
      res.statusCode = status;
      res.setHeader("content-type", type);
      res.end(text);
    };
    if (req.url === "/login") {
      res.setHeader("set-cookie", "session=ok; Path=/");
      return send("text/html", "logged in");
    }
    if (req.url === "/robots.txt") return send("text/plain", "User-agent: *\nDisallow: /private");
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "http://cdn.test:" + server.address().port + "/foreign" });
      return res.end();
    }
    if (req.url === "/foreign") return send("text/plain", "foreign");
    if (req.url === "/large") return send("text/plain", "x".repeat(10000));
    if (req.url === "/") {
      if (req.headers.authorization !== "Bearer secret" || !req.headers.cookie?.includes("session=ok"))
        return send("text/html", "login required", 401);
      return send(
        "text/html",
        '<html><a href="/child">Child</a><a href="/private">Private</a><a href="/logout">Logout</a><a href="http://other.test/">Outside</a><link rel="stylesheet" href="/a.css"><script type="module" src="/app.js"></script><img src="http://cdn.test:' +
          server.address().port +
          '/img.png"></html>'
      );
    }
    if (req.url === "/child") return send("text/html", '<html><a href="/">Root</a><a href="/deep">Deep</a></html>');
    if (req.url === "/deep") return send("text/html", "<html>deep</html>");
    if (req.url === "/a.css") return send("text/css", '@import "/nested.css"; a{background:url(/bg.png)}');
    if (req.url === "/nested.css") return send("text/css", "body{color:red}");
    if (req.url === "/app.js") return send("application/javascript", 'import "./module.js";');
    if (req.url === "/module.js") return send("application/javascript", "export const ok=true;");
    if (["/img.png", "/bg.png"].includes(req.url)) return send("image/png", "PNG");
    send("text/plain", "missing", 404);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const url = "http://example.test:" + server.address().port;
  const resolver = async () => ({ address: "127.0.0.1", family: 4 });
  try {
    await action({ url, resolver, seen });
  } finally {
    await new Promise(r => server.close(r));
  }
}
test("real HTTP transport: credentials stay on origin, login redirect rejects POST leaks, byte bounds", async () => {
  await fixture(async ({ url, resolver, seen }) => {
    const config = normalize({
      url,
      headers: { "x-secret": "private" },
      cookie: "session=ok",
      auth: { type: "bearer", token: "secret" }
    });
    const request = client(config, resolver);
    await request(url + "/redirect");
    const foreign = seen.find(x => x.url === "/foreign");
    assert.equal(foreign.headers.authorization, undefined);
    assert.equal(foreign.headers.cookie, undefined);
    assert.equal(foreign.headers["x-secret"], undefined);
    await assert.rejects(request(url + "/redirect", { method: "POST", body: "password=secret" }), /origin_changed/);
    await assert.rejects(request(url + "/large", { maxBytes: 1000 }), /file_limit/);
    await assert.rejects(request(url + "/redirect", { sameOrigin: true }), /origin_changed/);
  });
});
test("crawl real HTTP login/POST, linked pages, nested CSS/modules/CDN, robots and ZIP original/offline", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "crawler-test-"));
  try {
    await fixture(async ({ url, resolver, seen }) => {
      const config = normalize({
        url,
        method: "POST",
        body: "initial=1",
        auth: { type: "bearer", token: "secret" },
        headers: { "x-private": "private" },
        login: { url: "/login", body: "username=u&password=p" },
        maxDepth: 1,
        maxAssets: 1,
        externalAssets: true,
        delayMs: 100
      });
      const result = await crawl(config, directory, { transport: client(config, resolver) });
      assert.equal(result.status, "partial");
      assert.equal(result.pages, 2);
      assert.equal(result.assets, 5);
      assert.equal(seen.find(x => x.url === "/").method, "POST");
      assert.equal(seen.find(x => x.url === "/child").method, "GET");
      assert.ok(!seen.some(x => ["/private", "/deep", "/logout"].includes(x.url)));
      assert.ok(!seen.some(x => x.url === "/img.png"));
      const raw = await fs.readFile(path.join(directory, "raw/index.html"), "utf8"),
        offline = await fs.readFile(path.join(directory, "site/index.html"), "utf8");
      assert.match(raw, /href="\/child"/);
      assert.match(offline, /href="child\/index.html"/);
      assert.match(offline, /http:\/\/cdn.test:[0-9]+\/img.png/);
      assert.ok(await fs.stat(path.join(directory, "site/a.css")));
      assert.ok(await fs.stat(path.join(directory, "site/app.js")));
      const manifest = JSON.parse(await fs.readFile(path.join(directory, "manifest.json")));
      assert.equal(manifest.complete, false);
      assert.ok(manifest.files.some(x => x.error === "robots_denied"));
      assert.ok(!JSON.stringify(manifest).includes("password=p"));
      assert.ok(!JSON.stringify(manifest).includes("x-private"));
      await new Promise((resolve, reject) =>
        yauzl.open(path.join(directory, "website.zip"), { lazyEntries: true }, (e, zip) => {
          if (e) return reject(e);
          const names = [];
          zip.on("entry", entry => {
            names.push(entry.fileName);
            zip.readEntry();
          });
          zip.on("error", reject);
          zip.on("end", () => {
            assert.ok(names.includes("raw/index.html"));
            assert.ok(names.includes("site/index.html"));
            assert.ok(names.includes("manifest.json"));
            resolve();
          });
          zip.readEntry();
        })
      );
    });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
test("crawl cancellation and page/resource limits produce explicit partial archives", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "crawler-limit-"));
  try {
    await fixture(async ({ url, resolver }) => {
      const config = normalize({
        url,
        cookie: "session=ok",
        auth: { type: "bearer", token: "secret" },
        maxPages: 1,
        maxAssets: 1,
        respectRobots: false
      });
      const result = await crawl(config, directory, { transport: client(config, resolver) });
      assert.equal(result.status, "partial");
      assert.equal(result.limited, true);
      assert.equal(result.pages, 1);
      assert.equal(result.assets, 5);
      const controller = new AbortController();
      const e = new Error("cancelled");
      e.code = "cancelled";
      controller.abort(e);
      const cancelled = await crawl(config, directory + "-cancel", {
        signal: controller.signal,
        transport: client(config, resolver)
      });
      assert.equal(cancelled.status, "cancelled");
      await fs.rm(directory + "-cancel", { recursive: true, force: true });
    });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

const libraries = {
  htmlparser2: require("htmlparser2"),
  domSerializer: require("dom-serializer"),
  postcssValueParser: require("postcss-value-parser"),
  esModuleLexer: require("es-module-lexer"),
  yazl: require("yazl")
};
const transform = (...args) => transformEngine(...[...args.slice(0, 4), args[4] || null, libraries]);
const crawl = (config, directory, options = {}) => crawlEngine(config, directory, { ...options, libraries });

test("original filenames, readable query variants, safe percent/Unicode paths and external URLs unchanged", async () => {
  assert.equal(filename("https://quangit.pro/css/style.css?v=123", "css"), "css/style.css");
  assert.equal(filename("https://quangit.pro/js/app.js", "js"), "js/app.js");
  assert.equal(filename("https://quangit.pro/about", "page"), "about/index.html");
  const occupied = new Map([["css/style.css", "https://quangit.pro/css/style.css?v=1"]]);
  const variant = availableFilename("css/style.css", "https://quangit.pro/css/style.css?v=2", occupied);
  assert.equal(variant, "__variants__/v%3D2/css/style.css");
  assert.equal(filename("https://quangit.pro/img/caf%C3%A9%20x.png", "asset"), "img/café x.png");
  assert.ok(!filename("https://quangit.pro/%2E%2E%2Fsecret.css", "css").includes("../"));
  const external = "https://YouTube.com/css/style.css?x=1#test";
  const html =
    '<link rel="stylesheet" href="' + external + '" integrity="original"><link rel="stylesheet" href="/css/style.css">';
  const output = (
    await transform(
      html,
      "page",
      "https://quangit.pro/",
      "index.html",
      new Map([["https://quangit.pro/css/style.css", "css/style.css"]])
    )
  ).text;
  assert.ok(output.includes(external));
  assert.match(output, /integrity="original"/);
  assert.match(output, /href="css\/style.css"/);
});
test("more than 1000 same-origin asset references are queued without an asset-count ceiling", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "crawler-many-"));
  const controller = new AbortController();
  let pending = 0;
  try {
    const config = normalize({ url: "https://quangit.pro/", maxAssets: 1, respectRobots: false });
    assert.equal(config.maxAssets, undefined);
    assert.equal(LIMITS.assets, undefined);
    await crawl(config, dir, {
      signal: controller.signal,
      transport: async url => ({
        url,
        status: 200,
        headers: { "content-type": "text/html" },
        body: Buffer.from(Array.from({ length: 1005 }, (_, i) => '<img src="/img/' + i + '.png">').join(""))
      }),
      progress: async x => {
        pending = x.queued;
        const e = new Error("cancelled");
        e.code = "cancelled";
        controller.abort(e);
      }
    });
    assert.equal(pending, 1005);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
