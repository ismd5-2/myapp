#!/usr/bin/env node
const fs = require("node:fs");
const mongoose = require("mongoose");
const { evaluate } = require("../services/migrationCompatibility");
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
  const result = evaluate(files, records);
  if (result.reason || result.pending.length) throw new Error(result.reason || "migration_pending");
  process.stdout.write("Rollback migration compatibility: PASS\n");
})()
  .catch(error => {
    process.stderr.write("Rollback blocked: " + String(error.message || "migration_check_failed") + "\n");
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
