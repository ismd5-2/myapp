#!/usr/bin/env node
"use strict";
/** Inner restore step for a fresh host. The installer must first verify/pin the
 * application image and its publisher/provenance; this tool never activates
 * containers, executes uploaded source or substitutes for those release gates. */
const fs = require("node:fs/promises"),
  path = require("node:path"),
  mongoose = require("mongoose");
const backup = require("../services/backup"),
  transfer = require("../services/backupTransfer"),
  control = require("../services/backupControl"),
  policy = require("../services/backupUploadPolicy");
function options(argv) {
  const names = {
      "--archive": "archive",
      "--sha256": "sha256",
      "--source-sha": "sourceSha",
      "--confirm": "confirmation"
    },
    out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = names[argv[i]];
    if (!name || !argv[i + 1] || out[name]) throw Error("invalid_arguments");
    out[name] = argv[i + 1];
  }
  if (
    !path.isAbsolute(out.archive || "") ||
    !/^[a-f0-9]{64}$/.test(out.sha256 || "") ||
    !/^[a-f0-9]{40}$/.test(out.sourceSha || "")
  )
    throw Error("explicit_archive_digest_and_release_required");
  return out;
}
function assertPoint(input, id, digest, createdAt) {
  if (input.backupId && id !== input.backupId) throw Error("portable_backup_id_mismatch");
  if (input.recoveryDigest && digest !== input.recoveryDigest) throw Error("portable_recovery_digest_mismatch");
  if (
    input.incidentAt &&
    (!Number.isFinite(Date.parse(createdAt)) || Date.parse(createdAt) > Date.parse(input.incidentAt))
  )
    throw Error("portable_recovery_point_after_incident");
}

async function run(input) {
  if (!process.env.BACKUP_ROOT || !path.isAbsolute(process.env.BACKUP_ROOT))
    throw Error("dedicated_backup_root_required");
  if (
    process.env.RELEASE_SHA !== input.sourceSha ||
    require("../services/releaseIdentity").current().releaseSha !== input.sourceSha
  )
    throw Error("trusted_image_release_mismatch");
  await mongoose.connect(process.env.MONGO_URI, { autoCreate: false, autoIndex: false });
  const dbName = mongoose.connection.name;
  if (
    !/^[A-Za-z0-9_-]{1,63}$/.test(dbName) ||
    ["admin", "local", "config"].includes(dbName) ||
    input.confirmation !== "FRESH_DATABASE_" + dbName
  )
    throw Error("fresh_database_confirmation_required");
  const root = path.resolve(process.env.BACKUP_ROOT);
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  if ((await fs.realpath(root)) !== root) throw Error("backup_root_symlink_refused");
  const journal = path.join(control.root(), "portable", input.sha256 + ".json");
  let state = null;
  try {
    const { signature, ...value } = JSON.parse(await fs.readFile(journal, "utf8"));
    if (
      !control.authentic(JSON.stringify(value), signature) ||
      value.sha256 !== input.sha256 ||
      value.sourceSha !== input.sourceSha ||
      value.database !== dbName
    )
      throw Error("portable_journal_identity_mismatch");
    assertPoint(input, value.backupId, value.recoveryDigest, value.recoveryCreatedAt);
    if (input.incidentAt && value.incidentAt !== input.incidentAt) throw Error("portable_incident_identity_mismatch");
    state = value;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const save = async phase => {
    state = { ...state, phase, updatedAt: new Date().toISOString() };
    await control.atomic(journal, { ...state, signature: control.mac(JSON.stringify(state)) });
  };
  const databaseRestorePolicy = require("../services/backupFormat").DATABASE_RESTORE_POLICY;
  const result = () => ({
    ...state,
    scope: "data-files-restored-activation-required",
    activationAuthorized: false,
    databaseRestorePolicy: state.databaseRestorePolicy || null,
    taskCenterNote:
      state.databaseRestorePolicy === databaseRestorePolicy
        ? "Task history and settings are not imported. Native tasks may be observed anew; reconcile jobs and external effects before activation."
        : "The prior restore policy is unknown. Review the existing database and checkpoint before activation."
  });
  if (state?.phase === "applied") return result();
  if (state?.phase === "applying") throw Error("restore_outcome_requires_review_checkpoint_" + state.checkpointId);
  // A partially prepared pre-upgrade journal did not approve this boundary.
  // It cannot be resumed under changed restore semantics without review.
  if (state && state.databaseRestorePolicy !== databaseRestorePolicy) throw Error("portable_restore_policy_changed");
  if (!state) {
    for (const item of await mongoose.connection.db.listCollections().toArray())
      if (await mongoose.connection.db.collection(item.name).findOne({}, { projection: { _id: 1 } }))
        throw Error("existing_database_refused");
    const stat = await fs.lstat(input.archive);
    if (!stat.isFile() || stat.isSymbolicLink()) throw Error("archive_regular_file_required");
    if ((await backup.checksumFile(input.archive)) !== input.sha256) throw Error("archive_digest_mismatch");
    const available = await policy.available(root);
    if (available <= 0) throw Error("insufficient_recovery_capacity");
    const stage = await fs.mkdtemp(path.join(root, ".portable-"));
    try {
      const id = await transfer.extract(input.archive, stage, {
        maxBytes: Math.min(policy.policy().maxExpandedBytes || Number.MAX_SAFE_INTEGER, available)
      });
      const info = await backup.inspectDirectory(path.join(stage, id), id);
      if (
        !info.recoveryReady ||
        !info.provenance.trusted ||
        info.recovery.application.release.releaseSha !== input.sourceSha ||
        info.recovery.application.version !== require("../package.json").version
      )
        throw Error("trusted_complete_matching_backup_required");
      const recoveryDigest = await backup.checksumFile(path.join(stage, id, "recovery.json"));
      assertPoint(input, id, recoveryDigest, info.createdAt);
      await fs.rename(path.join(stage, id), path.join(root, id));
      state = {
        version: 1,
        database: dbName,
        sha256: input.sha256,
        sourceSha: input.sourceSha,
        databaseRestorePolicy,
        backupId: id,
        backupDigest: await control.digest(id),
        recoveryDigest,
        ...(input.incidentAt ? { incidentAt: input.incidentAt } : {}),
        recoveryCreatedAt: info.createdAt,
        startedAt: new Date().toISOString()
      };
      await save("imported");
    } finally {
      await fs.rm(stage, { recursive: true, force: true });
    }
  }
  // The journal binds the extracted bytes as well as the original compressed
  // archive. On a resumed pre-apply phase, never silently trust modified
  // app-owned files or a partially prepared journal with no content digest.
  const assertApprovedBackup = async () => {
    if (!/^[a-f0-9]{64}$/.test(state.backupDigest || "")) throw Error("portable_backup_changed");
    let actual;
    try {
      actual = await control.digest(state.backupId);
    } catch {
      throw Error("portable_backup_changed");
    }
    if (actual !== state.backupDigest) throw Error("portable_backup_changed");
  };
  await assertApprovedBackup();
  await require("../services/config").load();
  if (state.phase === "imported") {
    await require("../services/backupVerification").verify(state.backupId);
    await assertApprovedBackup();
    await save("verified");
  }
  if (!state.checkpointId) {
    const checkpoint = await backup.create({ pruneAfter: false, reason: "pre-portable-fresh-restore" });
    state.checkpointId = checkpoint.id;
    await save("checkpointed");
  }
  await assertApprovedBackup();
  await save("applying");
  await backup.restore(state.backupId, require("../services/backupFormat").confirmationFor(state.backupId), {
    files: true,
    checkpointId: state.checkpointId
  });
  await save("applied");
  return result();
}
async function main() {
  try {
    const result = await run(options(process.argv.slice(2)));
    process.stdout.write("PORTABLE_RECOVERY_RESULT " + JSON.stringify(result) + "\n");
  } finally {
    await mongoose.disconnect();
  }
}
if (require.main === module)
  main().catch(error => {
    process.stderr.write(
      "Portable recovery blocked: " +
        String(error.code || error.message)
          .replace(/[\r\n]/g, " ")
          .slice(0, 200) +
        "\n"
    );
    process.exitCode = 1;
  });
module.exports = { options, run };
