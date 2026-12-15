#!/usr/bin/env node
"use strict";

const path = require("node:path");
const fs = require("node:fs/promises");
const mongoose = require("mongoose");
const offsite = require("../services/backupOffsite");
const backup = require("../services/backup");
const { safeBackupId } = require("../services/backupFormat");
const portable = require("./portable-recovery.cjs");

function options(argv) {
  const flags = {
    "--backup-id": "backupId",
    "--recovery-digest": "recoveryDigest",
    "--source-sha": "sourceSha",
    "--incident-at": "incidentAt",
    "--confirm": "confirmation"
  };
  const result = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = flags[argv[i]];
    if (!key || !argv[i + 1] || result[key]) throw new Error("invalid_r2_drill_arguments");
    result[key] = argv[i + 1];
  }
  if (
    !safeBackupId(result.backupId) ||
    !/^[a-f0-9]{64}$/.test(result.recoveryDigest || "") ||
    !/^[a-f0-9]{40}$/.test(result.sourceSha || "") ||
    !/^(?:\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.\d{1,3})?Z$/.test(result.incidentAt || "") ||
    !Number.isFinite(Date.parse(result.incidentAt)) ||
    Date.parse(result.incidentAt) > Date.now() ||
    !/^FRESH_DATABASE_[a-zA-Z0-9_-]{1,63}$/.test(result.confirmation || "")
  )
    throw new Error("invalid_r2_drill_arguments");
  return result;
}

async function run(input, { withArchive = offsite.withOffsiteArchive, restore = portable.run } = {}) {
  if (!process.env.BACKUP_ROOT || !path.isAbsolute(process.env.BACKUP_ROOT))
    throw new Error("dedicated_backup_root_required");
  if (
    process.env.RELEASE_SHA !== input.sourceSha ||
    require("../services/releaseIdentity").current().releaseSha !== input.sourceSha
  )
    throw new Error("trusted_image_release_mismatch");
  await fs.mkdir(process.env.BACKUP_ROOT, { recursive: true, mode: 0o700 });
  if ((await fs.realpath(process.env.BACKUP_ROOT)) !== path.resolve(process.env.BACKUP_ROOT))
    throw new Error("backup_root_symlink_refused");

  const started = Date.now();
  return withArchive(
    input.backupId,
    async (archive, _stage, remoteEvidence) => {
      const sha256 = await backup.checksumFile(archive);
      const restored = await restore({ ...input, archive, sha256 });
      const checkedAt = new Date();
      return {
        evidenceVersion: 1,
        scope: "r2-fresh-database-and-files",
        backupId: restored.backupId,
        recoveryDigest: restored.recoveryDigest,
        releaseSha: restored.sourceSha,
        backupSha256: sha256,
        ...(remoteEvidence && { remoteEvidence, keySet: require("../services/recoveryEvidence").keySet() }),
        pointAt: restored.recoveryCreatedAt,
        incidentAt: input.incidentAt,
        checkedAt: checkedAt.toISOString(),
        dataFilesRestoredAt: restored.updatedAt,
        rpoMs: Date.parse(input.incidentAt) - Date.parse(restored.recoveryCreatedAt),
        drillDurationMs: checkedAt.getTime() - started,
        dataFilesRtoMs: Date.parse(restored.updatedAt) - Date.parse(input.incidentAt),
        activationAuthorized: false,
        fullServiceRtoMs: null
      };
    },
    { requireR2Provider: true }
  );
}

if (require.main === module) {
  Promise.resolve()
    .then(() => run(options(process.argv.slice(2))))
    .then(result => process.stdout.write("R2_FRESH_RECOVERY " + JSON.stringify(result) + "\n"))
    .catch(error => {
      const code = /^[a-z][a-z0-9_]{2,100}$/.test(error?.message || "") ? error.message : "r2_fresh_recovery_failed";
      process.stderr.write(code + "\n");
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}

module.exports = { options, run };
