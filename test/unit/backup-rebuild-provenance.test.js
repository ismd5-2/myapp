"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const sync = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

// Isolate this file's backup paths from all other test processes.
const root = sync.mkdtempSync(path.join(os.tmpdir(), "rebuild-proof-"));
process.env.BACKUP_ROOT = root;
process.env.BACKUP_ENCRYPTION_KEY = "12".repeat(32);
process.env.RELEASE_SHA = "a".repeat(40);
const backup = require("../../services/backup");
const control = require("../../services/backupControl");

async function artifact(directory, name) {
  const bytes = await fs.readFile(path.join(directory, name));
  return { path: name, bytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex") };
}

test("a rebuild plan binds signed source bytes separately from the verified inventory; legacy stays unsigned", async t => {
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  t.mock.method(require("../../services/disasterRecovery"), "resources", async () => ({ sufficient: true }));
  const id = "2087-11-12T00-00-00-000Z-123456";
  const directory = path.join(root, id);
  const source = path.join(root, "source-fixture");
  await fs.mkdir(path.join(directory, "mongodb"), { recursive: true });
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "package.json"), '{"version":"1.2.3"}');
  await fs.writeFile(path.join(source, "app.js"), "// source, not executed\n");
  execFileSync("tar", ["-czf", path.join(directory, "source.tar.gz"), "-C", source, "."]);
  execFileSync("tar", ["-czf", path.join(directory, "files.tar.gz"), "--files-from", "/dev/null"]);
  const database = { formatVersion: 2, encoding: "mongodb-ejson", checksumAlgorithm: "sha256", collections: [] };
  await fs.writeFile(path.join(directory, "mongodb/manifest.json"), JSON.stringify(database));
  const sourceArtifact = await artifact(directory, "source.tar.gz");
  const filesArtifact = await artifact(directory, "files.tar.gz");
  await fs.writeFile(
    path.join(directory, "backup.json"),
    JSON.stringify({ id, database, source: sourceArtifact, files: filesArtifact })
  );
  const names = ["backup.json", "mongodb/manifest.json", "source.tar.gz", "files.tar.gz"];
  await fs.writeFile(
    path.join(directory, "recovery.json"),
    JSON.stringify({
      version: 1,
      backupId: id,
      application: { version: "1.2.3", release: { releaseSha: "b".repeat(40) } },
      artifacts: await Promise.all(names.map(name => artifact(directory, name)))
    })
  );
  await control.signBackup(directory);
  const sourceInventory = await backup.verifyArchive(path.join(directory, "source.tar.gz"), {
    kind: "source",
    extract: true
  });
  await control.recordVerification(id, { success: true, sourceArchive: sourceInventory });

  const signed = await control.plan(id, "code");
  assert.equal(signed.allowed, true);
  assert.equal(signed.provenanceTrusted, true);
  assert.equal(signed.databaseRestorePolicy, null);
  assert.equal(signed.sourceArchiveSha256, sourceArtifact.sha256);
  assert.equal(signed.verification.result.sourceArchive.sha256, sourceInventory.sha256);
  assert.notEqual(signed.sourceArchiveSha256, sourceInventory.sha256);

  // A legacy bundle with no signature can still be freshly verified and used
  // with a retained image; the host must refuse rebuilding it after pruning.
  await fs.rm(path.join(directory, "signature.json"));
  await control.recordVerification(id, { success: true, sourceArchive: sourceInventory });
  const legacy = await control.plan(id, "code");
  assert.equal(legacy.allowed, true);
  assert.equal(legacy.provenanceTrusted, false);
  assert.equal(legacy.sourceArchiveSha256, sourceArtifact.sha256);

  // Data/files-only requests retain current code. Custom approvals bind the
  // exact normalized components, not merely the generic CUSTOM confirmation.
  const data = await control.plan(id, "full", ["database"]);
  assert.equal(data.scope, "custom");
  assert.equal(data.databaseRestorePolicy, "preserve-live-task-center-v1");
  assert.equal((await control.plan(id, "database")).databaseRestorePolicy, data.databaseRestorePolicy);
  assert.equal((await control.plan(id, "full")).databaseRestorePolicy, data.databaseRestorePolicy);
  assert.equal(data.target.release.releaseSha, "a".repeat(40));
  assert.equal((await control.plan(id, "runtime-files")).target.release.releaseSha, "a".repeat(40));
  assert.equal((await control.plan(id, "code")).target.release.releaseSha, "b".repeat(40));
  await assert.rejects(
    control.enqueue(
      id,
      "custom",
      data.confirmation,
      "owner",
      { digest: data.digest, currentSha: data.current.releaseSha, token: data.previewToken },
      ["code"]
    ),
    error => error.i18nKey === "admin.backup_preview_changed"
  );
  await assert.rejects(control.plan(id, "full", ["database", "database"]), /errors\.validation/);
  // Even a correctly signed pre-upgrade preview did not disclose the boundary.
  const oldToken = control.mac(
    JSON.stringify({
      purpose: "recovery-preview-v1",
      backupId: data.backupId,
      scope: data.scope,
      components: data.components,
      digest: data.digest,
      currentSha: data.current.releaseSha,
      targetSha: data.target.release.releaseSha
    })
  );
  await assert.rejects(
    control.enqueue(
      id,
      "custom",
      data.confirmation,
      "owner",
      { digest: data.digest, currentSha: data.current.releaseSha, token: oldToken },
      ["database"]
    ),
    error => error.i18nKey === "admin.backup_preview_changed"
  );
  await control.atomic(path.join(control.root(), "host.json"), { at: new Date().toISOString() });
  const job = await control.enqueue(
    id,
    "custom",
    data.confirmation,
    "owner",
    { digest: data.digest, currentSha: data.current.releaseSha, token: data.previewToken },
    ["database"]
  );
  const approved = await control.readRequest(job.id);
  assert.deepEqual(approved.components, ["database"]);
  assert.equal(approved.databaseRestorePolicy, data.databaseRestorePolicy);
  assert.equal(approved.targetSha, "a".repeat(40));
  assert.equal((await control.jobs()).find(item => item.id === job.id).scope, "custom");

  // Old manifests without per-collection checksums still bind the actual
  // NDJSON bytes in the verification receipt, even when counts do not change.
  const oldId = "2087-11-13T00-00-00-000Z-123456";
  const oldDir = path.join(root, oldId);
  await fs.mkdir(path.join(oldDir, "mongodb"), { recursive: true });
  const oldManifest = { formatVersion: 2, encoding: "mongodb-ejson", collections: [{ name: "audit", documents: 1 }] };
  await fs.writeFile(path.join(oldDir, "mongodb/manifest.json"), JSON.stringify(oldManifest));
  await fs.writeFile(path.join(oldDir, "backup.json"), JSON.stringify({ id: oldId, database: oldManifest }));
  await fs.writeFile(path.join(oldDir, "mongodb/audit.ndjson"), '{"value":"A"}\n');
  await fs.writeFile(path.join(oldDir, "mongodb/unlisted.ndjson"), "unrelated app-owned bytes");
  const footprint = await backup.snapshotFootprint(oldId);
  assert.equal(footprint.databaseBytes, Buffer.byteLength('{"value":"A"}\n'));
  assert.ok(footprint.files.includes("mongodb/audit.ndjson"));
  assert.ok(!footprint.files.includes("mongodb/unlisted.ndjson"));
  assert.ok(!footprint.files.includes("source.tar.gz"));
  await control.recordVerification(oldId, { success: true });
  assert.ok(await control.verification(oldId));
  const audit = path.join(oldDir, "mongodb/audit.ndjson");
  const saved = path.join(oldDir, "saved-audit");
  const beforeLink = await backup.inspect(oldId);
  await fs.rename(audit, saved);
  await fs.symlink(saved, audit);
  await assert.rejects(backup.snapshotFootprint(oldId, beforeLink), /invalid_snapshot_file/);
  await fs.unlink(audit);
  await fs.rename(saved, audit);
  await fs.writeFile(audit, '{"value":"B"}\n');
  assert.equal((await backup.inspect(oldId)).restorable, true);
  assert.equal(await control.verification(oldId), null);

  // Altering bytes, even with a self-declared replacement checksum, breaks the
  // authenticated recovery manifest and the existing verification receipt.
  await fs.appendFile(path.join(directory, "source.tar.gz"), "tampered");
  const altered = await artifact(directory, "source.tar.gz");
  await fs.writeFile(
    path.join(directory, "backup.json"),
    JSON.stringify({ id, database, source: altered, files: filesArtifact })
  );
  const damaged = await control.plan(id, "code");
  assert.equal(damaged.allowed, false);
  assert.equal(damaged.provenanceTrusted, false);
  assert.equal(damaged.verification, null);
  assert.ok(damaged.blockers.includes("invalid_backup"));
});
