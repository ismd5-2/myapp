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

test("reviewed incident indexes preserve the original checksum and permit automatic startup only for that revision", () => {
  const file = migrations.discover().find(x => x.id === "20261112_001_incident_center");
  assert.ok(file);
  assert.equal(file.checksum, "eb82917187a63e011b24fafb762282e5813414d509d543fa7d8fcf78fdd6b09e");
  assert.equal(file.compatibility, "backward-compatible");
  assert.equal(file.rollbackSafe, false, "source rollback still requires the existing migration safety gate");
});
