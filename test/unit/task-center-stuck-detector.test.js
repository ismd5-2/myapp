"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const SystemTask = require("../../models/SystemTask");
const detector = require("../../services/tasks/stuckDetector");

function makeQuery(rows, captured) {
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

test("stuck detector is bounded and does not classify a slow but heartbeating task as stuck", async t => {
  const now = new Date("2026-11-25T00:00:00.000Z");
  const old = new Date(now.getTime() - 2 * 60_000);
  const fresh = new Date(now.getTime() - 10_000);
  const fixtures = [
    {
      _id: "stale-run",
      kind: "core.job",
      category: "application",
      status: "running",
      stage: "Bearer private-stage-token",
      nodeId: "node-a",
      heartbeatAt: old,
      updatedAt: old,
      sourceNamespace: "core-job",
      sourceId: "job-1"
    },
    {
      _id: "slow-healthy",
      kind: "backup.verify",
      category: "backup",
      status: "running",
      stage: "still verifying",
      heartbeatAt: fresh,
      updatedAt: fresh
    },
    {
      _id: "no-heartbeat",
      kind: "cron.run",
      category: "application",
      status: "waiting",
      heartbeatAt: null,
      updatedAt: old
    },
    {
      _id: "terminal",
      kind: "backup.verify",
      category: "backup",
      status: "success",
      isTerminal: true,
      heartbeatAt: old,
      updatedAt: old
    }
  ];
  const captured = {};
  t.mock.method(SystemTask, "find", filter => {
    captured.filter = filter;
    const [scope, stateFilter, ageFilter] = filter.$and;
    const heartbeatCutoff = ageFilter.$or[0].heartbeatAt.$lte;
    const updateCutoff = ageFilter.$or[1].updatedAt.$lte;
    const rows = fixtures.filter(item => {
      const oldHeartbeat = item.heartbeatAt && item.heartbeatAt <= heartbeatCutoff;
      const missingHeartbeat = item.heartbeatAt === null && item.updatedAt <= updateCutoff;
      return (
        ["running", "waiting", "blocked", "unknown", "interrupted", "timed_out"].includes(item.status) &&
        item.isTerminal !== true &&
        (oldHeartbeat || missingHeartbeat)
      );
    });
    captured.scope = scope;
    captured.stateFilter = stateFilter;
    return makeQuery(rows, captured);
  });

  const result = await detector.scan({ filter: { nodeId: "node-a" }, now, graceMs: 1, limit: 10 });
  assert.deepEqual(captured.scope, { nodeId: "node-a" });
  assert.ok(captured.filter.$and[1].status.$in.includes("running"));
  assert.equal(captured.filter.$and[2].$or[0].heartbeatAt.$lte.toISOString(), "2026-11-24T23:59:00.000Z");
  assert.deepEqual(captured.sort, { updatedAt: 1 });
  assert.equal(captured.limit, 10);
  assert.equal(result.length, 2);
  assert.deepEqual(
    result.map(item => item.id),
    ["stale-run", "no-heartbeat"]
  );
  assert.equal(result[0].stage, "Bearer [REDACTED]");
  assert.equal(result[0].reason, "heartbeat_missing_or_old");
  assert.equal(result[1].reason, "heartbeat_missing_or_old");
});

test("stuck detector clamps grace and result limits to safe bounds", async t => {
  const captured = {};
  t.mock.method(SystemTask, "find", filter => {
    captured.filter = filter;
    return makeQuery([], captured);
  });
  const now = new Date("2026-11-25T00:00:00.000Z");
  await detector.scan({ now, graceMs: 999 * 24 * 60 * 60_000, limit: 9999 });
  assert.equal(captured.filter.$and[2].$or[0].heartbeatAt.$lte.toISOString(), "2026-11-24T00:00:00.000Z");
  assert.equal(captured.limit, detector.MAX_RESULTS);
  assert.match(captured.fields, /heartbeatAt/);
  assert.doesNotMatch(captured.fields, /metadata|result|runToken|secret/i);
});
