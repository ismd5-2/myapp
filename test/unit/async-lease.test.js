const test = require("node:test");
const assert = require("node:assert/strict");
const lease = require("../../services/asyncLease");

test("lease renewal retains token and fails closed on ownership loss", async t => {
  let tick,
    matched = 1;
  const calls = [];
  t.mock.method(global, "setInterval", fn => {
    tick = fn;
    return { unref() {} };
  });
  t.mock.method(global, "clearInterval", () => {});
  const identity = lease.identity();
  const guard = lease.monitor(
    {
      updateOne: async (filter, update) => {
        calls.push({ filter, update });
        return { matchedCount: matched };
      }
    },
    { _id: "job", ...identity }
  );
  await tick();
  assert.equal(calls[0].filter.runToken, identity.runToken);
  assert.equal(calls[0].filter.workerId, identity.workerId);
  assert.ok(calls[0].filter.leaseUntil.$gt instanceof Date);
  guard.assert();
  matched = 0;
  await tick();
  assert.equal(guard.signal.aborted, true);
  assert.throws(guard.assert, /async_lease_lost/);
  await guard.close();
  await tick();
  assert.equal(calls.length, 2);
});

test("database error aborts lease and exposes a cooperative cancellation signal", async t => {
  let tick;
  t.mock.method(global, "setInterval", fn => {
    tick = fn;
    return { unref() {} };
  });
  t.mock.method(global, "clearInterval", () => {});
  const guard = lease.monitor(
    {
      updateOne: async () => {
        throw new Error("database down");
      }
    },
    { _id: "job", ...lease.identity() }
  );
  await tick();
  assert.equal(guard.signal.aborted, true);
  await guard.close();
});

test("assertLease rejects a locally expired lease even before heartbeat runs", async t => {
  t.mock.method(global, "setInterval", () => ({ unref() {} }));
  t.mock.method(global, "clearInterval", () => {});
  const guard = lease.monitor(
    { updateOne: async () => ({ matchedCount: 1 }) },
    { _id: "job", ...lease.identity(), leaseUntil: new Date(0) }
  );
  assert.throws(guard.assert, /async_lease_lost/);
  await guard.close();
});
