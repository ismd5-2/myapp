"use strict";

const { safeBackupId } = require("./backupFormat");
const config = require("./config");
const control = require("./backupControl");

async function localIds() {
  const directory = require("./backup").BACKUP_ROOT;
  const entries = await require("node:fs/promises")
    .readdir(directory, { withFileTypes: true })
    .catch(error => {
      if (error.code !== "ENOENT") throw error;
      return [];
    });
  return entries.filter(e => e.isDirectory() && safeBackupId(e.name)).map(e => e.name);
}

// Read summaries and signed receipts only. A receipt here is a past check,
// never authority to restore or delete the current files.
async function overview(activeIds) {
  const ids = (activeIds ? [...activeIds] : await localIds()).sort().reverse();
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
  const copy = config.get("backup_offsite_last_copy", null);
  const storage = require("./backupOffsite");
  const offsite = await storage.currentVerification().catch(() => null);
  const destination = storage.settings();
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
    offsite,
    lastCopy:
      destination.enabled &&
      destination.hasCredentials &&
      safeBackupId(copy?.id) &&
      copy.scope === require("./backupR2Trash").scope(destination)
        ? { id: copy.id, at: copy.at }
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
