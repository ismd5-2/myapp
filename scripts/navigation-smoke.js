"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const assets = ["/js/scripts.js", "/js/standalone-navigation.js", "/css/custom.css", "/sw.js"];
const digest = value => crypto.createHash("sha256").update(value).digest("hex");

async function probe(origin, expectedSha, { root = path.resolve(__dirname, ".."), timeoutMs = 10000 } = {}) {
  const base = new URL(origin);
  assert.ok(["http:", "https:"].includes(base.protocol) && !base.username && !base.password, "HTTP(S) origin required");
  assert.equal(base.href, base.origin + "/", "Use an origin without a path, query or hash");
  assert.match(expectedSha, /^[a-f0-9]{40}$/, "Expected deployed SHA is mandatory");
  const results = [];
  async function get(route, headers = {}) {
    // Guest GETs only. Never follow an auth/external redirect or acquire a session.
    const response = await fetch(base.origin + route, {
      method: "GET",
      redirect: "manual",
      credentials: "omit",
      cache: "no-store",
      headers,
      signal: AbortSignal.timeout(timeoutMs)
    });
    return response;
  }
  for (const endpoint of ["health", "ready"]) {
    const response = await get("/api/system/" + endpoint);
    assert.equal(response.status, 200, endpoint);
    const body = await response.json();
    assert.equal(body.release?.releaseSha, expectedSha, endpoint + " release identity");
    if (endpoint === "ready") assert.equal(body.ready, true);
    else assert.equal(body.status, "ok");
    results.push({ endpoint, status: response.status, sha: body.release.releaseSha });
  }
  for (const asset of assets) {
    const response = await get(asset);
    assert.equal(response.status, 200, asset);
    const actual = digest(Buffer.from(await response.arrayBuffer()));
    const expected = digest(await fs.readFile(path.join(root, "public", asset)));
    assert.equal(actual, expected, asset + " must match this checkout; stale content is a failure");
    const cacheControl = response.headers.get("cache-control") || "";
    const maxAge = /(?:^|,)\s*max-age=(\d+)/i.exec(cacheControl);
    assert.ok(
      !/immutable/i.test(cacheControl) &&
        (/no-cache|no-store/i.test(cacheControl) || (maxAge && Number(maxAge[1]) <= 300)),
      asset + " cache bound"
    );
    results.push({ asset, sha256: actual, cacheControl });
  }
  const login = await get("/auth/login");
  assert.equal(login.status, 200);
  const loginHtml = await login.text();
  const scriptSources = [...loginHtml.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)];
  const coreScript = scriptSources
    .map(match => new URL(match[1], base.origin))
    .find(url => url.pathname === "/js/scripts.js");
  assert.ok(coreScript, "login must load the core router");
  assert.equal(coreScript.origin, base.origin);
  const revision = coreScript.searchParams.get("v");
  if (revision !== null)
    assert.equal(revision, expectedSha.slice(0, 12), "HTML asset revision must match deployed SHA");
  results.push({
    coreDocument: "/auth/login",
    scriptRevision: revision,
    cachePolicy: revision === null ? "bounded-unversioned-byte-verified" : "release-revision-byte-verified"
  });
  for (const lang of ["vi", "en"]) {
    const response = await get("/app", { "X-Requested-Page": "ajax", Cookie: "lang=" + lang });
    assert.equal(response.status, 401, "guest AJAX cannot receive protected content");
    assert.equal(response.headers.get("x-app-page-mode"), "native");
    const full = await get("/app", { Cookie: "lang=" + lang });
    assert.equal(full.status, 302);
    assert.match(full.headers.get("location") || "", /^\/auth\/login(?:[?]|$)/);
    results.push({ lang, guestAjax: 401, guestDocument: 302 });
  }
  const home = await get("/");
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-type") || "", /text\/html/i);
  assert.ok(home.headers.get("content-security-policy"), "public document must retain CSP");
  const html = await home.text();
  assert.match(html, /<html[\s>]/i);
  results.push({
    homepage: "document",
    scope: home.headers.get("x-app-csp-scope"),
    layout: home.headers.get("x-app-layout"),
    standaloneAdapter: html.includes("/js/standalone-navigation.js"),
    canonical: home.headers.get("link")
  });
  return { expectedSha, origin: base.origin, time: new Date().toISOString(), results };
}
module.exports = { probe };
if (require.main === module) {
  probe(process.argv[2], process.argv[3]).then(
    result => console.log(JSON.stringify(result, null, 2)),
    error => {
      console.error("Navigation smoke failed:", error.message);
      process.exitCode = 1;
    }
  );
}
