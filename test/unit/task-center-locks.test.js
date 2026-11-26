"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const OperationLock = require("../../models/OperationLock");
const CoreJob = require("../../models/CoreJob");
const locks = require("../../services/tasks/locks");

function query(rows, captured) {
  return {
    select(fields) {
      captured.fields = fields;
      return this;
    },
    sort(value) {
      captured.sort = value;
      return this;
    },
    limit(value) {
      captured.limit = value;
      return this;
    },
    async lean() {
      return rows.slice(0, captured.limit);
    }
  };
}

test("lock inspector bounds both sources, sanitizes holders, and reports missing waiter telemetry", async t => {
  const operationLockQuery = {};
  const coreJobQuery = {};
  const now = Date.now();
  t.mock.method(OperationLock, "find", filter => {
    operationLockQuery.filter = filter;
    return query(
      [
        {
          _id: "backup",
          kind: "backup",
          owner: "worker-a",
          workerId: "worker-a",
          status: "held",
          lastSlot: 3,
          expiresAt: new Date(now + 60_000),
          runToken: "must-not-be-selected"
        },
        { _id: "storage", kind: "storage", owner: "worker-b", expiresAt: new Date(now - 60_000) }
      ],
      operationLockQuery
    );
  });
  t.mock.method(CoreJob, "find", filter => {
    coreJobQuery.filter = filter;
    return query(
      [
        {
          _id: "core-job-1",
          name: "backup-job",
          status: "running",
          workerId: "core-worker",
          targetNode: "node-a",
          leaseUntil: new Date(now + 60_000),
          lockedAt: new Date(now - 1_000)
        }
      ],
      coreJobQuery
    );
  });

  const result = await locks.inspect({ limit: 1, activeOnly: false });
  assert.equal(operationLockQuery.filter && Object.keys(operationLockQuery.filter).length, 0);
  assert.deepEqual(coreJobQuery.filter, { status: "running" });
  assert.equal(operationLockQuery.limit, 2);
  assert.equal(coreJobQuery.limit, 2);
  assert.equal(result.limit, 1);
  assert.equal(result.truncated, true);
  assert.deepEqual(result.counts, { operationLocks: 1, coreJobs: 1 });
  assert.deepEqual(result.waiterTelemetry, { available: false, reason: "native_waiter_telemetry_unavailable" });
  assert.equal(result.locks[0].leaseState, "active");
  assert.equal(result.locks[0].owner, "worker-a");
  assert.equal(result.locks[0].lastSlot, 3);
  assert.equal(Object.hasOwn(result.locks[0], "runToken"), false);
  assert.equal(result.jobs[0].leaseState, "active");
  assert.equal(result.jobs[0].nodeId, "node-a");
});

test("lock inspector applies an active-only filter and never selects fencing tokens", async t => {
  const operationLockQuery = {};
  const coreJobQuery = {};
  t.mock.method(OperationLock, "find", filter => {
    operationLockQuery.filter = filter;
    return query([], operationLockQuery);
  });
  t.mock.method(CoreJob, "find", filter => {
    coreJobQuery.filter = filter;
    return query([], coreJobQuery);
  });

  const result = await locks.inspect({ limit: 500, activeOnly: true });
  assert.deepEqual(Object.keys(operationLockQuery.filter), ["$or"]);
  assert.deepEqual(coreJobQuery.filter.status, "running");
  assert.ok(coreJobQuery.filter.leaseUntil.$gt instanceof Date);
  assert.equal(operationLockQuery.limit, 101);
  assert.equal(coreJobQuery.limit, 101);
  assert.equal(result.limit, 100);
  assert.equal(result.truncated, false);
  assert.doesNotMatch(operationLockQuery.fields, /runToken/);
});

test("lock lease state handles absent and expired telemetry without claiming a holder", () => {
  const now = new Date();
  assert.equal(locks.leaseState({}, now), "unknown");
  assert.equal(locks.leaseState({ leaseUntil: new Date(now.getTime() - 1) }, now), "expired");
  assert.equal(locks.leaseState({ expiresAt: new Date(now.getTime() + 1) }, now), "active");
});
