// Shared by startup, deploy rollback and restore preflight; no hooks or db writes.
//
// `evaluate` is the rollback-safety direction: every migration already applied
// in the database must exist in the target source with the same checksum.
//
// `evaluateRestore` is the restore/forward direction used by BK14: the target
// source's migrations must be compatible with the current database state, and
// any pending (not yet applied) migrations are reported so the operator can
// confirm before the restore mutates data.
function evaluate(files, records, { recoveryId } = {}) {
  const known = new Map(files.map(file => [file.id, file]));
  for (const record of records) {
    const file = known.get(record.migrationId);
    if (!file) return { reason: "migration_schema_newer_than_source", pending: [] };
    if (record.checksum !== file.checksum) return { reason: "migration_checksum_drift", pending: [] };
    if (record.status !== "applied" && record.migrationId !== recoveryId)
      return { reason: "migration_recovery_required", pending: [] };
  }
  return {
    reason: "",
    pending: files.filter(
      file => !records.some(record => record.migrationId === file.id && record.status === "applied")
    )
  };
}

function evaluateRestore(files, records) {
  const known = new Map(files.map(file => [file.id, file]));
  const applied = new Map(records.filter(r => r.status === "applied").map(r => [r.migrationId, r]));
  // Every migration in the target source must be known; unknown applied
  // migrations in the DB that the target does not define indicate schema drift.
  for (const record of records) {
    if (record.status === "applied" && !known.has(record.migrationId))
      return { reason: "migration_schema_newer_than_source", pending: [] };
    if (
      record.status === "applied" &&
      known.has(record.migrationId) &&
      record.checksum !== known.get(record.migrationId).checksum
    )
      return { reason: "migration_checksum_drift", pending: [] };
  }
  const pending = files.filter(file => !applied.has(file.id));
  return { reason: "", pending };
}

module.exports = { evaluate, evaluateRestore };
