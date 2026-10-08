const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const migrations = require("../../services/migrations");
const health = require("../../services/health");
test("readiness refuses a connected database when migration compatibility is blocked", () => {
  const original = migrations.readiness;
  const oldState = mongoose.connection.readyState;
  try {
    mongoose.connection.readyState = 1;
    migrations.readiness = () => ({ initialized: true, ready: false, reason: "migration_checksum_drift" });
    assert.equal(health.ready().ready, false);
    assert.equal(health.ready().checks.migrations, "migration_checksum_drift");
    migrations.readiness = () => ({ initialized: true, ready: true, reason: "compatible" });
    assert.equal(health.ready().ready, true);
    mongoose.connection.readyState = 0;
    assert.equal(health.ready().ready, false);
  } finally {
    migrations.readiness = original;
    mongoose.connection.readyState = oldState;
  }
});
