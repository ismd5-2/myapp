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

test("audit masks key/value secrets, URI credentials, dates and identifiers", () => {
  const mongoose = require("mongoose");
  const id = new mongoose.Types.ObjectId();
  const clean = audit.sanitize({
    key: "smtp_password",
    value: "hidden-password",
    createdAt: new Date("2026-10-04T00:00:00Z"),
    _id: id
  });
  assert.equal(clean.value, audit.REDACTED);
  assert.equal(clean.createdAt, "2026-10-04T00:00:00.000Z");
  assert.equal(clean._id, String(id));
  assert.doesNotMatch(audit.sanitize("mongodb://user:hidden-password@localhost/db"), /hidden-password/);
});
test("audit records changed secrets without retaining either raw value", () => {
  const changes = audit.changes(
    { key: "smtp_password", value: "old-secret" },
    { key: "smtp_password", value: "new-secret" }
  );
  assert.equal(changes.length, 1);
  assert.equal(changes[0].field, "value");
  assert.equal(changes[0].before, audit.REDACTED);
  assert.equal(changes[0].after, audit.REDACTED);
  assert.doesNotMatch(JSON.stringify(changes), /old-secret|new-secret/);
});
test("audit detects nested permissions and deletion while ignoring unchanged state", () => {
  assert.equal(
    audit.changes({ role: "user", permissions: { login: true } }, { role: "moderator", permissions: { login: false } })
      .length,
    2
  );
  assert.deepEqual(audit.changes({ role: "user" }, { role: "user" }), []);
  assert.equal(audit.changes({ name: "item" }, null)[0].after, null);
});
