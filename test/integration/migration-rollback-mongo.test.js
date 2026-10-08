const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const mongoose = require("mongoose");
const Model = require("../../models/CoreMigration");
const execute = promisify(execFile);
const uri = process.env.MONGO_URI || "";
test(
  "rollback CLI reads actual history and blocks partial, newer, drifted or missing target schema",
  {
    skip: uri !== "mongodb://127.0.0.1:27017/app_ci" && "requires disposable app_ci MongoDB",
    timeout: 30000
  },
  async () => {
    const dbUri = uri.replace(/app_ci$/, "app_ci_rollback_" + crypto.randomUUID().replaceAll("-", ""));
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "rollback-manifest-"));
    const file = path.join(root, "manifest");
    const id = "20261008_001_fixture",
      hash = "a".repeat(64);
    await fs.writeFile(file, id + " " + hash + "\n");
    await mongoose.connect(dbUri);
    const check = () =>
      execute(process.execPath, [path.resolve(__dirname, "../../scripts/check-migration-rollback.js"), file], {
        env: { ...process.env, MONGO_URI: dbUri },
        timeout: 15000
      });
    try {
      await Model.create({ migrationId: id, checksum: hash, status: "applied" });
      const before = JSON.stringify(await Model.find({}).lean());
      assert.match((await check()).stdout, /PASS/);
      assert.equal(JSON.stringify(await Model.find({}).lean()), before);
      await Model.create({ migrationId: "20271008_001_future", checksum: hash, status: "applied" });
      await assert.rejects(check(), error => error.stderr.includes("migration_schema_newer_than_source"));
      await Model.deleteOne({ migrationId: "20271008_001_future" });
      await Model.updateOne({ migrationId: id }, { $set: { checksum: "b".repeat(64) } });
      await assert.rejects(check(), error => error.stderr.includes("migration_checksum_drift"));
      for (const status of ["running", "failed", "interrupted"]) {
        await Model.updateOne({ migrationId: id }, { $set: { checksum: hash, status } });
        await assert.rejects(check(), error => error.stderr.includes("migration_recovery_required"));
        assert.equal((await Model.findOne({ migrationId: id })).status, status);
      }
      await Model.deleteMany({});
      await assert.rejects(check(), error => error.stderr.includes("migration_pending"));
      await fs.writeFile(file, "bad manifest");
      await assert.rejects(check(), error => error.stderr.includes("migration_manifest_invalid"));
    } finally {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(root, { recursive: true, force: true });
    }
  }
);
