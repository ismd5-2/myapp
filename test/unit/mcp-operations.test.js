"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
test("Repair preview honors MongoDB defaults, conflicts and unreadable models without writing a plan", async t => {
  const source = require("../../services/repairTools");
  const inspect = options =>
    source.indexPlan({
      schema: { indexes: () => [[{ age: 1 }, { unique: false, sparse: false }]] },
      collection: { indexes: async () => [{ key: { age: 1 }, name: "age_1", ...options }] }
    });
  assert.equal((await inspect({})).conflicts.length, 0);
  assert.equal((await inspect({ unique: true })).conflicts.length, 1);
  const snapshot = {
    checkedAt: new Date(),
    indexes: { models: [], candidateCount: 3, ttlDriftCount: 1, conflictCount: 0, extraCount: 0 }
  };
  t.mock.method(require("../../services/databaseHealth"), "snapshot", () => snapshot);
  const admin = { role: "admin", _id: "123" };
  const read = () => require("../../services/mcp/catalog").read(admin, { owner: "123", tool: "repair_preview" }, {});
  assert.equal((await read()).missing, 2);
  assert.equal((await read()).mayExpireData, true);
  snapshot.indexes.models.push({ error: "PRIVATE" });
  assert.equal((await read()).missing, null);
  assert.equal((await read()).diagnosis, "unavailable");
});
test("Signed-off attempts never inherit jobs or PR merge flags from another revision", async t => {
  const admin = { role: "admin", _id: "123" };
  const read = (tool, args) => require("../../services/mcp/catalog").read(admin, { owner: "123", tool }, args);
  const r = {
    repositoryId: 88,
    number: 5,
    state: "closed",
    merged: false,
    runId: 8,
    attempt: 3,
    sha: "e".repeat(40),
    attemptBound: true,
    total: 1,
    jobs: [{ status: "failure", steps: [{ name: "Private test suite", status: "failure" }] }]
  };
  t.mock.method(require("../../services/githubRepository"), "current", async () => ({ repositoryId: 88 }));
  t.mock.method(require("../../services/systemUpdates"), "run", async () => r);
  assert.equal((await read("github_pr_details", { number: 5 })).state, "closed");
  const request = attempt => read("github_ci_diagnostics", { runId: 8, attempt });
  assert.equal((await request(2)).bound, false);
  assert.deepEqual((await request(3)).failures, [{ job: 1, step: 1, group: "test" }]);
  r.repositoryId = 89;
  assert.equal((await request(3)).bound, false);
  assert.equal((await read("github_pr_details", { number: 5 })).state, "unknown");
});
const { trend } = require("../../services/mcp/metrics");
test("Trend projections reject stale, sparse and noisy series, preserving actual zero values", () => {
  const now = Date.now(),
    day = 86400000,
    latest = Array.from({ length: 13 }, (_, i) => [now - (12 - i) * day, i]);
  const run = rows => trend(rows, now, day, day);
  assert.equal(run(latest).nextDay, 13);
  assert.equal(run(latest.slice(0, 8)).nextDay, null);
  assert.equal(run(latest.slice(-5)).nextDay, null);
  assert.equal(run(latest.map(([t, v]) => [t, v % 2])).confidence, "weak");
  assert.equal(run(latest.map(([t]) => [t, 0])).nextDay, 0);
});
test("Drain preview excludes stale peers, workers and other environments", () => {
  const app = { role: "app", state: "active", ready: true, ref: "1", environment: "test" };
  const { maintenance } = require("../../services/mcp/infrastructure");
  assert.equal(
    maintenance(
      [
        app,
        { ...app, ref: "2", stale: true },
        { ...app, ref: "3", role: "worker" },
        { ...app, ref: "4", environment: "production" }
      ],
      "1"
    ).wouldDrainLast,
    true
  );
  assert.equal(maintenance([app, { ...app, ref: "2" }], "1").otherReady, 1);
});
