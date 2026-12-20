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
  const [action, id, rollbackId, componentList] = process.argv.slice(2);
  // The coordinator mounts one root-owned frozen input at this fixed path.
  // Checkpoints and control files continue to use the ordinary backup volume.
  if (action === "dispatch-policy") {
    output({ dispatchPolicy: require("../services/recoveryDispatch").policy });
    return;
  }
  if (action === "protocol") {
    output({
      protocol: "ismd5-backup-recovery",
      version: 4,
      frozenInput: true,
      frozenCheckpoint: true,
      databaseRestorePolicy: require("../services/backupFormat").DATABASE_RESTORE_POLICY
    });
    return;
  }
  const snapshotId = process.env.ISMD5_RECOVERY_SNAPSHOT_ID || process.env.QUANGIT_RECOVERY_SNAPSHOT_ID;
  if (snapshotId) {
    backup.useRecoverySnapshot(snapshotId);
    control.useRecoveryEnvelope();
  }
  const checkpointId = process.env.ISMD5_RECOVERY_CHECKPOINT_ID || process.env.QUANGIT_RECOVERY_CHECKPOINT_ID;
  if (checkpointId) {
    backup.useRecoveryCheckpoint(checkpointId);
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
    if (snapshotId !== request.backupId) throw new Error("recovery_snapshot_required");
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
      name: process.env.APP_NAME || "ISMD5",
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
    if (!rollbackId || checkpointId !== rollbackId) throw new Error("recovery_checkpoint_snapshot_required");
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
  if (action === "apply" || action === "rollback") {
    const applying = action === "apply";
    if (!rollbackId || checkpointId !== rollbackId)
      throw new Error(applying ? "recovery_checkpoint_snapshot_required" : "rollback_invalid");
    if (!applying) {
      const check = await backup.inspect(rollbackId);
      if (!check.recoveryReady || !check.provenance?.trusted) throw new Error("rollback_invalid");
    }
    const selected = control.selection(request.scope, request.components);
    const expectedPolicy = selected.database ? require("../services/backupFormat").DATABASE_RESTORE_POLICY : null;
    if (applying && (request.databaseRestorePolicy ?? null) !== expectedPolicy) throw new Error("backup_changed");

    const approved = [selected.files && "runtime-files", selected.database && "database"].filter(Boolean);
    const components = componentList === undefined ? approved : componentList.split(",");
    if (
      components.some(component => !approved.includes(component)) ||
      new Set(components).size !== components.length ||
      (applying && componentList !== undefined && components.length !== 1)
    ) {
      throw new Error("recovery_scope_invalid");
    }
    if (!components.length) {
      output({ codeOnly: true });
      return;
    }

    const files = components.includes("runtime-files");
    const database = components.includes("database");
    const backupId = applying ? request.backupId : rollbackId;
    if (applying) {
      const verification = await require("../services/backupVerification").verify(backupId);
      if (!verification.success) throw new Error("recovery_verification_failed");
    }
    const result = await backup.restore(backupId, confirmationFor(backupId), {
      files,
      database,
      checkpointId: rollbackId,
      ...(selected.partial && { partial: selected.partial, reverting: !applying }),
      // For split apply, persist the combined restore's notice before writing files.
      ...(applying && files && selected.database && !database ? { markDatabaseBoundary: true } : {})
    });
    output({
      ...(applying && componentList === undefined && request.scope === "runtime-files" ? { runtimeOnly: true } : {}),
      ...(applying && componentList === undefined && request.scope === "custom"
        ? { components: request.components }
        : {}),
      ...result
    });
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
