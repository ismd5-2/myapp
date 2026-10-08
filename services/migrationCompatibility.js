// Shared by startup and deploy rollback; no hooks or database writes.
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
module.exports = { evaluate };
