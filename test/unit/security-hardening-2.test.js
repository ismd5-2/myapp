const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("TOTP returns the matching time counter including in the adjacent window", () => {
  const totp = require("../../services/totp");
  const secret = totp.generateSecret();
  const now = Math.floor(Date.now() / 30000) * 30000 + 5000;
  const code = totp.totpAt(secret, now);
  const current = totp.verifyWithCounter(secret, code, 1, now);
  const replay = totp.verifyWithCounter(secret, code, 1, now + 30000);
  assert.equal(current.valid, true);
  assert.equal(current.counter, Math.floor(now / 30000));
  assert.deepEqual(replay, current);
  assert.equal(totp.verifyWithCounter(secret, "bad").valid, false);
});
test("CSRF rotation replaces the browser's double-submit token", () => {
  const csrf = require("../../middleware/csrf");
  const req = { cookies: { csrf_token: "old" } };
  const res = {
    locals: {},
    cookie(name, token) {
      this.token = token;
    }
  };
  csrf.rotateToken(req, res);
  assert.notEqual(res.token, "old");
  assert.equal(req.cookies.csrf_token, res.token);
  assert.equal(req.csrfToken(), res.token);
});
test("CSP restricts embedding, objects, forms and base URLs", () => {
  const policy = require("../../middleware/securityHeaders").buildPolicy();
  for (const directive of ["object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"])
    assert.ok(policy.includes(directive));
});
test("repository excludes archives and documents multi-instance rate limit", () => {
  assert.match(read(".gitignore"), /\*\.zip/);
  assert.ok(fs.existsSync(path.join(root, "docs/MIGRATION_COMPLETENESS.md")));
  assert.match(read("models/RateLimitHit.js"), /expireAfterSeconds: 0/);
  assert.match(read(".env.example"), /JSON_BODY_LIMIT=4mb/);
});
