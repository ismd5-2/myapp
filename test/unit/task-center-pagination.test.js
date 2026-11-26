const test = require("node:test");
const assert = require("node:assert/strict");
const pagination = require("../../services/tasks/pagination");

test("cursor is signed and bound to its normalized filter fingerprint", () => {
  const fingerprint = pagination.filterFingerprint({ status: ["running"], user: "u1" });
  const cursor = pagination.encodeCursor({
    t: Date.now(),
    f: fingerprint,
    id: "507f1f77bcf86cd799439011",
    v: Date.now()
  });
  assert.equal(pagination.decodeCursor(cursor, { filterHash: fingerprint }).id, "507f1f77bcf86cd799439011");
  assert.throws(
    () => pagination.decodeCursor(cursor, { filterHash: "another-filter" }),
    error => error.code === "task_cursor_invalid"
  );
  const tampered = cursor.slice(0, -1) + (cursor.endsWith("A") ? "B" : "A");
  assert.throws(
    () => pagination.decodeCursor(tampered, { filterHash: fingerprint }),
    error => error.code === "task_cursor_invalid"
  );
});

test("filter fingerprints preserve regex scope and deterministic object key order", () => {
  assert.equal(pagination.filterFingerprint({ b: 2, a: 1 }), pagination.filterFingerprint({ a: 1, b: 2 }));
  assert.notEqual(
    pagination.filterFingerprint({ kind: /^cron\\./ }),
    pagination.filterFingerprint({ kind: /^email\\./ })
  );
});

test("production cursors fail closed without a strong configured secret", () => {
  const previous = {
    nodeEnv: process.env.NODE_ENV,
    cursor: process.env.TASK_CURSOR_SECRET,
    jwt: process.env.JWT_SECRET
  };
  try {
    process.env.NODE_ENV = "production";
    delete process.env.TASK_CURSOR_SECRET;
    delete process.env.JWT_SECRET;
    assert.throws(
      () => pagination.encodeCursor({}),
      error => error.code === "task_cursor_secret_unavailable"
    );
  } finally {
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.nodeEnv;
    if (previous.cursor === undefined) delete process.env.TASK_CURSOR_SECRET;
    else process.env.TASK_CURSOR_SECRET = previous.cursor;
    if (previous.jwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous.jwt;
  }
});

test("page limits reject zero, fractional and oversized requests", () => {
  assert.equal(pagination.pageLimit("50"), 50);
  assert.throws(
    () => pagination.pageLimit("0"),
    error => error.code === "task_limit_invalid"
  );
  assert.throws(
    () => pagination.pageLimit("1.5"),
    error => error.code === "task_limit_invalid"
  );
  assert.throws(
    () => pagination.pageLimit("101"),
    error => error.code === "task_limit_invalid"
  );
});
