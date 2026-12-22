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

test("published migrations retain their identities, order and original checksums when new migrations are appended", () => {
  // Release history through 59a3ab4. Fix drift in source, never by refreshing this list.
  const published = [
    ["20261005_001_core_platform_foundations", "3c2ad00fc8a8cb40941fa776637ae11194c321ca0e6f197c684614aa035f87de"],
    ["20261005_002_retention_manager", "76ca3759a3deec16f76810f04723c5ae2d37e7d0d97b9209e2bf2de97f0790e8"],
    ["20261006_001_event_timeline", "d50c51ae47471b86ac5af5c651cc5fbd21ef37df2a1c860ef99c8b59ffc1ce39"],
    ["20261006_002_module_auto_recovery", "6e421963ec59cb659bc68fea661fddb365779848348e24226d7a83ff9a13bbef"],
    ["20261008_001_async_ownership", "263ab8f50256dec6933b0c08e46614fd606a8362094d4436d29ab4f47a692d35"],
    ["20261012_001_commerce_access", "3ee3d4e0ce45d6d5cc198110a374ee1bcc7891165788d8786b44bd2aa03a8f59"],
    ["20261012_002_affiliate_access", "d4f362a41c5659e93f9ecdc132258706132f61170faeb84552fa4199cf50a94d"],
    ["20261112_001_incident_center", "eb82917187a63e011b24fafb762282e5813414d509d543fa7d8fcf78fdd6b09e"],
    ["20261112_002_cleanup_cron", "e8702d8c6cb5bc0127fc6819ecdca235346296959b3ee49cd05b4b829cba1e32"],
    ["20261112_003_repair_center", "5b0a54f43e98aeeb85f7ca063fc078ccdf59a81c8ed933ec36c605a425bec7d4"],
    ["20261113_001_nginx_manager", "2904602b6d4f995bc82022ee9c49ce4185140463bb6a7fc9e5854ffabeddd333"],
    ["20261113_002_operations_upgrade", "b9df12f27f3868fc056a0c5317de29f231c6d82c6eea9532a8dbb158909cb4a6"],
    ["20261115_001_management_automation", "57001a7c98aef2736867a53d10ebe5f2fb1846d643914af6e5b534cc60977376"],
    ["20261120_001_support_tickets", "2f900cd4c83e65ffb069031ea765e82c93ca342f9b93221edb6b74e207868ff4"],
    ["20261120_002_support_knowledge", "7e45639bf3e525c7050bfa8ab0d02c2073e642028aacab3ab5b1a70fd4194975"],
    ["20261125_001_unified_task_center", "02fbe5d1ad78261da833b24036638b30f02215706f5419cb1d417c425964ea4e"],
    ["20261203_001_task_center_deletion", "ea44c0f614f6ca07e7ac2b0e9604a7b667cdb7844902f20dbe60deccd7c27224"],
    ["20261209_001_finish_release_checks", "2b4ea67611e8a9e0b9e5cae2d58969605b7259675ae5de721c8e28a0a0c72785"]
  ];
  const actual = migrations.discover().map(({ id, checksum }) => [id, checksum]);
  assert.deepEqual(actual.slice(0, published.length), published);
});
