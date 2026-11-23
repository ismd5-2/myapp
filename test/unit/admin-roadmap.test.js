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

test("bulk SEO preview shows paths before/after and rejects invalid redirect cycles", () => {
  const { preview } = require("../../services/seoBulk");
  const base = defaults();
  base.pages = [{ path: "/about", title: "About before" }];
  const reviewed = preview(
    base,
    {
      pages: [
        { path: "/about", title: "About now", sitemap: false },
        { path: "/contact", description: "Contact us" }
      ],
      redirects: [{ from: "/former", to: "/about", status: 301 }]
    },
    "en"
  );
  assert.equal(base.pages[0].title, "About before");
  assert.equal(reviewed.draft.pages.length, 2);
  assert.deepEqual(reviewed.changes.find(row => row.path === "/about").fields.title, {
    before: "About before",
    after: "About now"
  });
  assert.equal(reviewed.draft.pages[0].sitemap, false);
  assert.equal(reviewed.changes.at(-1).fields.to.after, "/about");
  assert.throws(() => preview(base, { pages: [{ path: "/admin", title: "unsafe" }] }), { statusCode: 400 });
  assert.throws(
    () =>
      preview(base, {
        redirects: [
          { from: "/a", to: "/b" },
          { from: "/b", to: "/a" }
        ]
      }),
    { statusCode: 400 }
  );
});
test("post-release SEO only reports new problems on previously compared URLs", () => {
  const { regressions } = require("../../services/seoReleaseCheck");
  assert.deepEqual(
    regressions(
      [
        { path: "/", issues: ["index", "canonical", "title"] },
        { path: "/new", issues: ["http"] }
      ],
      [{ path: "/", issues: ["canonical"] }]
    ),
    [{ path: "/", issue: "index" }]
  );
  assert.deepEqual(regressions([{ path: "/", issues: ["canonical"] }], null), []);
});
test("Search Console binds a read-only Google OAuth token to the owned site and preserves top rows", async t => {
  const crypto = require("node:crypto");
  const gsc = require("../../services/seoSearchConsole");
  const providers = require("../../services/credentialProviders");
  const config = require("../../services/config");
  const registry = require("../../services/configRegistry");
  const jwt = require("jsonwebtoken");
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const previous = [process.env.SEARCH_CONSOLE_PROPERTY, process.env.SEARCH_CONSOLE_SERVICE_ACCOUNT_B64];
  const previousConfig = globalThis.configs;
  t.after(() => {
    globalThis.configs = previousConfig;
    for (const [i, k] of ["SEARCH_CONSOLE_PROPERTY", "SEARCH_CONSOLE_SERVICE_ACCOUNT_B64"].entries()) {
      if (previous[i] === undefined) delete process.env[k];
      else process.env[k] = previous[i];
    }
  });
  t.mock.method(seoRendering, "origin", () => "https://example.org");
  process.env.SEARCH_CONSOLE_PROPERTY = "https://outside.invalid/";
  process.env.SEARCH_CONSOLE_SERVICE_ACCOUNT_B64 = Buffer.from(
    JSON.stringify({
      type: "service_account",
      client_email: "seo@example-project.iam.gserviceaccount.com",
      private_key: privateKey.export({ format: "pem", type: "pkcs8" })
    })
  ).toString("base64");
  assert.equal((await gsc.analytics(28)).state, "unconfigured");
  process.env.SEARCH_CONSOLE_PROPERTY = "https://example.org/";
  const requests = [];
  let rejectToken = false;
  t.mock.method(gsc, "request", async (url, options) => {
    requests.push(url);
    if (url === "https://oauth2.googleapis.com/token") {
      const decoded = jwt.decode(options.body.get("assertion"));
      assert.equal(decoded.scope, "https://www.googleapis.com/auth/webmasters.readonly");
      assert.equal(decoded.aud, url);
      if (rejectToken) return { status: 403, ok: false, data: {} };
      return { status: 200, ok: true, data: { access_token: "fixture-token", expires_in: 3600 } };
    }
    assert.equal(options.headers.Authorization, "Bearer fixture-token");
    const body = JSON.parse(options.body);
    if (url.includes("urlInspection")) {
      assert.equal(body.inspectionUrl, "https://example.org/about");
      return {
        ok: true,
        status: 200,
        data: { inspectionResult: { indexStatusResult: { verdict: "PASS", unknown: "excluded" } } }
      };
    }
    assert.match(url, /^https:\/\/www\.googleapis\.com\/webmasters\/v3\/sites\/https%3A%2F%2Fexample\.org%2F\//);
    return {
      ok: true,
      status: 200,
      data: { rows: [{ keys: [body.dimensions?.[0] || ""], clicks: 5, impressions: 10, ctr: 0.5, position: 2 }] }
    };
  });
  assert.deepEqual(gsc.range(7, new Date("2026-11-23T00:00:00.000Z")), {
    startDate: "2026-11-14",
    endDate: "2026-11-20"
  });
  const data = await gsc.analytics(28);
  assert.equal(data.state, "fresh");
  assert.equal(data.pages[0].key, "page");
  assert.equal(data.queries[0].clicks, 5);
  assert.equal((await gsc.analytics(28)).checkedAt, data.checkedAt);
  assert.equal(requests.length, 4);
  assert.deepEqual((await gsc.inspect("/about", "vi")).index, { verdict: "PASS" });
  await assert.rejects(gsc.inspect("/admin", "vi"), { statusCode: 400 });

  const secret = "seo_search_console_service_account_credential";
  const rotatedKey = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const encoded = Buffer.from(
    JSON.stringify({
      type: "service_account",
      client_email: "seo@example-project.iam.gserviceaccount.com",
      private_key: rotatedKey.export({ format: "pem", type: "pkcs8" })
    })
  ).toString("base64");
  const encrypted = providers.encode(encoded);
  assert.equal(config.maskConfig({ key: secret, value: encrypted }).value, "");
  assert.equal(registry.definition(secret).grant, "seo.write");
  assert.notEqual(encrypted, encoded);
  globalThis.configs = { seo_search_console_property: "https://example.org/" };
  assert.equal((await gsc.analytics(28)).state, "unconfigured");
  globalThis.configs = { ...globalThis.configs, [secret]: encrypted };
  rejectToken = true;
  assert.equal((await gsc.analytics(28)).state, "permission_denied");
  rejectToken = false;
  assert.equal((await gsc.analytics(28)).state, "fresh");
  assert.equal(requests.filter(url => url === "https://oauth2.googleapis.com/token").length, 3);
});
