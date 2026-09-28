const test = require("node:test");
const assert = require("node:assert/strict");
const csrf = require("../../middleware/csrf");
const rateLimit = require("../../middleware/rateLimit");
const securityHeaders = require("../../middleware/securityHeaders");

function mockReq(overrides = {}) {
  const headers = Object.fromEntries(Object.entries(overrides.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    method: "GET",
    cookies: {},
    body: {},
    ip: "127.0.0.1",
    socket: {},
    get: name => headers[String(name).toLowerCase()],
    ...overrides,
    headers: undefined
  };
}
function mockRes() {
  const headers = {};
  const cookies = {};
  return {
    locals: {},
    headers,
    cookies,
    set(a, b) {
      if (typeof a === "object") Object.assign(headers, a);
      else headers[a] = b;
      return this;
    },
    cookie(k, v) {
      cookies[k] = v;
      return this;
    }
  };
}

test("security headers are applied", () => {
  const res = mockRes();
  let called = false;
  securityHeaders(mockReq(), res, () => {
    called = true;
  });
  assert.equal(called, true);
  assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
  assert.equal(res.headers["X-Frame-Options"], "DENY");
});

test("CSRF allows safe requests and issues token", () => {
  const req = mockReq();
  const res = mockRes();
  let error;
  csrf(req, res, value => {
    error = value;
  });
  assert.equal(error, undefined);
  assert.match(res.cookies.csrf_token, /^[a-f0-9]{64}$/);
});

test("CSRF rejects cookie-auth POST without matching token", () => {
  const req = mockReq({ method: "POST", cookies: { csrf_token: "abc", auth_token: "session" } });
  let error;
  csrf(req, mockRes(), value => {
    error = value;
  });
  assert.equal(error?.statusCode, 403);
});

test("CSRF exempts explicit Bearer credential when auth cookie is absent", () => {
  const req = mockReq({ method: "POST", cookies: { csrf_token: "abc" }, headers: { authorization: "Bearer token" } });
  let error;
  csrf(req, mockRes(), value => {
    error = value;
  });
  assert.equal(error, undefined);
});

test("rate limiter returns 429 after configured limit", () => {
  const middleware = rateLimit({ max: 2, windowMs: 60_000, scope: `test-${Date.now()}` });
  const req = mockReq();
  for (let i = 0; i < 2; i++) {
    let error;
    middleware(req, mockRes(), value => {
      error = value;
    });
    assert.equal(error, undefined);
  }
  let error;
  middleware(req, mockRes(), value => {
    error = value;
  });
  assert.equal(error?.statusCode, 429);
  assert.equal(error?.i18nKey, "errors.rate_limited");
});
