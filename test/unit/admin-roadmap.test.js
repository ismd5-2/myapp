"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { groupKey } = require("../../services/incidentWorkspace");
const inspector = require("../../services/seoInspector");
const seoRendering = require("../../services/seoRendering");
const { defaults } = require("../../services/seoValidation");

function sample(id, message = "MongoDB connection timed out") {
  return {
    host: "lab-primary",
    module: "database",
    path: "/api/samples/" + id,
    method: "GET",
    statusCode: 503,
    message: "request failed",
    error: { name: "MongoNetworkError", code: "ETIMEDOUT", message: message + " requestId=" + id }
  };
}
test("grouping ignores request IDs and preserves distinct causes, hosts and environments", () => {
  const a = sample("0123456789abcdef01234567");
  const b = sample("89abcdef0123456789abcdef");
  assert.match(groupKey(a), /^[0-9a-f]{64}$/);
  assert.equal(groupKey(a), groupKey(b));
  assert.notEqual(groupKey(a), groupKey(sample("89abcdef0123456789abcdef", "Nginx upstream timed out")));
  assert.notEqual(groupKey(a), groupKey({ ...b, host: "another" }));
  assert.notEqual(groupKey(a), groupKey({ ...b, environment: "production" }));
  assert.equal(groupKey({ host: a.host, statusCode: 503, path: a.path, message: "Service unavailable" }), "");
});

test("legacy blocked requests group by policy evidence and preserve machine and rejection boundaries", () => {
  const a = {
    message: "security.sensitive_path_probe",
    method: "GET",
    path: "/legacy-a",
    requestId: "old-a"
  };
  const b = { ...a, path: "/legacy-b", requestId: "old-b", statusCode: 404 };
  assert.match(groupKey(a), /^[0-9a-f]{64}$/);
  assert.equal(groupKey(a), groupKey(b));
  assert.notEqual(groupKey(a, "known-node"), groupKey(b));
  assert.notEqual(groupKey(a, "known-node"), groupKey(b, "other-node"));
  assert.notEqual(groupKey(a), groupKey({ ...b, method: "POST" }));
  assert.equal(groupKey({ ...b, statusCode: 503 }), "");
  const rejected = { ...a, message: "request.rejected", statusCode: 403, path: "/api/items/12" };
  assert.equal(groupKey(rejected), "");
  rejected.key = "errors.forbidden";
  assert.equal(groupKey(rejected), groupKey({ ...rejected, path: "/api/items/42" }));
  assert.notEqual(groupKey(rejected), groupKey({ ...rejected, key: "errors.admin_required" }));
  assert.notEqual(groupKey(rejected), groupKey({ ...rejected, path: "/api/other/42" }));
});

test("SEO batch compares public HTML with approved published values", async t => {
  t.mock.method(seoRendering, "origin", () => "https://example.com");
  const site = defaults();
  site.enabled = true;
  site.pages = [
    { path: "/about", alternates: [{ lang: "en", url: "/en/about" }] },
    { path: "/gone" },
    { path: "/offline" }
  ];
  site.redirects = [{ from: "/old", to: "/about", status: 301 }];
  const fetched = [];
  t.mock.method(inspector, "fetchPublic", async path => {
    fetched.push(path);
    if (path === "/gone") return { status: 404, html: "", headers: {} };
    if (path === "/offline") throw Error("network unreachable");
    if (path === "/old") return { status: 302, html: "", headers: { location: "/about" } };
    return {
      status: 200,
      headers: { "content-type": "text/html", "x-robots-tag": path === "/" ? "" : "noindex" },
      html:
        '<html><head><title>A page</title><meta name="description" content="Text">' +
        '<link rel="canonical" href="https://example.com/"></head><body>' +
        (path === "/about" ? '<script type="application/ld+json">{oops}</script>' : "") +
        "</body></html>"
    };
  });
  const result = await inspector.auditPages(site);
  assert.equal(result.total, 5);
  assert.deepEqual(fetched.sort(), ["/", "/about", "/gone", "/offline", "/old"]);
  const byPath = new Map(result.rows.map(row => [row.path, row.checks]));
  assert(byPath.get("/about").includes("canonical"));
  assert(byPath.get("/about").includes("index"));
  assert(byPath.get("/about").includes("alternates"));
  assert(byPath.get("/about").includes("schema"));
  assert(byPath.get("/").includes("duplicate_title"));
  assert.deepEqual(byPath.get("/gone"), ["http"]);
  assert.deepEqual(byPath.get("/offline"), ["unavailable"]);
  assert.deepEqual(byPath.get("/old"), ["redirect"]);
});
