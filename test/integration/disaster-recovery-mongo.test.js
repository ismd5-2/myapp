const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const mongoose = require("mongoose");
const backup = require("../../services/backup");
const verification = require("../../services/backupVerification");
const disasterRecovery = require("../../services/disasterRecovery");
const SystemTask = require("../../models/SystemTask");
const AuditLog = require("../../models/AuditLog");
const CoreEvent = require("../../models/CoreEvent");
const realtimeCluster = require("../../services/realtimeCluster");
const cache = require("../../services/cache");

const uri = process.env.MONGO_URI || "";
const canRun = /^mongodb:\/\/(?:127\.0\.0\.1|localhost|mongodb):27017\/app_ci$/.test(uri);

test(
  "P3 backup is DR-ready and restores Mongo/source/runtime in isolation",
  { skip: !canRun && "requires disposable app_ci MongoDB", timeout: 120000 },
  async () => {
    await mongoose.connect(uri, { dbName: "app_ci_p3_disaster_recovery" });
    await mongoose.connection.dropDatabase();
    let backupId = "";
    try {
      await mongoose.connection.db.collection("dr_probe").insertMany([
        { key: "alpha", value: 1 },
        { key: "beta", value: 2 }
      ]);

      const created = await backup.create({ pruneAfter: false, reason: "p3-integration" });
      backupId = created.id;

      const inspected = await backup.inspect(backupId);
      assert.equal(inspected.restorable, true);
      assert.equal(inspected.recoveryReady, true);
      assert.equal(inspected.sourceRestorable, true);
      assert.equal(inspected.filesRestorable, true);
      assert.deepEqual(inspected.recovery.runtimePaths, ["public/uploads", "public/custom", "addon-data"]);
      assert.equal(inspected.recovery.targets.rpoHours, Number(process.env.DR_RPO_HOURS || 24));
      assert.equal(inspected.recovery.targets.rtoMinutes, Number(process.env.DR_RTO_MINUTES || 120));

      const recoveryFile = path.join(backup.BACKUP_ROOT, backupId, "recovery.json");
      const recoveryText = await fs.readFile(recoveryFile, "utf8");
      const recovery = JSON.parse(recoveryText);
      assert.equal(recovery.version, 1);
      assert.equal(recovery.backupId, backupId);
      assert.equal(recovery.artifacts.length, 4);
      assert.ok(recovery.artifacts.every(item => /^[a-f0-9]{64}$/.test(item.sha256)));

      for (const secret of [
        process.env.JWT_SECRET,
        process.env.TOTP_ENCRYPTION_KEY,
        process.env.BACKUP_ENCRYPTION_KEY
      ]) {
        if (secret && secret.length >= 8) assert.equal(recoveryText.includes(secret), false);
      }

      const restored = await verification.verify(backupId);
      assert.equal(restored.success, true);
      assert.equal(restored.recoveryReady, true);
      assert.ok(restored.collections >= 1);
      assert.ok(restored.documents >= 2);
      assert.ok(restored.sourceArchive.entries > 0);
      assert.ok(restored.runtimeArchive.entries >= 3);

      const drill = await disasterRecovery.drill({ source: "local", backupId, scheduled: false });
      assert.equal(drill.status, "success");
      assert.equal(drill.recoveryReady, true);
      assert.equal(drill.rtoMet, true);
      assert.equal(await SystemTask.countDocuments({ kind: "disaster_recovery_drill", status: "success" }), 1);
      assert.equal(await AuditLog.countDocuments({ action: "disaster_recovery.drill", target: backupId }), 1);
      assert.equal(await CoreEvent.countDocuments({ name: "disaster_recovery.drill.completed" }), 1);

      const sourceArchive = path.join(backup.BACKUP_ROOT, backupId, "source.tar.gz");
      await fs.appendFile(sourceArchive, Buffer.from("tampered"));
      const tampered = await backup.inspect(backupId);
      assert.equal(tampered.restorable, false);
      assert.equal(tampered.recoveryReady, false);
      assert.equal(tampered.reason, "recovery_artifact_size_mismatch");
      assert.equal(tampered.artifact, "source.tar.gz");
    } finally {
      if (backupId) await backup.remove(backupId).catch(() => {});
      await realtimeCluster.stop().catch(() => {});
      await cache.stop().catch(() => {});
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
