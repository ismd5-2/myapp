const test = require("node:test");
const assert = require("node:assert/strict");
const securityHeaders = require("../../middleware/securityHeaders");
const cspReports = require("../../services/cspReports");

function mockRes() {
  const headers = {};
  return {
    headers,
    locals: {},
    set(name, value) {
      if (typeof name === "object") Object.assign(headers, name);
      else headers[name] = value;
      return this;
    }
  };
}

test("strict CSP uses a request nonce and removes unsafe script execution", () => {
  const policy = securityHeaders.buildPolicy({
    strictScript: true,
    nonce: "test-nonce",
    captcha: true
  });

  assert.match(policy, /script-src [^;]*'nonce-test-nonce'/);
  assert.match(policy, /script-src-attr 'none'/);
  assert.match(policy, /report-uri \/api\/security\/csp-report/);
  assert.match(policy, /https:\/\/www\.google\.com\/recaptcha\//);
  assert.match(policy, /https:\/\/challenges\.cloudflare\.com/);
  assert.doesNotMatch(policy, /'unsafe-eval'/);
  assert.doesNotMatch(policy, /script-src [^;]*'unsafe-inline'/);
});

test("legacy-compatible public CSP keeps inline scripts temporarily but never unsafe-eval", () => {
  const policy = securityHeaders.buildPolicy();
  assert.match(policy, /script-src [^;]*'unsafe-inline'/);
  assert.doesNotMatch(policy, /'unsafe-eval'/);
});

test("admin and auth responses get strict CSP with unique nonces", () => {
  const first = mockRes();
  securityHeaders({ path: "/admin" }, first, () => {});
  const second = mockRes();
  securityHeaders({ path: "/auth/login" }, second, () => {});

  for (const response of [first, second]) {
    assert.match(response.locals.cspNonce, /^[A-Za-z0-9+/]{24}$/);
    assert.match(response.headers["Content-Security-Policy"], /'nonce-[^']+'/);
    assert.doesNotMatch(response.headers["Content-Security-Policy"], /'unsafe-eval'/);
    assert.doesNotMatch(response.headers["Content-Security-Policy"], /script-src [^;]*'unsafe-inline'/);
  }
  assert.notEqual(first.locals.cspNonce, second.locals.cspNonce);
});

test("API responses use the strict no-inline script policy", () => {
  const res = mockRes();
  securityHeaders({ path: "/api/system/health" }, res, () => {});

  assert.match(res.headers["Content-Security-Policy"], /script-src-attr 'none'/);
  assert.doesNotMatch(res.headers["Content-Security-Policy"], /'unsafe-eval'/);
  assert.doesNotMatch(res.headers["Content-Security-Policy"], /script-src [^;]*'unsafe-inline'/);
});

test("public documents keep enforce compatibility and receive a stricter report-only candidate", () => {
  const res = mockRes();
  securityHeaders({ path: "/" }, res, () => {});

  assert.match(res.headers["Content-Security-Policy"], /script-src [^;]*'unsafe-inline'/);
  assert.doesNotMatch(res.headers["Content-Security-Policy"], /'unsafe-eval'/);
  assert.doesNotMatch(res.headers["Content-Security-Policy-Report-Only"], /script-src [^;]*'unsafe-inline'/);
  assert.match(res.headers["Content-Security-Policy-Report-Only"], /report-uri \/api\/security\/csp-report/);
});

test("CSP report collector strips query strings and aggregates fingerprints", () => {
  cspReports.clear();
  const payload = {
    "csp-report": {
      "document-uri": "https://quangit.pro/auth/login?token=secret",
      "effective-directive": "script-src-elem",
      "blocked-uri": "https://evil.invalid/payload.js?key=secret",
      "source-file": "https://quangit.pro/js/login-methods.js?v=3",
      disposition: "enforce",
      "status-code": 200
    }
  };

  cspReports.record(payload);
  cspReports.record(payload);
  const snapshot = cspReports.snapshot();

  assert.equal(snapshot.violations, 2);
  assert.equal(snapshot.fingerprints, 1);
  assert.equal(snapshot.items[0].count, 2);
  assert.equal(snapshot.items[0].document, "https://quangit.pro/auth/login");
  assert.equal(snapshot.items[0].blocked, "https://evil.invalid/payload.js");
  assert.equal(snapshot.items[0].source, "https://quangit.pro/js/login-methods.js");
  assert.doesNotMatch(JSON.stringify(snapshot), /secret/);
});

test("profile enforces strict script policy and public report shares the rendered nonce", () => {
  const profile = mockRes();
  securityHeaders({ path: "/profile" }, profile, () => {});
  // /profile is a protected mobile-shell route under the current navigation contract.
  assert.equal(profile.headers["X-App-CSP-Scope"], "protected");
  assert.doesNotMatch(profile.headers["Content-Security-Policy"], /script-src [^;]*'unsafe-inline'/);
  for (const path of ["/", "/share/notes/example", "/addons/notes"]) {
    const res = mockRes();
    securityHeaders({ path }, res, () => {});
    assert.equal(res.headers["X-App-CSP-Scope"], "appearance");
    assert.ok(res.locals.cspNonce);
    assert.ok(res.headers["Content-Security-Policy-Report-Only"].includes("'nonce-" + res.locals.cspNonce + "'"));
    assert.match(res.headers["Content-Security-Policy"], /script-src [^;]*'unsafe-inline'/);
  }
});
