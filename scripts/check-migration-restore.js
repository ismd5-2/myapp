#!/usr/bin/env node
/**
 * BK14: restore-time database compatibility + migration preflight.
 *
 * Runs inside the resolved target image (deployed or built from backup source)
 * before the restore mutates data. It reads the target's migration manifest and
 * the current database migration records, then reports forward compatibility and
 * any pending migrations. A non-zero exit blocks the restore so the operator can
 * review and confirm before destructive writes.
 *
 * Usage: node scripts/check-migration-restore.js <migrations.target>
 * Output: "Restore migration compatibility: PASS" or throws a fixed reason code.
 */
const fs = require("node:fs");
const mongoose = require("mongoose");
const { evaluateRestore } = require("../services/migrationCompatibility");
(async () => {
  const text = fs.readFileSync(process.argv[2], "utf8").trim();
  const files = text
    ? text.split("\n").map(line => {
        const match = line.match(/^(\d{8}[_-][a-zA-Z0-9_-]+) ([a-f0-9]{64})$/);
        if (!match) throw new Error("migration_manifest_invalid");
        return { id: match[1], checksum: match[2] };
      })
    : [];
  if (new Set(files.map(file => file.id)).size !== files.length) throw new Error("migration_manifest_duplicate");
  await mongoose.connect(process.env.MONGO_URI, {
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 10000
  });
  const records = await mongoose.connection.db.collection("coremigrations").find({}).toArray();
  const result = evaluateRestore(files, records);
  if (result.reason) throw new Error(result.reason);
  // Pending migrations are informational: the restore will apply them. Report
  // the count so the operator can confirm; do not block on a clean forward path.
  const summary = { compatible: true, pending: result.pending.length };
  process.stdout.write("Restore migration compatibility: PASS " + JSON.stringify(summary) + "\n");
})()
  .catch(error => {
    process.stderr.write("Restore blocked: " + String(error.message || "migration_check_failed") + "\n");
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
