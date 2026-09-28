const test = require("node:test");
const assert = require("node:assert/strict");
const rateLimit = require("../../middleware/rateLimit");

test("dynamic requests are limited by client IP", () => {
  const limiter = rateLimit({ windowMs: 60_000, max: 2, scope: "ci-security" });
  const req = { ip: "203.0.113.45" };
  const headers = {};
  const res = {
    set(key, value) {
      headers[key] = value;
    }
  };
  let error = null;
  limiter(req, res, e => {
    error = e || null;
  });
  assert.equal(error, null);
  limiter(req, res, e => {
    error = e || null;
  });
  assert.equal(error, null);
  limiter(req, res, e => {
    error = e || null;
  });
  assert.equal(error.statusCode, 429);
  assert.ok(Number(headers["Retry-After"]) >= 1);
});
