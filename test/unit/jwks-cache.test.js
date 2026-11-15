const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("../../services/authHttp");
const jwksCache = require("../../services/jwksCache");

const URL = "https://www.googleapis.com/oauth2/v3/certs";
const key = kid => ({ kid, kty: "RSA", n: "x", e: "AQAB" });

/** Thay `http.json` bằng hàm đếm số lần gọi để kiểm tra cache thật sự có tác dụng. */
function stub(fn) {
  const original = http.json;
  const calls = [];
  http.json = async (url, ...rest) => {
    calls.push(url);
    return fn(url, ...rest);
  };
  return { calls, restore: () => (http.json = original) };
}

test("JWKS is fetched once and reused until it expires", async () => {
  jwksCache.clear();
  const s = stub(async () => ({ keys: [key("k1")], ttlMs: 60 * 60 * 1000 }));
  try {
    assert.equal((await jwksCache.key(URL, "k1")).kid, "k1");
    assert.equal((await jwksCache.key(URL, "k1")).kid, "k1");
    await jwksCache.keys(URL);
    assert.equal(s.calls.length, 1, "second lookup must come from cache");
  } finally {
    s.restore();
    jwksCache.clear();
  }
});

test("an unknown kid triggers exactly one refresh", async () => {
  jwksCache.clear();
  let round = 0;
  const s = stub(async () => ({ keys: [key("k" + ++round)] }));
  try {
    assert.equal((await jwksCache.key(URL, "k1")).kid, "k1");
    assert.equal((await jwksCache.key(URL, "k2")).kid, "k2");
    assert.equal(s.calls.length, 2);
    assert.equal(await jwksCache.key(URL, "missing"), null);
  } finally {
    s.restore();
    jwksCache.clear();
  }
});

test("concurrent lookups share one upstream request", async () => {
  jwksCache.clear();
  let resolve;
  const s = stub(() => new Promise(done => (resolve = () => done({ keys: [key("k1")] }))));
  try {
    const pending = [jwksCache.keys(URL), jwksCache.keys(URL), jwksCache.keys(URL)];
    resolve();
    await Promise.all(pending);
    assert.equal(s.calls.length, 1);
  } finally {
    s.restore();
    jwksCache.clear();
  }
});

test("failures are never cached and non-https sources are refused", async () => {
  jwksCache.clear();
  let attempt = 0;
  const s = stub(async () => {
    attempt += 1;
    if (attempt === 1) throw new Error("provider_down");
    return { keys: [key("k1")] };
  });
  try {
    await assert.rejects(jwksCache.keys(URL));
    assert.equal((await jwksCache.key(URL, "k1")).kid, "k1", "a failed fetch must be retried");
    assert.equal(s.calls.length, 2);
    await assert.rejects(jwksCache.keys("http://example.com/jwks"), /jwks_invalid_url/);
  } finally {
    s.restore();
    jwksCache.clear();
  }
});

test("malformed key sets are rejected instead of poisoning the cache", async () => {
  jwksCache.clear();
  const s = stub(async () => ({ keys: [] }));
  try {
    await assert.rejects(jwksCache.keys(URL), /jwks_invalid_shape/);
    assert.equal(jwksCache.status().length, 0);
  } finally {
    s.restore();
    jwksCache.clear();
  }
});
