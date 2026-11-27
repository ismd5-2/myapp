"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../../scripts/portable-recovery.cjs"), "utf8");
const sha = "a".repeat(40);
const digest = "b".repeat(64);
const currentPolicy = "preserve-live-task-center-v1";

function fixture(state) {
  let writes = 0;
  const modules = {
    "node:fs/promises": {
      mkdir: async () => {},
      realpath: async value => value,
      readFile: async () => JSON.stringify({ ...state, signature: "valid" })
    },
    "node:path": require("node:path"),
    mongoose: { connect: async () => {}, connection: { name: "fresh_test", db: {} } },
    "../services/backup": { restore: async () => writes++ },
    "../services/backupTransfer": {},
    "../services/backupControl": {
      root: () => "/test/control",
      authentic: (_value, signature) => signature === "valid",
      digest: async () => "c".repeat(64)
    },
    "../services/backupUploadPolicy": {},
    "../services/backupFormat": { DATABASE_RESTORE_POLICY: currentPolicy },
    "../services/releaseIdentity": { current: () => ({ releaseSha: sha }) }
  };
  const module = { exports: {} };
  const requireMock = name => {
    if (!modules[name]) throw new Error("unexpected module " + name);
    return modules[name];
  };
  vm.runInNewContext(source, {
    module,
    require: requireMock,
    process: { env: { BACKUP_ROOT: "/test/backups", MONGO_URI: "unused", RELEASE_SHA: sha } }
  });
  const input = {
    archive: "/test/backup.tar.gz",
    sha256: digest,
    sourceSha: sha,
    confirmation: "FRESH_DATABASE_fresh_test"
  };
  return { run: () => module.exports.run(input), writes: () => writes };
}

const journal = phase => ({
  version: 1,
  database: "fresh_test",
  sha256: digest,
  sourceSha: sha,
  phase,
  checkpointId: "point"
});

test("old partially prepared portable journals fail closed and applying journals require review", async () => {
  for (const phase of ["imported", "verified", "checkpointed"]) {
    const f = fixture(journal(phase));
    await assert.rejects(f.run(), /portable_restore_policy_changed/);
    assert.equal(f.writes(), 0);
  }
  const applying = fixture(journal("applying"));
  await assert.rejects(applying.run(), /restore_outcome_requires_review_checkpoint_point/);
  assert.equal(applying.writes(), 0);
});

test("portable pre-apply phases reject missing or changed extracted backup bytes", async () => {
  for (const phase of ["imported", "verified", "checkpointed"]) {
    for (const backupDigest of [undefined, "d".repeat(64)]) {
      const f = fixture({ ...journal(phase), databaseRestorePolicy: currentPolicy, backupDigest });
      await assert.rejects(f.run(), /portable_backup_changed/);
      assert.equal(f.writes(), 0);
    }
  }
});

test("an old completed journal reports an unknown policy rather than claiming new semantics", async () => {
  const old = fixture(journal("applied"));
  const result = await old.run();
  assert.equal(result.activationAuthorized, false);
  assert.equal(result.databaseRestorePolicy, null);
  assert.match(result.taskCenterNote, /prior restore policy is unknown/i);
  assert.equal(old.writes(), 0);
  const current = fixture({ ...journal("applied"), databaseRestorePolicy: currentPolicy });
  const accepted = await current.run();
  assert.equal(accepted.databaseRestorePolicy, currentPolicy);
  assert.match(accepted.taskCenterNote, /not imported/i);
  assert.equal(current.writes(), 0);
});
