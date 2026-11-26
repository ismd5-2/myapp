#!/usr/bin/env node
/**
 * Invoked by the host coordinator inside a pinned trusted application image.
 * The image itself comes from a normal release. If a target image was pruned,
 * the coordinator may rebuild it from independently verified canonical Git;
 * it never executes code or a Dockerfile from the uploaded backup.
 */
const mongoose = require("mongoose");
const fs = require("node:fs/promises");
const path = require("node:path");
const backup = require("../services/backup");
const control = require("../services/backupControl");
const { confirmationFor } = require("../services/backupFormat");
function output(value) {
  process.stdout.write("BACKUP_RECOVERY_RESULT " + JSON.stringify(value) + "\n");
}
async function main() {
  const [action, id, rollbackId] = process.argv.slice(2);
  // The coordinator mounts one root-owned frozen input at this fixed path.
  // Checkpoints and control files continue to use the ordinary backup volume.
  if (action === "protocol") {
    output({
      protocol: "quangit-backup-recovery",
      version: 3,
      frozenInput: true,
      frozenCheckpoint: true,
      databaseRestorePolicy: require("../services/backupFormat").DATABASE_RESTORE_POLICY
    });
    return;
  }
  if (process.env.QUANGIT_RECOVERY_SNAPSHOT_ID) {
    backup.useRecoverySnapshot(process.env.QUANGIT_RECOVERY_SNAPSHOT_ID);
    control.useRecoveryEnvelope();
  }
  if (process.env.QUANGIT_RECOVERY_CHECKPOINT_ID) {
    backup.useRecoveryCheckpoint(process.env.QUANGIT_RECOVERY_CHECKPOINT_ID);
  }
  await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false });
  await require("../services/config").load();
  if (action === "inspect") {
    const envelope = await control.readRequest(id, { envelope: true });
    const request = envelope.request;
    const plan = await control.plan(request.backupId, request.scope, request.components);
    if (!plan.allowed) throw new Error("recovery_preflight_blocked");
    const snapshot = await backup.snapshotFootprint(request.backupId);
    output({ request, plan, envelope, snapshot });
    return;
  }
  const request = await control.readRequest(id, { verifyDigest: action !== "rollback" });
  if (action === "verify-snapshot") {
    if (process.env.QUANGIT_RECOVERY_SNAPSHOT_ID !== request.backupId) throw new Error("recovery_snapshot_required");
    const result = await require("../services/backupVerification").verify(request.backupId);
    if (!result.success) throw new Error("recovery_verification_failed");
    output({ verified: true });
    return;
  }
  if (action === "checkpoint") {
    if (!/^[a-f0-9]{40}$/.test(rollbackId || "")) throw new Error("checkpoint_source_identity_required");
    const sourceArchive = path.join(control.root(), "source", id + ".tar.gz");
    const source = await backup.verifyArchive(sourceArchive, { kind: "source", extract: true });
    const application = {
      name: process.env.APP_NAME || "Application",
      version: source.applicationVersion,
      node: process.version,
      release: {
        releaseSha: rollbackId,
        coreVersion: source.applicationVersion,
        environment: process.env.NODE_ENV === "production" ? "production" : "test",
        identity: "known"
      }
    };
    const item = await backup.create({
      pruneAfter: false,
      reason: "pre-host-restore:" + id,
      sourceArchive,
      application
    });
    await fs.rm(sourceArchive, { force: true });
    const check = await backup.inspect(item.id);
    if (!check.recoveryReady || !check.provenance?.trusted) throw new Error("checkpoint_invalid");
    output({
      rollbackId: item.id,
      digest: await control.digest(item.id),
      snapshot: await backup.snapshotFootprint(item.id, check)
    });
    return;
  }
  if (action === "verify-checkpoint") {
    if (!rollbackId || process.env.QUANGIT_RECOVERY_CHECKPOINT_ID !== rollbackId)
      throw new Error("recovery_checkpoint_snapshot_required");
    const check = await backup.inspect(rollbackId);
    if (
      !check.recoveryReady ||
      !check.provenance?.trusted ||
      check.recovery?.application?.release?.releaseSha !== request.currentSha
    )
      throw new Error("checkpoint_invalid");
    const digest = await control.digest(rollbackId);
    const snapshot = await backup.snapshotFootprint(rollbackId, check);
    const verification = await require("../services/backupVerification").verify(rollbackId);
    if (!verification.success || digest !== (await control.digest(rollbackId))) throw new Error("checkpoint_invalid");
    output({ verified: true, digest, snapshot });
    return;
  }
  if (action === "apply") {
    if (!rollbackId || process.env.QUANGIT_RECOVERY_CHECKPOINT_ID !== rollbackId)
      throw new Error("recovery_checkpoint_snapshot_required");
    const selected = control.selection(request.scope, request.components);
    const expectedPolicy = selected.database ? require("../services/backupFormat").DATABASE_RESTORE_POLICY : null;
    if ((request.databaseRestorePolicy ?? null) !== expectedPolicy) throw new Error("backup_changed");
    // BK16: code-only restores skip data/files; runtime-files restores apply
    // runtime files without code; custom restores use the selected components.
    if (request.scope === "code") {
      output({ codeOnly: true });
      return;
    }
    if (request.scope === "runtime-files") {
      await require("../services/backupVerification").verify(request.backupId);
      const result = await backup.restore(request.backupId, confirmationFor(request.backupId), {
        files: true,
        code: false,
        database: false,
        checkpointId: rollbackId
      });
      output({ runtimeOnly: true, ...result });
      return;
    }
    if (request.scope === "custom" && Array.isArray(request.components)) {
      const components = new Set(request.components);
      await require("../services/backupVerification").verify(request.backupId);
      const result = await backup.restore(request.backupId, confirmationFor(request.backupId), {
        files: components.has("runtime-files") || components.has("full"),
        code: components.has("code") || components.has("full"),
        database: components.has("database") || components.has("full"),
        checkpointId: rollbackId
      });
      output({ components: [...components], ...result });
      return;
    }
    await require("../services/backupVerification").verify(request.backupId);
    const result = await backup.restore(request.backupId, confirmationFor(request.backupId), {
      files: request.scope === "full",
      checkpointId: rollbackId
    });
    // No success claim until the host has activated code and passed readiness.
    output(result);
    return;
  }
  if (action === "rollback") {
    if (
      !rollbackId ||
      process.env.QUANGIT_RECOVERY_CHECKPOINT_ID !== rollbackId ||
      !(await backup.inspect(rollbackId)).recoveryReady ||
      !(await backup.inspect(rollbackId)).provenance?.trusted
    )
      throw new Error("rollback_invalid");
    // Roll back only components the approved request could have changed. A
    // files-only failure must not drop/recreate unrelated business collections,
    // and a data-only failure must not overwrite the runtime volume.
    const selected = control.selection(request.scope, request.components);
    if (!selected.database && !selected.files) {
      output({ codeOnly: true });
      return;
    }
    const result = await backup.restore(rollbackId, confirmationFor(rollbackId), {
      files: selected.files,
      database: selected.database,
      checkpointId: rollbackId
    });
    output(result);
    return;
  }
  if (action === "maintenance") {
    await require("../services/config").set("maintenance", true, "boolean", "Recovery isolation");
    output({ maintenance: true });
    return;
  }
  if (action === "verified-data") {
    // Health is checked by the host; this checks the restored data under the selected source's schemas.
    const info = await backup.inspect(request.backupId);
    if (!info.restorable) throw new Error("restored_backup_invalid");
    output({ verified: true });
    return;
  }
  throw new Error("invalid_recovery_action");
}
main()
  .catch(error => {
    // Fixed codes only: neither driver diagnostics nor payloads enter host journals.
    const code = /^[a-z_]{1,80}$/.test(error.message || "") ? error.message : "recovery_action_failed";
    console.error(code);
    process.exitCode = 1;
  })
  .finally(async () => {
    await require("../services/realtimeCluster")
      .stop()
      .catch(() => {});
    await require("../services/cache")
      .stop()
      .catch(() => {});
    await mongoose.disconnect().catch(() => {});
    process.exit(process.exitCode || 0);
  });
