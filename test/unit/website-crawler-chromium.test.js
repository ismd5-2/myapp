const test = require("node:test");
const assert = require("node:assert/strict");
const { normalize, LIMITS } = require("../../examples/addons/website-crawler/crawler");
const { limitFor } = require("../../examples/addons/website-crawler/chromium");
const { snapshot, links } = require("../../examples/addons/website-crawler/snapshot");

const libraries = {
  htmlparser2: require("htmlparser2"),
  domSerializer: require("dom-serializer"),
  postcssValueParser: require("postcss-value-parser")
};

test("Chromium uses its own limits and HTTP keeps its existing retry fingerprint", () => {
  const url = "https://example.test/";
  assert.deepEqual(normalize({ url }), normalize({ url, engine: "http" }));
  const limits = limitFor(LIMITS);
  const config = normalize({ url, engine: "chromium" }, { ...limits, depth: 2 });
  assert.equal(config.engine, "chromium");
  assert.equal(config.scroll, true);
  assert.equal(config.maxPages, 10);
  assert.equal(config.maxBytes, 25 * 1024 * 1024);
  for (const invalid of [
    { method: "POST" },
    { headers: { authorization: "secret" } },
    { auth: { type: "bearer", token: "secret" } },
    { cookie: "session=test" },
    { respectRobots: false },
    { maxPages: 11 },
    { url: "https://example.test:8443/" }
  ])
    assert.throws(() => normalize({ url, engine: "chromium", ...invalid }, limits));
});

test("Chromium snapshots preserve local links and assets, remove active elements and block external loads", () => {
  const base = "https://example.test/";
  const pages = new Map([[base + "next", "next/index.html"]]);
  const assets = new Map([
    [base + "style.css", "style.css"],
    [base + "lazy.png", "lazy.png"]
  ]);
  const dom =
    '<html><head><meta http-equiv="refresh" content="1; url=https://outside.test/"><link rel="stylesheet" href="/style.css"><style>.card{background:url(https://outside.test/a)}</style></head><body onload="alert(1)"><p>Tiếng Việt</p><a href="/next#item">Next</a><a href="https://outside.test/">Other</a><img src="/lazy.png" onerror="alert(1)"><iframe src="/next"></iframe><script>window.test=1</script></body></html>';
  assert.deepEqual(links(dom, base, libraries), [base + "next", "https://outside.test/"]);
  const output = snapshot(dom, base, "index.html", pages, assets, libraries);
  assert.match(output, /Tiếng Việt/);
  assert.match(output, /href="next\/index.html#item"/);
  assert.match(output, /src="lazy.png"/);
  assert.match(output, /href="style.css"/);
  assert.match(output, /Content-Security-Policy/);
  assert.doesNotMatch(output, /<script|<iframe|onload=|onerror=|outside\.test|http-equiv="refresh"/);
});
