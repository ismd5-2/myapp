const test = require("node:test"),
  assert = require("node:assert/strict"),
  crypto = require("crypto");
const v = require("../../services/seoValidation"),
  r = require("../../services/seoRendering"),
  i = require("../../services/seoInspector"),
  s = require("../../services/seoManagement"),
  p = require("../../services/permissionEngine");
test("SEO validation rejects private/encoded paths, unsafe URLs, malformed metadata and redirect cycles", () => {
  for (const path of [
    "/admin",
    "/%61dmin",
    "/api/x",
    "/auth/login",
    "/wallet",
    "/share/private",
    "//evil.test",
    "/a/../b",
    "/%2e%2e/b",
    "/a?x=1",
    "/a%00",
    "/a.js"
  ])
    assert.throws(() => v.path(path));
  assert.equal(v.path("/about.html"), "/about.html");
  assert.equal(v.path("/giới-thiệu"), "/gi%E1%BB%9Bi-thi%E1%BB%87u");
  for (const url of ["javascript:alert(1)", "data:text/html,x", "https://u:p@evil.test", "//evil.test"])
    assert.throws(() => v.url(url));
  assert.equal(v.url("/logo.png"), "/logo.png");
  const d = v.defaults();
  d.redirects = [
    { from: "/a", to: "/b", status: 301 },
    { from: "/b", to: "/a", status: 308 }
  ];
  assert.throws(() => v.normalize(d));
  d.redirects = [];
  d.pages = [{ path: "/" }, { path: "/" }];
  assert.throws(() => v.normalize(d));
  d.pages = [];
  d.global.titleTemplate = "{unknown}";
  assert.throws(() => v.normalize(d));
  d.global.titleTemplate = "{title} | {siteName}";
  assert.equal(v.normalize(d).global.titleTemplate, d.global.titleTemplate);
  assert.throws(() => v.schema('{"__proto__":{"polluted":true}}'));
  assert.equal(v.schema("null"), null);
  assert.throws(() => v.schema({ "@context": "https://evil.test" }));
  assert.throws(() => v.metadata({ lastmod: "2026-02-31" }));
  assert.throws(() => v.normalize({ ...v.defaults(), robots: "User-agent: *\nSitemap: https://evil.test" }));
  assert.throws(() => v.normalize({ ...v.defaults(), verification: { googleFile: "../secret" } }));
  assert.equal(v.normalize(v.normalize(v.defaults())).robots, "User-agent: *\nAllow: /\n");
});
test("SEO head rendering safely preserves scripts/styles, replaces duplicate metadata, uses locales and escapes JSON-LD", () => {
  globalThis.configs = { site_url: "https://example.com", app_name: "Site" };
  const d = v.defaults();
  d.enabled = true;
  d.global.title = "Title </title><img src=x onerror=attack()>";
  d.global.description = "Description";
  d.global.locales.en = { title: "English title", description: "English description" };
  d.schema = { type: "Person", name: "</script><img src=x>", logo: "", sameAs: [] };
  const html =
    '<html lang="vi"><head><title>Old</title><meta name="description" content="Old"><link rel="canonical" href="/old"><script nonce="original">const a=\'<meta name="description" content="keep">\';</script><style>.x:after{content:"<title>keep</title>"}</style></head><body><h1>Standalone public addon</h1></body></html>';
  const result = r.applyHtml(html, v.normalize(d), "/", "vi", "nonce123");
  assert.match(result, /<title>Title &lt;\/title&gt;&lt;img/);
  assert.match(result, /nonce="nonce123"/);
  assert.match(result, /<script nonce="original">const a='/);
  assert.match(result, /content:"<title>keep<\/title>"/);
  assert.equal(r.readHtml(result).description, "Description");
  assert.equal(r.readHtml(result).canonical, "https://example.com/");
  assert.match(result, /\\u003c\/script\\u003e/);
  assert.equal((result.match(/data-seo-schema/g) || []).length, 1);
  assert.equal(r.readHtml(r.applyHtml(result, v.normalize(d), "/", "en", "n")).title, "English title");
  assert.equal(r.applyHtml(html, v.defaults(), "/", "vi", "n"), html);
  delete globalThis.configs;
});
test("SEO redirect targets support public addon URLs through draft and publish validation", async t => {
  const draft = v.defaults();
  draft.enabled = true;
  const targets = [
    "/share/personal-profile/demo-profile",
    "/share/sample-addon/site/page",
    "/addons/sample-addon/page"
  ];
  const rules = targets.map((to, index) => ({ from: "/shortcut-" + index, to, status: [301, 302, 308][index] }));
  draft.redirects = rules;
  assert.deepEqual(v.normalize(draft).redirects, rules);
  assert.deepEqual(
    require("../../services/seoBulk").preview(v.defaults(), { redirects: rules }, "en").draft.redirects,
    rules
  );
  for (const to of targets) {
    assert.throws(() => v.path(to));
    assert.throws(() => v.normalize({ ...draft, redirects: [{ from: to, to: "/" }] }));
  }
  for (const to of [
    "/admin",
    "/login",
    "/api/addons/demo",
    "/addons/sample-addon",
    "/addons/manage/private",
    "/share",
    "//example.invalid"
  ])
    assert.throws(() => v.normalize({ ...draft, redirects: [{ from: "/short", to }] }));

  const probed = [];
  let response = { status: 200, headers: { "content-type": "text/html" }, html: "<!doctype html><html></html>" };
  t.mock.method(i, "fetchPublic", async (path, options) => {
    v.path(path, options);
    probed.push(path);
    return path === targets[0] ? response : { status: 200, headers: { "content-type": "text/html" }, html: "<html>" };
  });
  await i.availability(v.normalize(draft));
  assert.deepEqual(probed, ["/", ...targets]);
  for (const invalid of [
    { ...response, status: 302 },
    { ...response, status: 403 },
    { ...response, status: 404 },
    { ...response, headers: { "content-type": "application/json" } }
  ]) {
    response = invalid;
    await assert.rejects(i.availability(v.normalize(draft)), { message: "seo_manager.page_not_public" });
  }
});

test("SEO accepts configured external web redirects and only probes local destinations", async t => {
  const previous = process.env.APP_URL;
  process.env.APP_URL = "https://site.example.com";
  t.after(() => {
    if (previous === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = previous;
  });
  const draft = v.defaults();
  draft.enabled = true;
  draft.redirects = [
    { from: "/google", to: "https://google.com", status: 301 },
    { from: "/external-help", to: "http://docs.example.com/search?q=term#help", status: 302 },
    { from: "/about-link", to: "https://site.example.com/about", status: 307 }
  ];
  const config = v.normalize(draft);
  assert.deepEqual(
    config.redirects.map(rule => rule.to),
    ["https://google.com/", "http://docs.example.com/search?q=term#help", "/about"]
  );
  assert.deepEqual(v.normalize(config), config);
  const checks = [];
  t.mock.method(i, "fetchPublic", async path => {
    checks.push(path);
    return { status: 200, headers: { "content-type": "text/html" }, html: "<html></html>" };
  });
  await i.availability(config);
  assert.deepEqual(checks, ["/", "/about"]);
  for (const to of [
    "//google.com",
    "javascript:alert(1)",
    "http://127.0.0.1",
    "https://secret@google.com",
    "https://service.internal",
    "https://site.example.com/admin",
    "https://site.example.com/google"
  ])
    assert.throws(() => v.normalize({ ...draft, redirects: [{ from: "/google", to }] }));
});

test("SEO renders titles and metadata literally when values include replacement syntax", () => {
  const draft = v.defaults();
  draft.enabled = true;
  draft.global.title = "Cost $& {siteName}";
  draft.global.siteName = "Shop $$";
  draft.global.titleTemplate = "{title} | {siteName}";
  draft.global.description = "Cost $&";
  assert.equal(r.resolve(draft).title, "Cost $& {siteName} | Shop $$");
  const html = "<html><head><title>Previous title</title></head><body>One body</body></html>";
  const output = r.applyHtml(html, draft, "/", "vi", "");
  assert.ok(output.includes("<title>Cost $&amp; {siteName} | Shop $$</title>"));
  assert.ok(output.includes('name="description" content="Cost $&amp;"'));
  assert.doesNotMatch(output, /Previous title/);
  assert.equal(output.match(/One body/g).length, 1);
});

test("SEO sitemap excludes root noindex, redirects and non-self canonical and includes valid alternates", () => {
  globalThis.configs = { site_url: "https://example.com" };
  let d = v.defaults();
  d.enabled = true;
  d.pages = [
    { path: "/", index: false },
    { path: "/about", lastmod: "2026-10-13", alternates: [{ lang: "en", url: "/en/about" }] },
    { path: "/alias", canonical: "/about" },
    { path: "/old" }
  ];
  d.redirects = [{ from: "/old", to: "/about", status: 301 }];
  d = v.normalize(d);
  const xml = r.sitemap(d);
  assert.equal((xml.match(/<loc>/g) || []).length, 1);
  assert.match(xml, /<loc>https:\/\/example.com\/about<\/loc>/);
  assert.match(xml, /hreflang="en"/);
  assert.match(xml, /<lastmod>2026-10-13<\/lastmod>/);
  d.global.index = false;
  assert.doesNotMatch(r.sitemap(d), /<loc>/);
  delete globalThis.configs;
});
test("SEO preview proof is owner/session/revision/config bound and permission facets protect writes", () => {
  process.env.JWT_SECRET = "isolated-unit-seo";
  const req = { user: { _id: "a" }, authSessionId: "s" };
  const draft = v.normalize(v.defaults()),
    doc = { revision: 3, draft };
  const body = Buffer.from(
    JSON.stringify({ actor: "a", session: "s", revision: 3, hash: s.hash(draft), expires: Date.now() + 30000 })
  ).toString("base64url");
  const token = body + "." + crypto.createHmac("sha256", process.env.JWT_SECRET).update(body).digest("base64url");
  assert.doesNotThrow(() => s.verify(req, token, doc));
  for (const bad of [
    { user: { _id: "b" }, authSessionId: "s" },
    { user: { _id: "a" }, authSessionId: "other" }
  ])
    assert.throws(() => s.verify(bad, token, doc));
  assert.throws(() => s.verify(req, token, { ...doc, revision: 4 }));
  assert.throws(() => s.verify(req, token, { ...doc, draft: { ...draft, enabled: true } }));
  assert.throws(() => s.verify(req, token + "x", doc));
  for (const action of ["preview", "validate"])
    assert.equal(p.forRequest({ method: "POST", originalUrl: "/api/admin/seo/" + action }), "seo.read");
  for (const action of ["save", "restore", "publish"])
    assert.equal(p.forRequest({ method: "POST", originalUrl: "/api/admin/seo/" + action }), "seo.write");
  assert.equal(p.forRequest({ method: "GET", originalUrl: "/api/admin/addons/seo" }), "addons.manage");
  assert.equal(p.forRequest({ method: "POST", originalUrl: "/api/admin/core/jobs/seo/validate" }), "jobs.write");
  assert.ok(p.grants().includes("seo.read"));
  assert.ok(p.grants().includes("seo.write"));
});
test("SEO inspection counts actual content and default public fetch refuses loopback", async () => {
  const report = i.analyze(
    '<html lang="vi"><head><title>Complete page title</title><meta name="description" content="' +
      "a".repeat(100) +
      '"><link rel="canonical" href="https://example.com/"></head><body><h1>Title</h1><img src=x alt=""><img src=x></body></html>',
    { "x-robots-tag": "noindex" },
    200
  );
  assert.equal(report.h1, 1);
  assert.equal(report.imageCount, 2);
  assert.equal(report.checks.find(x => x.code === "alt").value, 1);
  assert.equal(report.checks.find(x => x.code === "index").pass, false);
  globalThis.configs = { site_url: "http://127.0.0.1:3000" };
  await assert.rejects(i.fetchPublic("/"));
  delete globalThis.configs;
});
