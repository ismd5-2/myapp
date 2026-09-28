const test = require("node:test");
const assert = require("node:assert/strict");
const audit = require("../../services/auditSanitizer");

test("audit sanitizer redacts sensitive values recursively", () => {
  const clean = audit.sanitize({
    password: "x",
    profile: { token: "y", name: "Quang" },
    api_key: "z",
    list: [{ secret: "a", safe: 1 }]
  });
  assert.equal(clean.password, audit.REDACTED);
  assert.equal(clean.profile.token, audit.REDACTED);
  assert.equal(clean.profile.name, "Quang");
  assert.equal(clean.api_key, audit.REDACTED);
  assert.equal(clean.list[0].secret, audit.REDACTED);
  assert.equal(clean.list[0].safe, 1);
});

test("audit IP normalization handles IPv4-mapped addresses", () => {
  assert.equal(audit.normalizeIp("::ffff:127.0.0.1"), "127.0.0.1");
  assert.equal(audit.normalizeIp("10.0.0.1, 10.0.0.2"), "10.0.0.1");
});

test("audit sanitizer truncates oversized metadata strings", () => {
  assert.ok(audit.sanitize("x".repeat(3000)).length < 2100);
});
