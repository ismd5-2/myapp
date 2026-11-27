"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const backup = require("../../services/backup");
const operationLock = require("../../services/operationLock");
const writeGate = require("../../services/writeGate");

test("a backup lease cannot be reused or released before an unawaited capture settles", async t => {
  let released = false,
    rejectDrain,
    guard,
    excluded;
  const request = {};
  t.mock.method(operationLock, "run", async (kind, work) => {
    assert.equal(kind, "backup");
    try {
      return await work({ assert() {} });
    } finally {
      released = true;
    }
  });
  t.mock.method(writeGate, "drain", async value => {
    excluded = value;
    await new Promise((resolve, reject) => (rejectDrain = reject));
  });
  const result = backup.withCreateLease(lease => {
    guard = lease;
    void lease.create({ request });
    return "premature callback result";
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(excluded, request);
  assert.equal(released, false);
  assert.throws(() => guard.create(), /backup_create_reused/);
  rejectDrain(new Error("synthetic_drain_failure"));
  await assert.rejects(result, /synthetic_drain_failure/);
  assert.equal(released, true);
  assert.throws(() => guard.create(), /backup_create_reused/);
});

test("a lost external import fence aborts before any capture starts", async t => {
  let entered = false;
  t.mock.method(operationLock, "run", async (kind, work) => {
    assert.equal(kind, "backup");
    return work({ assert() {} });
  });
  await assert.rejects(
    backup.withCreateLease(
      () => {
        entered = true;
      },
      {
        assert: () => {
          throw new Error("import_lease_lost");
        }
      }
    ),
    /import_lease_lost/
  );
  assert.equal(entered, false);
});
