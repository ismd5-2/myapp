"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const scheduler = require("../../scripts/ci-lab-scheduled.cjs");
const r2 = require("../../scripts/ci-lab-r2.cjs");
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "qit-ldr-schedule-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const stageDir = path.join(root, "stage"),
    workRoot = path.join(root, "work");
  fs.mkdirSync(stageDir, { mode: 0o700 });
  fs.mkdirSync(workRoot, { mode: 0o700 });
  const c = {
    schema: 1,
    repositoryId: 78102345,
    expected: { repositoryId: 78102345, sha: "a".repeat(40) },
    recipient: "age1" + "a".repeat(58),
    checkout: path.join(root, "source"),
    stageDir,
    workRoot,
    allowlistFile: path.join(root, "allowlist"),
    uploadConfig: path.join(root, "upload"),
    restoreConfig: path.join(root, "restore"),
    maxLocalBytes: 256 * 1024 ** 2,
    enabled: true
  };
  let packs = 0,
    uploads = 0;
  const deps = {
    verifySource: () => {},
    pack(c, id, archive) {
      packs++;
      const cipher = Buffer.from("age-encryption.org/v1\nsynthetic");
      const identity = {
        backupId: id,
        sourceSha: c.expected.sha,
        sha256: createHash("sha256").update(cipher).digest("hex")
      };
      fs.writeFileSync(path.join(archive, "backup.age"), cipher, { mode: 0o600 });
      fs.writeFileSync(path.join(archive, "receipt.json"), JSON.stringify(r2.receipt(identity, cipher)), {
        mode: 0o600
      });
    },
    async upload() {
      uploads++;
      return { status: "uploaded-readback-only", completeMarker: false };
    }
  };
  const options = { kind: "daily", apply: true, now: Date.parse("2026-11-27T12:00:00Z") };
  return { c, deps, options, packs: () => packs, uploads: () => uploads };
}
test("daily plan and disabled scheduler never write or upload", async t => {
  const f = setup(t);
  assert.equal((await scheduler.run(f.c, { ...f.options, apply: false }, f.deps)).status, "plan-only");
  await assert.rejects(scheduler.run({ ...f.c, enabled: false }, f.options, f.deps), /disabled/);
  assert.equal(f.packs(), 0);
  assert.equal(f.uploads(), 0);
  assert.deepEqual(fs.readdirSync(f.c.workRoot), []);
});
test("retry reuses exact local archive and persists uncompleted upload result", async t => {
  const f = setup(t);
  const first = await scheduler.run(f.c, f.options, f.deps);
  const second = await scheduler.run(f.c, f.options, f.deps);
  assert.equal(first.backupId, "daily-20261127");
  assert.equal(second.attempt, 2);
  assert.equal(second.completeMarker, false);
  assert.equal(f.packs(), 1);
  assert.equal(f.uploads(), 2);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(f.c.workRoot, first.backupId, "state.json"))).status,
    "uploaded-readback-only"
  );
});
test("interrupted upload stays blocked and retry does not repack", async t => {
  const f = setup(t);
  await assert.rejects(
    scheduler.run(f.c, f.options, {
      ...f.deps,
      upload: async () => {
        throw Error("network");
      }
    })
  );
  const state = JSON.parse(fs.readFileSync(path.join(f.c.workRoot, "daily-20261127", "state.json")));
  assert.equal(state.status, "blocked");
  assert.equal(state.completeMarker, false);
  await scheduler.run(f.c, f.options, f.deps);
  assert.equal(f.packs(), 1);
});
test("stale lock, changed source and partial archive fail closed", async t => {
  const f = setup(t);
  const lock = path.join(f.c.workRoot, ".backup-lock");
  fs.writeFileSync(lock, "", { mode: 0o600 });
  await assert.rejects(scheduler.run(f.c, f.options, f.deps));
  fs.unlinkSync(lock);
  await scheduler.run(f.c, f.options, f.deps);
  await assert.rejects(
    scheduler.run({ ...f.c, expected: { ...f.c.expected, sha: "b".repeat(40) } }, f.options, f.deps),
    /identity_conflict/
  );
  fs.unlinkSync(path.join(f.c.workRoot, "daily-20261127", "archive", "receipt.json"));
  await assert.rejects(scheduler.run(f.c, f.options, f.deps), /partial_archive/);
});
