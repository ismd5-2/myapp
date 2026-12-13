/**
 * Định dạng bản sao lưu: kiểm tra id an toàn, manifest và chuỗi xác nhận khi restore.
 */
const path = require("path");

const FORMAT_VERSION = 2;

// These operational collections must remain together when business data is
// rewound. In particular, an event sequence and its SystemTask counter cannot
// be restored independently. New backups omit them; old v2 archives may
// contain the later Task Center collections, which remain valid but are never
// applied to the live database. Keep the historical manifest prohibition for
// operationlocks/systemtasks separate from this broader restore boundary.
const PRESERVED_COLLECTIONS = Object.freeze([
  "operationlocks",
  "systemtasks",
  "taskevents",
  "tasksteps",
  "taskreconcilecheckpoints",
  "tasknotificationreceipts",
  "taskcentersettings",
  "workerpresences"
]);
const DATABASE_RESTORE_POLICY = "preserve-live-task-center-v1";
// A separate document in the preserved settings collection is a durable,
// conservative warning, not a restored or user-editable setting.
const TASK_CENTER_RESTORE_NOTICE_ID = "database-restore-review";
const preservedCollections = new Set(PRESERVED_COLLECTIONS);
const preservesCollection = name => preservedCollections.has(name);

function safeBackupId(value) {
  const id = String(value || "");
  if (!/^[0-9T.Z-]{10,64}$/.test(id) || path.basename(id) !== id) return null;
  return id;
}

function confirmationFor(id) {
  return `RESTORE ${id}`;
}

function validateManifest(manifest) {
  if (!manifest || typeof manifest !== "object") return { restorable: false, reason: "missing_manifest" };
  const version = Number(manifest.formatVersion || 1);
  if (version !== FORMAT_VERSION || manifest.encoding !== "mongodb-ejson")
    return { restorable: false, reason: "legacy_format", version };
  if (manifest.checksumAlgorithm && manifest.checksumAlgorithm !== "sha256")
    return { restorable: false, reason: "invalid_manifest", version };
  if (!Array.isArray(manifest.collections)) return { restorable: false, reason: "invalid_manifest", version };
  const names = new Set();
  const bad = manifest.collections.some(x => {
    if (
      !x ||
      !/^[A-Za-z0-9_.-]{1,120}$/.test(String(x.name || "")) ||
      !Number.isSafeInteger(x.documents) ||
      x.documents < 0 ||
      names.has(x.name) ||
      ["operationlocks", "systemtasks"].includes(x.name) ||
      (x.indexes !== undefined &&
        (!Array.isArray(x.indexes) ||
          x.indexes.length > 64 ||
          x.indexes.some(
            index => !index || typeof index.key !== "object" || !index.key || typeof index.name !== "string"
          ))) ||
      (x.options !== undefined && (!x.options || typeof x.options !== "object" || Array.isArray(x.options)))
    )
      return true;
    names.add(x.name);
    return (
      (manifest.checksumAlgorithm && manifest.checksumAlgorithm !== "sha256") ||
      (manifest.checksumAlgorithm === "sha256" &&
        (!/^[a-f0-9]{64}$/.test(x.sha256 || "") || !Number.isSafeInteger(x.bytes) || x.bytes < 0)) ||
      (x.sha256 !== undefined && !/^[a-f0-9]{64}$/.test(x.sha256)) ||
      (x.bytes !== undefined && (!Number.isSafeInteger(x.bytes) || x.bytes < 0))
    );
  });
  return bad ? { restorable: false, reason: "invalid_manifest", version } : { restorable: true, reason: null, version };
}

module.exports = {
  FORMAT_VERSION,
  PRESERVED_COLLECTIONS,
  DATABASE_RESTORE_POLICY,
  TASK_CENTER_RESTORE_NOTICE_ID,
  preservesCollection,
  safeBackupId,
  confirmationFor,
  validateManifest
};
