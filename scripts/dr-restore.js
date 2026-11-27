#!/usr/bin/env node
const mongoose = require("mongoose");
const services = require("../services");
const { confirmationFor, safeBackupId } = require("../services/backupFormat");

function args() {
  const input = process.argv.slice(2);
  const read = name => {
    const index = input.indexOf(name);
    return index >= 0 ? input[index + 1] : "";
  };
  return {
    source: read("--source") === "offsite" ? "offsite" : "local",
    id: read("--id") || "latest",
    apply: input.includes("--apply"),
    confirmation: read("--confirm")
  };
}

async function select(source, id) {
  if (source === "offsite") {
    const items = await services.disasterRecovery.chooseBackup("offsite", id === "latest" ? "" : id);
    return items;
  }
  return services.disasterRecovery.chooseBackup("local", id === "latest" ? "" : id);
}

async function ensureLocal(source, id) {
  if (source !== "offsite") return id;
  const local = await services.backup.inspect(id);
  if (local.exists) return id;
  await services.backupOffsite.importBackup(id);
  return id;
}

async function main() {
  const options = args();
  if (options.id !== "latest" && !safeBackupId(options.id)) throw new Error("Invalid backup id");
  await mongoose.connect(process.env.MONGO_URI);
  await services.config.load();

  const id = await select(options.source, options.id);
  const localId = await ensureLocal(options.source, id);
  const inspect = await services.backup.inspect(localId);
  if (!inspect.restorable) throw new Error("Backup is not restorable: " + inspect.reason);

  const plan = {
    mode: options.apply ? "apply" : "dry-run",
    source: options.source,
    backupId: id,
    createdAt: inspect.createdAt,
    recoveryReady: inspect.recoveryReady,
    application: inspect.recovery?.application || null,
    targets: inspect.recovery?.targets || services.disasterRecovery.targets(),
    database: inspect.database,
    collections: inspect.collections.length,
    databaseRestorePolicy: require("../services/backupFormat").DATABASE_RESTORE_POLICY,
    taskCenterNote:
      "Task Center history remains live, or empty on a fresh database; retained projections are marked stale and a review notice persists. Review native jobs and external effects; maintenance does not necessarily stop workers.",
    runtimePaths: inspect.recovery?.runtimePaths || inspect.files?.paths || ["public/uploads", "public/custom"]
  };
  process.stdout.write(JSON.stringify(plan, null, 2) + "\n");

  if (!inspect.recoveryReady) throw new Error("Backup is not DR-ready; run a fresh P3 backup first");
  if (!options.apply) {
    process.stdout.write('Dry run complete. Add --apply --confirm "RESTORE CLEAN ENVIRONMENT" to restore.\n');
    return;
  }
  if (options.confirmation !== "RESTORE CLEAN ENVIRONMENT")
    throw new Error('Explicit confirmation required: --confirm "RESTORE CLEAN ENVIRONMENT"');

  const verification =
    options.source === "offsite"
      ? await services.backupOffsite.verify(id)
      : await require("../services/backupVerification").verify(id, { source: "local" });
  if (!verification.success || !verification.recoveryReady) throw new Error("Restore drill verification failed");

  const restored = await services.backup.restore(id, confirmationFor(id), { files: true });
  process.stdout.write(
    JSON.stringify(
      {
        restored: true,
        backupId: id,
        rollbackId: restored.rollbackId,
        maintenance: true,
        next: [
          "Restart the app container using the recovered source release.",
          "Check /api/system/health and /api/system/ready.",
          "Validate critical data and uploaded/addon files.",
          "Disable maintenance only after validation."
        ]
      },
      null,
      2
    ) + "\n"
  );
}

main()
  .catch(error => {
    process.stderr.write("DR restore failed: " + String(error?.message || error) + "\n");
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
