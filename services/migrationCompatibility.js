// Shared by startup, deploy rollback and restore preflight; no hooks or db writes.
//
// `evaluate` is the rollback-safety direction: every migration already applied
// in the database must exist in the target source with the same checksum.
//
// `evaluateRestore` checks the database that will actually be used after the
// restore (either the live database or the frozen backup), including failed or
// duplicate records. The host separately blocks pending migrations because its
// cutover gate does not automatically apply them.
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
  const seen = new Set();
  for (const record of records) {
    if (!record || typeof record.migrationId !== "string" || seen.has(record.migrationId))
      return { reason: "migration_records_invalid", pending: [] };
    seen.add(record.migrationId);
    if (record.direction && record.direction !== "up") return { reason: "migration_recovery_required", pending: [] };
  }
  return evaluate(files, records);
}

module.exports = { evaluate, evaluateRestore };
