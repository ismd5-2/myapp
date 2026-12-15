"use strict";

const { safeBackupId } = require("./backupFormat");
const config = require("./config");
const control = require("./backupControl");

// Read summaries and signed receipts only. A receipt here is a past check,
// never authority to restore or delete the current files.
async function overview() {
  const directory = require("./backup").BACKUP_ROOT;
  const entries = await require("node:fs/promises")
    .readdir(directory, { withFileTypes: true })
    .catch(error => {
      if (error.code !== "ENOENT") throw error;
      return [];
    });
  const ids = entries
    .filter(e => e.isDirectory() && safeBackupId(e.name))
    .map(e => e.name)
    .sort()
    .reverse();
  let verified = null;
  for (const id of ids) {
    const receipt = await control.verificationReceipt(id);
    if (
      receipt?.result?.success === true &&
      receipt.result.recoveryReady === true &&
      receipt.archiveFingerprint &&
      (await control.canReplaceArchivedBackup(id))
    ) {
      verified = { id, checkedAt: receipt.checkedAt };
      break;
    }
  }
  const offsite = config.get("backup_offsite_last_verification", null);
  const destination = require("./backupOffsite").settings();
  const sameDestination =
    destination.enabled &&
    destination.hasCredentials &&
    offsite?.source === "offsite" &&
    offsite.remoteEvidence?.scope === require("./backupR2Trash").scope(destination);
  const active = (await control.jobs()).find(row =>
    ["queued", "running", "preflight", "applying", "rolling_back", "recovery_required"].includes(row.status)
  );
  const runtime = require("./releaseIdentity").current();
  return {
    checkedAt: new Date().toISOString(),
    runtime: { version: runtime.coreVersion, sha: runtime.releaseSha },
    dispatchHeld: await require("./recoveryDispatch").held(),
    latest: ids[0] || null,
    verified,
    offsite:
      sameDestination && offsite?.success === true && offsite.recoveryReady && safeBackupId(offsite.id)
        ? { id: offsite.id, checkedAt: offsite.checkedAt }
        : null,
    recovery: active
      ? {
          id: active.id,
          status: active.status,
          backupId: safeBackupId(active.backupId),
          checkpoint: safeBackupId(active.rollbackId)
        }
      : null
  };
}

module.exports = { overview };
