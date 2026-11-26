"use strict";
/** Host restore jobs are out-of-process and have no verified journal mount in this workspace. */
module.exports = {
  id: "backup-host",
  kinds: [
    "backup.restore.full",
    "backup.restore.database",
    "backup.restore.source",
    "backup.restore.components",
    "backup.restore.rollback"
  ],
  available: () => false,
  health: () => ({ available: false, reason: "host_journal_mount_and_trust_boundary_not_verified" }),
  async get() {
    return null;
  },
  async scan() {
    return {
      items: [],
      nextCursor: null,
      done: true,
      available: false,
      reason: "host_journal_mount_and_trust_boundary_not_verified"
    };
  }
};
