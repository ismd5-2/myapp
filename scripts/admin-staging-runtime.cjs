"use strict";
// Trusted image entrypoint. Only this lease's immutable Git snapshot and empty
// dedicated volumes enter /workspace; production files and credentials never do.
const fs = require("node:fs");
const path = require("node:path");
const preview = process.env.CODE_EDITOR_PREVIEW_SANDBOX === "true";
const seed = preview ? "/seed/current" : "/seed";
if (process.env.STAGING_SANDBOX !== "true" || !fs.existsSync(path.join(seed, "server.js")))
  throw new Error("staging_snapshot_required");
fs.cpSync(fs.realpathSync(seed), "/workspace", {
  recursive: true,
  dereference: false,
  filter: source => ![".env", ".git", "node_modules", "backups", "addon-data"].includes(path.basename(source))
});
fs.symlinkSync("/app/node_modules", "/workspace/node_modules", "dir");
process.chdir("/workspace");
process.env.ADMIN_OPERATIONS_ENABLED = "false";
async function start() {
  // Only this sandbox's brand-new database may receive maintenance migrations
  // automatically. Production startup retains its explicit migration gate.
  const mongoose = require("/workspace/node_modules/mongoose");
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  const fresh = !(await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).length;
  if (!/^staging_[a-f0-9]{32}$/.test(mongoose.connection.name) || (!preview && !fresh)) {
    throw new Error("staging_fresh_database_required");
  }
  if (fresh) {
    const migrations = require("/workspace/services/migrations");
    for (const migration of migrations.discover()) {
      await migrations.applyOne(migration.id, { confirmation: "MIGRATE " + migration.id });
    }
  }
  await require("/workspace/server.js").bootstrap();
}
start().catch(error => {
  process.stderr.write(String(error.message) + "\n");
  process.exit(1);
});
