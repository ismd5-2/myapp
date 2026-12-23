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
const { execFileSync } = require("node:child_process");

const uri = process.env.MONGO_URI || "";
const canRun = /^mongodb:\/\/(?:127\.0\.0\.1|localhost|mongodb):27017\/app_ci$/.test(uri);

test(
  "P3 backup is DR-ready and restores Mongo/source/runtime in isolation",
  { skip: !canRun && "requires disposable app_ci MongoDB", timeout: 120000 },
  async () => {
    await mongoose.connect(uri, { dbName: "app_ci_p3_disaster_recovery" });
    await mongoose.connection.dropDatabase();
    let backupId = "";
    const localeDir = path.join(__dirname, "../../locales/runtime");
    const localeFiles = ["managed.json", ".write-lock", ".managed-recovery-probe"];
    const originals = new Map();
    await fs.mkdir(localeDir, { recursive: true });
    for (const name of localeFiles)
      originals.set(
        name,
        await fs.readFile(path.join(localeDir, name)).catch(error => {
          if (error.code === "ENOENT") return null;
          throw error;
        })
      );
    const localeData = {
      version: 1,
      languages: { vi: { code: "vi", name: "Tiếng Việt", messages: { login: "Bản dịch backup" } } },
      keys: []
    };
    try {
      await mongoose.connection.db.collection("dr_probe").insertMany([
        { key: "alpha", value: 1 },
        { key: "beta", value: 2 }
      ]);

      await mongoose.connection.db.collection("configs").insertOne({
        key: "smtp_password",
        value: require("../../services/secretCrypto").encrypt("isolated-dr-probe"),
        type: "string"
      });
      await fs.writeFile(path.join(localeDir, "managed.json"), JSON.stringify(localeData));
      await fs.writeFile(path.join(localeDir, ".write-lock"), "transient lock");
      await fs.writeFile(path.join(localeDir, ".managed-recovery-probe"), "uncommitted draft");
      const created = await backup.create({ pruneAfter: false, reason: "p3-integration" });
      backupId = created.id;

      const inspected = await backup.inspect(backupId);
      assert.equal(inspected.restorable, true);
      assert.equal(inspected.recoveryReady, true);
      assert.equal(inspected.sourceRestorable, true);
      assert.equal(inspected.filesRestorable, true);
      assert.deepEqual(inspected.recovery.runtimePaths, [
        "public/uploads",
        "public/custom",
        "addon-data",
        "locales/runtime"
      ]);
      assert.equal(inspected.recovery.targets.rpoHours, Number(process.env.DR_RPO_HOURS || 24));
      assert.equal(inspected.recovery.targets.rtoMinutes, Number(process.env.DR_RTO_MINUTES || 120));

      const runtimeArchive = path.join(backup.BACKUP_ROOT, backupId, "files.tar.gz");
      const entries = execFileSync("tar", ["-tzf", runtimeArchive], { encoding: "utf8" }).split("\n");
      assert.ok(entries.includes("locales/runtime/managed.json"));
      assert.equal(entries.includes("locales/runtime/.write-lock"), false);
      assert.equal(
        entries.some(entry => entry.includes(".managed-")),
        false
      );
      assert.deepEqual(
        JSON.parse(
          execFileSync("tar", ["-xOzf", runtimeArchive, "locales/runtime/managed.json"], { encoding: "utf8" })
        ),
        localeData
      );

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
      assert.equal(restored.evidenceVersion, 2);
      assert.equal(restored.scope, "isolated-data-files-credentials");
      assert.equal(restored.serviceRecovery, "not_tested");
      assert.equal(restored.credentials.status, "verified");
      assert.ok(restored.credentials.encrypted >= 1);
      assert.equal(JSON.stringify(restored).includes("isolated-dr-probe"), false);
      assert.ok(restored.runtimeArchive.paths.every(item => /^[a-f0-9]{64}$/.test(item.sha256)));
      assert.ok(restored.runtimeArchive.paths.find(item => item.path === "locales/runtime").files >= 1);
      const previousKey = process.env.TOTP_ENCRYPTION_KEY;
      try {
        process.env.TOTP_ENCRYPTION_KEY = "d".repeat(64);
        await assert.rejects(verification.verify(backupId), /decryptability failed/);
      } finally {
        process.env.TOTP_ENCRYPTION_KEY = previousKey;
      }
      assert.equal(
        (await mongoose.connection.db.admin().listDatabases()).databases.some(item =>
          item.name.startsWith("app_verify_")
        ),
        false
      );
      const incomplete = { ...recovery, artifacts: recovery.artifacts.slice(1) };
      await fs.writeFile(recoveryFile, JSON.stringify(incomplete));
      assert.equal((await backup.inspect(backupId)).recoveryReady, false);
      await fs.writeFile(recoveryFile, recoveryText);

      const drill = await disasterRecovery.drill({ source: "local", backupId, scheduled: false });
      assert.equal(drill.status, "success");
      assert.equal(drill.recoveryReady, true);
      assert.equal(drill.rtoMet, true);
      const health = require("../../services/systemHealth");
      const { recovery: summary } = await health.refresh();
      assert.equal(summary.lastDrillAt, drill.checkedAt);
      assert.equal(summary.drillFresh, true);
      const report = await disasterRecovery.status();
      assert.equal(report.local.verified, true);
      assert.equal(report.local.verifiedRpoMet, true);
      assert.equal(report.offsite.rpoMet, false);
      assert.equal(report.escrow.state, "unknown");
      assert.equal(report.operations.state, "blocked");
      assert.equal(report.operations.serviceRto.state, "unknown");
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
      for (const [name, original] of originals) {
        if (original === null) await fs.rm(path.join(localeDir, name), { force: true });
        else await fs.writeFile(path.join(localeDir, name), original);
      }
      if (backupId) await backup.remove(backupId).catch(() => {});
      await realtimeCluster.stop().catch(() => {});
      await cache.stop().catch(() => {});
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);

test(
  "automatic drill restores encrypted offsite data separately and reuses only matching evidence",
  { skip: !canRun && "requires disposable app_ci MongoDB", timeout: 240000 },
  async t => {
    const offsite = require("../../services/backupOffsite");
    const config = require("../../services/config");
    const { S3Client } = require("@aws-sdk/client-s3");
    await mongoose.connect(uri, { dbName: "app_ci_automatic_recovery" });
    let backupId, archive, encrypted;
    try {
      await mongoose.connection.dropDatabase();
      await config.refresh();
      await mongoose.connection.db
        .collection("dr_probe")
        .insertOne({ name: "probe", payload: Buffer.alloc(256 * 1024) });
      backupId = (await backup.create({ pruneAfter: false, reason: "automatic-drill-test" })).id;
      archive = await backup.archive(backupId);
      encrypted = archive.path + ".enc";
      await offsite.encrypt(archive.path, encrypted);
      const size = (await fs.stat(encrypted)).size;
      const at = new Date();
      let downloads = 0;
      const settings = {
        backup_offsite_enabled: true,
        backup_s3_bucket: "example",
        backup_s3_access_key: "test",
        backup_s3_secret_key: "test",
        backup_s3_prefix: "fixture/",
        backup_s3_endpoint: ""
      };
      const get = config.get;
      t.mock.method(config, "get", (k, f) => settings[k] ?? get(k, f));
      t.mock.method(S3Client.prototype, "send", async command => {
        const head = { LastModified: at, ETag: '"fixture"', ContentLength: size };
        if (command.constructor.name === "ListObjectsV2Command")
          return { Contents: [{ ...head, Key: "fixture/" + backupId + ".qit.enc", Size: size }] };
        assert.equal(command.input.Key, "fixture/" + backupId + ".qit.enc");
        if (command.constructor.name === "HeadObjectCommand") return head;
        assert.equal(command.constructor.name, "GetObjectCommand");
        downloads++;
        return { ...head, Body: require("node:fs").createReadStream(encrypted) };
      });
      const first = await disasterRecovery.automaticDrill(() => {});
      assert.equal(first.offsite.status, "success");
      assert.equal(first.local.status, "success");
      const next = await disasterRecovery.automaticDrill(() => {});
      assert.equal(next.offsite.status, "already_verified");
      assert.equal(next.local.status, "already_verified");
      assert.equal(downloads, 1);
      assert.equal(await SystemTask.countDocuments({ kind: "disaster_recovery_drill", status: "success" }), 2);
      assert.equal(await mongoose.connection.db.collection("dr_probe").countDocuments(), 1);
    } finally {
      t.mock.restoreAll();
      if (encrypted) await fs.rm(encrypted, { force: true });
      if (archive) await archive.cleanup();
      if (backupId) await backup.remove(backupId).catch(() => {});
      await realtimeCluster.stop().catch(() => {});
      await cache.stop().catch(() => {});
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
