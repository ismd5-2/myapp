"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { probe } = require("../../scripts/navigation-smoke");
const sha = "a".repeat(40);
test("N8 guest smoke fails closed for wrong release, stale assets, long caches and redirect responses", async () => {
  let fault = "";
  const requests = [];
  const root = path.resolve(__dirname, "../..");
  const server = http.createServer(async (req, res) => {
    requests.push({ method: req.method, url: req.url, cookie: req.headers.cookie || "" });
    if (req.url.startsWith("/api/system/")) {
      res.setHeader("content-type", "application/json");
      return res.end(
        JSON.stringify({
          status: "ok",
          ready: fault !== "unready",
          release: { releaseSha: fault === "sha" ? "b".repeat(40) : sha }
        })
      );
    }
    if (req.url === "/auth/login") {
      res.setHeader("content-type", "text/html");
      return res.end(
        '<html><script src="/js/scripts.js' +
          (fault === "unversioned" ? "" : "?v=" + (fault === "version" ? "old" : sha.slice(0, 12))) +
          '"></script></html>'
      );
    }
    if (req.url === "/app") {
      if (req.headers["x-requested-page"]) {
        res.writeHead(401, { "x-app-page-mode": "native" });
        return res.end("{}");
      }
      res.writeHead(302, { location: "/auth/login" });
      return res.end();
    }
    if (req.url === "/") {
      res.writeHead(200, { "content-type": "text/html", "content-security-policy": "default-src 'self'" });
      return res.end("<!doctype html><html><body>Public fixture</body></html>");
    }
    if (fault === "redirect") {
      res.writeHead(302, { location: "/must-not-follow" });
      return res.end();
    }
    res.setHeader(
      "cache-control",
      fault === "unbounded" ? "" : fault === "cache" ? "public, max-age=31536000, immutable" : "public, max-age=300"
    );
    if (fault === "stale") return res.end("old asset");
    try {
      res.end(await fs.readFile(path.join(root, "public", req.url)));
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  try {
    const result = await probe(origin, sha);
    assert.equal(result.results.filter(item => item.asset).length, 4);
    assert.ok(requests.every(item => item.method === "GET" && !item.cookie.includes("auth_token")));
    for (const next of ["sha", "unready", "stale", "cache", "unbounded", "redirect", "version"]) {
      fault = next;
      await assert.rejects(probe(origin, sha), undefined, next + " must reject certification");
    }
    assert.ok(!requests.some(item => item.url === "/must-not-follow"));
    assert.equal(
      requests.filter(item => item.url === "/auth/login").length,
      2,
      "only explicit login probes, never followed auth redirects"
    );
    fault = "unversioned";
    const bounded = await probe(origin, sha);
    assert.equal(bounded.results.find(item => item.coreDocument).cachePolicy, "bounded-unversioned-byte-verified");
    await assert.rejects(probe(origin + "/private", sha));
    await assert.rejects(probe(origin, "short"));
    await assert.rejects(probe("file:///tmp/private", sha));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
