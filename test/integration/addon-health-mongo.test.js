"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");
const Addon = require("../../models/Addon");
const governance = require("../../services/addons/governance");
const AppError = require("../../services/appError");
const uri = process.env.MONGO_URI || "";

test(
  "addon health counts overlapping failures once per attempt and only quarantines the matching revision once",
  { skip: !uri && "requires disposable app_ci MongoDB", timeout: 30000 },
  async t => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/app_ci(?:\?.*)?$/);
    await mongoose.connect(uri, { dbName: "app_ci_addon_health_" + randomUUID() });
    t.after(async () => {
      try {
        await mongoose.connection.dropDatabase();
      } finally {
        await mongoose.disconnect();
      }
    });
    const navigation = t.mock.method(require("../../services/addons/navigation"), "changed", () => {});
    const incident = t.mock.method(require("../../services/incidents"), "capture", async () => {});
    const audit = t.mock.method(require("../../services/audit"), "record", async () => {});
    t.mock.method(require("../../services/logger"), "error", () => {});
    const id = "health-atomic",
      digest = "a".repeat(64),
      previous = "b".repeat(64);
    const read = () => Addon.findById(id).lean();
    const fail = () => governance.markFailure(id, new Error("fixture"), "native", digest);
    await Addon.create({
      _id: id,
      digest,
      enabled: true,
      homepage: true,
      manifest: { version: "1.0.0" },
      health: { status: "degraded", failureCount: 4, consecutiveFailures: 2, windowStartedAt: new Date(0) }
    });

    // A late callback for old code cannot change the new revision.
    await governance.markFailure(id, new Error("old"), "worker", previous);
    await governance.markHealthy(id, previous, 4);
    await governance.markFailure(id, governance.capacityError(), "worker", digest);
    const initial = await read();
    assert.equal(initial.health.consecutiveFailures, 2);
    assert.equal(initial.health.failureCount, 4);
    assert.equal(initial.lastError, "");

    // A real execution error with the same HTTP status still counts.
    const budget = new AppError(429, "addons.budget_exceeded");
    const first = await governance.markFailure(id, budget, "worker", digest);
    assert.deepEqual(first, { quarantined: false, failures: 1 });
    await governance.markHealthy(id, digest, 4);
    const stale = await read();
    assert.equal(stale.health.status, "degraded");
    assert.equal(stale.health.failureCount, 5);
    assert.equal(stale.health.lastReason, "worker:addons.budget_exceeded");
    assert.equal(stale.lastError, "addons.execution_failed");
    assert.equal(stale.homepage, true);

    await governance.markHealthy(id, digest, 5);
    const healthy = await read();
    assert.equal(healthy.health.status, "healthy");
    assert.equal(healthy.health.consecutiveFailures, 0);
    const results = await Promise.all(Array.from({ length: 8 }, fail));
    assert.equal(results.filter(row => row.quarantined).length, 1);
    await governance.markHealthy(id, digest, 5 + governance.QUARANTINE_AFTER);
    const stopped = await read();
    assert.equal(stopped.homepage, false);
    assert.equal(stopped.health.status, "quarantined");
    assert.equal(stopped.health.consecutiveFailures, governance.QUARANTINE_AFTER);
    assert.equal(stopped.health.failureCount, 5 + governance.QUARANTINE_AFTER);
    assert.ok(stopped.health.quarantinedAt instanceof Date);
    assert.equal(navigation.mock.callCount(), 1);
    assert.equal(incident.mock.callCount(), 1);
    assert.equal(audit.mock.callCount(), 1);
    assert.equal(audit.mock.calls[0].arguments[1].action, "addon.quarantined");
  }
);
