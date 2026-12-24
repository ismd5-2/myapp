"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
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
