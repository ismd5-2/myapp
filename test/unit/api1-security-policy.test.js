const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const rateLimit = require("../../middleware/rateLimit");
const realtimeCluster = require("../../services/realtimeCluster");
const apiKeyAuth = require("../../middleware/apiKeyAuth");
const auth = require("../../services/auth");

function fixture(middleware) {
  const app = express();
  app.use((req, res, next) => {
    res.apiSuccess = value => res.status(200).json({ status: true, code: 200, message: "OK", data: value });
    res.apiError = (code, message) => res.status(code).json({ status: false, code, message, data: null });
    next();
  });
  app.get("/", middleware, (req, res) => res.apiSuccess({ id: req.apiKeyId || null }));
  app.use((err, _req, res, _next) => res.apiError(err.statusCode || 500, err.i18nKey || "errors.internal"));
  return app;
}
async function withServer(app, callback) {
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise(resolve => server.once("listening", resolve));
    await callback("http://127.0.0.1:" + server.address().port + "/");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test("API1 limiter responds with HTTP 429, quota metadata and Retry-After", async () => {
  rateLimit.reset();
  const limit = rateLimit({ scope: "api1-test-quota", max: 2, windowMs: 60_000, store: "memory" });
  await withServer(fixture(limit), async url => {
    for (let i = 0; i < 2; i++) {
      const reply = await fetch(url);
      assert.equal(reply.status, 200);
      assert.equal(reply.headers.get("RateLimit-Limit"), "2");
    }
    const reply = await fetch(url);
    assert.equal(reply.status, 429);
    assert.ok(Number(reply.headers.get("Retry-After")) >= 1);
    assert.equal(reply.headers.get("RateLimit-Remaining"), "0");
    assert.equal((await reply.json()).status, false);
  });
  rateLimit.reset();
});

test("API1 shared limiter has explicit fail-closed and legacy fallback policies", async () => {
  const original = realtimeCluster.hitRateLimit;
  realtimeCluster.hitRateLimit = async () => null; // Simulated Redis unavailable; no network.
  try {
    const closed = rateLimit({ scope: "api1-closed", store: "redis", failClosed: true });
    await withServer(fixture(closed), async url => {
      const reply = await fetch(url);
      assert.equal(reply.status, 503);
      assert.equal((await reply.json()).code, 503);
    });
    const legacy = rateLimit({ scope: "api1-legacy", store: "redis", failClosed: false });
    await withServer(fixture(legacy), async url => assert.equal((await fetch(url)).status, 200));
  } finally {
    realtimeCluster.hitRateLimit = original;
    rateLimit.reset();
  }
});

test("API1 API keys accept headers, deny URL query credentials, and reject revoked keys", async () => {
  const original = auth.authenticateApiKey;
  const seen = [];
  auth.authenticateApiKey = async (raw, options) => {
    seen.push({ raw, options });
    return raw === "valid-key"
      ? { user: { _id: "owner" }, id: "key-id", scopes: ["profile.read"], rateLimit: 10 }
      : null;
  };
  try {
    await withServer(fixture(apiKeyAuth), async url => {
      assert.equal((await fetch(url + "?api_key=valid-key")).status, 401);
      assert.equal(seen.length, 0);
      const good = await fetch(url, { headers: { "X-API-Key": "valid-key" } });
      assert.equal(good.status, 200);
      assert.equal((await good.json()).data.id, "key-id");
      const alias = await fetch(url, { headers: { "X-Tool-Key": "valid-key" } });
      assert.equal(alias.status, 200);
      assert.equal((await fetch(url, { headers: { "X-API-Key": "revoked" } })).status, 401);
      assert.equal(
        seen.every(x => x.options.details === true),
        true
      );
    });
  } finally {
    auth.authenticateApiKey = original;
  }
});
