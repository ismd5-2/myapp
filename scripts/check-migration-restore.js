#!/usr/bin/env node
/**
 * Read-only cutover check against the target Git migration manifest.
 *
 * Usage: node scripts/check-migration-restore.js <manifest> <live|backup> <job>
 * The backup mode requires the coordinator's fixed, read-only snapshot and
 * authenticated request. Pending, failed, duplicate or drifted records block
 * the cutover: the post-restore gate does not apply migrations automatically.
 */
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const readline = require("node:readline");
const mongoose = require("mongoose");
const { EJSON } = require("bson");
const { evaluateRestore } = require("../services/migrationCompatibility");

async function main() {
  const [manifest, mode = "live", job] = process.argv.slice(2);
  if (!["live", "backup"].includes(mode)) throw new Error("migration_check_mode_invalid");
  const text = (await fsp.readFile(manifest, "utf8")).trim();
  const files = text
    ? text.split("\n").map(line => {
        const match = line.match(/^(\d{8}[_-][a-zA-Z0-9_-]+) ([a-f0-9]{64})$/);
        if (!match) throw new Error("migration_manifest_invalid");
        return { id: match[1], checksum: match[2] };
      })
    : [];
  if (new Set(files.map(file => file.id)).size !== files.length) throw new Error("migration_manifest_duplicate");

  let records;
  if (mode === "backup") {
    const backup = require("../services/backup");
    const control = require("../services/backupControl");
    const snapshotId = process.env.ISMD5_RECOVERY_SNAPSHOT_ID || process.env.QUANGIT_RECOVERY_SNAPSHOT_ID;
    if (!snapshotId) throw new Error("recovery_snapshot_required");
    backup.useRecoverySnapshot(snapshotId);
    control.useRecoveryEnvelope();
    const request = await control.readRequest(job);
    if (request.backupId !== snapshotId) throw new Error("backup_changed");
    const info = await backup.inspect(snapshotId);
    if (!info.restorable) throw new Error("backup_changed");
    const entry = info.collections.find(item => item.name === "coremigrations");
    records = [];
    if (entry) {
      const file = path.join(backup.backupDirectory(snapshotId), "mongodb/coremigrations.ndjson");
      if ((await fsp.stat(file)).size > 16 * 1024 ** 2) throw new Error("migration_records_invalid");
      const lines = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
      for await (const line of lines) {
        if (!line.trim()) continue;
        if (Buffer.byteLength(line) > 1024 ** 2 || records.length >= 10000)
          throw new Error("migration_records_invalid");
        records.push(EJSON.parse(line, { relaxed: false }));
      }
      if (records.length !== entry.documents) throw new Error("migration_records_invalid");
    }
  } else {
    await mongoose.connect(process.env.MONGO_URI, {
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 10000
    });
    records = await mongoose.connection.db.collection("coremigrations").find({}).limit(10001).toArray();
    if (records.length > 10000) throw new Error("migration_records_invalid");
  }
  const result = evaluateRestore(files, records);
  if (result.reason || result.pending.length) throw new Error(result.reason || "migration_pending");
}
const jsonMode = process.argv.includes("--json");
main()
  .then(() => {
    if (jsonMode) process.stdout.write('MIGRATION_RESTORE_RESULT {"compatible":true}\n');
    else process.stdout.write("Restore migration compatibility: PASS\n");
  })
  .catch(error => {
    const reason = /^[a-z_]{1,80}$/.test(error.message || "") ? error.message : "migration_check_failed";
    if (jsonMode)
      process.stdout.write("MIGRATION_RESTORE_RESULT " + JSON.stringify({ compatible: false, reason }) + "\n");
    else {
      process.stderr.write("Restore blocked: " + reason + "\n");
      process.exitCode = 1;
    }
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
