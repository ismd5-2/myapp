"use strict";

const fs = require("node:fs/promises");
const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = require("node:fs").constants;
const path = require("node:path");
const mongoose = require("mongoose");
const { EJSON } = require("bson");
const { evaluateRestore } = require("./migrationCompatibility");

const maximumMigrationBytes = 16 * 1024 ** 2;
const failureStates = new Set([
  "migration_schema_newer_than_source",
  "migration_checksum_drift",
  "migration_recovery_required",
  "migration_records_invalid",
  "migration_pending"
]);

async function readJson(file) {
  const handle = await fs.open(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    if (!(await handle.stat()).isFile()) return null;
    const content = Buffer.alloc(131073);
    const { bytesRead } = await handle.read(content, 0, content.length);
    return bytesRead < content.length ? JSON.parse(content.toString("utf8", 0, bytesRead)) : null;
  } finally {
    await handle.close();
  }
}

function parseManifest(value) {
  if (typeof value !== "string" || value.length > 100000) return null;
  const rows = value.trim() ? value.trim().split("\n") : [];
  const files = rows.map(line => {
    const match = /^(\d{8}[_-][a-zA-Z0-9_-]+) ([a-f0-9]{64})$/.exec(line);
    return match && { id: match[1], checksum: match[2] };
  });
  return files.every(Boolean) && new Set(files.map(file => file.id)).size === files.length ? files : null;
}

async function backupRecords(info) {
  const entry = info.collections.find(item => item.name === "coremigrations");
  if (!entry) return [];
  const file = path.join(require("./backup").backupDirectory(info.id), "mongodb/coremigrations.ndjson");
  const handle = await fs.open(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maximumMigrationBytes || (entry.bytes !== undefined && stat.size !== entry.bytes))
      throw new Error("migration_records_invalid");
    const content = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await handle.read(content, 0, content.length);
    if (bytesRead !== stat.size) throw new Error("migration_records_invalid");
    const rows = content
      .toString("utf8", 0, bytesRead)
      .split("\n")
      .filter(line => line.trim());
    if (
      rows.length !== entry.documents ||
      rows.length > 10000 ||
      rows.some(line => Buffer.byteLength(line) > 1024 ** 2)
    )
      throw new Error("migration_records_invalid");
    return rows.map(line => EJSON.parse(line, { relaxed: false }));
  } finally {
    await handle.close();
  }
}

function compare(files, records) {
  if (!files || !records) return "unknown";
  if (records.length > 10000) return "migration_records_invalid";
  const result = evaluateRestore(files, records);
  return result.reason || (result.pending.length ? "migration_pending" : "compatible");
}

async function plan({
  controlRoot,
  currentSha,
  targetSha,
  selected,
  info,
  snapshot,
  snapshotAlreadyFrozen,
  capacity,
  now = Date.now()
}) {
  const unknown = { coordinator: "unknown", image: "unknown", migration: "unknown", disk: "unknown", blockers: [] };
  const host = await readJson(path.join(controlRoot, "host.json")).catch(() => null);
  const stamp = Date.parse(host?.at);
  if (!Number.isFinite(stamp) || stamp > now || now - stamp > 60000) return unknown;
  const preview = host.preview;
  const measured = Date.parse(preview?.at);
  if (
    !preview ||
    preview.releaseSha !== currentSha ||
    !Number.isFinite(measured) ||
    measured > now ||
    now - measured > 120000
  )
    return { ...unknown, coordinator: "observed" };

  const images = Array.isArray(preview.releases) ? preview.releases.slice(0, 3) : [];
  const current = images.find(row => row?.sha === currentSha);
  const target = images.find(row => row?.sha === targetSha);
  const targetStates = ["compatible", "unsupported", "pruned", "unknown"];
  const image = targetStates.includes(target?.image) ? target.image : "unknown";
  const currentFiles = parseManifest(current?.migrations);
  const targetFiles = parseManifest(target?.migrations);
  const migration = await (async () => {
    if (!info.restorable || !currentFiles || !targetFiles || !mongoose.connection.db) return "unknown";
    const live = await mongoose.connection.db.collection("coremigrations").find({}).limit(10001).toArray();
    const baseline = compare(currentFiles, live);
    if (baseline !== "compatible") return baseline;
    if (selected.database) return compare(targetFiles, await backupRecords(info));
    return compare(targetFiles, live);
  })().catch(error => (failureStates.has(error.message) ? error.message : "unknown"));

  const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
  const needed =
    (snapshotAlreadyFrozen ? 0 : (snapshot?.bytes ?? NaN)) + (capacity?.phases?.checkpointSnapshotBytes ?? NaN);
  const disk =
    nonnegative(needed) && nonnegative(preview.snapshotAvailable)
      ? needed <= preview.snapshotAvailable
        ? "measured"
        : "insufficient"
      : "unknown";
  const blockers = [];
  if (image === "unsupported") blockers.push("recovery_target_protocol_unsupported");
  if (disk === "insufficient") blockers.push("recovery_host_space_insufficient");
  if (failureStates.has(migration)) blockers.push(migration);
  const fields = ["source", "migration", "configuration", "image"];
  const changes = fields.every(key => nonnegative(target?.changes?.[key]))
    ? Object.fromEntries(fields.map(key => [key, target.changes[key]]))
    : null;
  const migrations =
    currentFiles && targetFiles ? require("./backupVersionDiff").compareMigrations(currentFiles, targetFiles) : null;
  return {
    coordinator: "observed",
    image,
    migration,
    disk,
    checkedAt: preview.at,
    blockers,
    ...(changes && { changes }),
    ...(migrations && { migrations })
  };
}

module.exports = { plan, parseManifest, compare };
