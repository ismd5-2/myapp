"use strict";
const fs = require("node:fs");
const path = require("node:path");
const manifestPath = path.join(__dirname, "../../config/task-coverage.json");
let cache;
function load() {
  if (cache) return cache;
  try {
    const json = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    cache = new Map((json.activities || []).map(item => [item.kind, Object.freeze(item)]));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    cache = new Map();
  }
  for (const legacy of [
    {
      id: "LEGACY-BACKUP",
      kind: "backup",
      category: "backup",
      priority: "P0",
      riskLevel: "high",
      telemetryMode: "operation"
    },
    {
      id: "LEGACY-BACKUP-VERIFY",
      kind: "backup_verify",
      category: "backup",
      priority: "P1",
      riskLevel: "low",
      telemetryMode: "operation"
    },
    {
      id: "LEGACY-BACKUP-OFFSITE",
      kind: "backup_offsite",
      category: "backup",
      priority: "P1",
      riskLevel: "medium",
      telemetryMode: "operation"
    },
    {
      id: "LEGACY-BACKUP-IMPORT",
      kind: "backup_import",
      category: "backup",
      priority: "P0",
      riskLevel: "high",
      telemetryMode: "operation"
    },
    {
      id: "LEGACY-ADDON-INSTALL",
      kind: "addon_install",
      category: "application",
      priority: "P1",
      riskLevel: "medium",
      telemetryMode: "operation"
    },
    {
      id: "LEGACY-ADMIN-EXPORT",
      kind: "admin_export",
      category: "application",
      priority: "P1",
      riskLevel: "low",
      telemetryMode: "operation"
    },
    {
      id: "LEGACY-RELEASE-SMOKE",
      kind: "release_smoke",
      category: "update",
      priority: "P0",
      riskLevel: "high",
      telemetryMode: "operation"
    },
    {
      id: "LEGACY-DISASTER-RECOVERY",
      kind: "disaster_recovery_drill",
      category: "backup",
      priority: "P0",
      riskLevel: "high",
      telemetryMode: "operation"
    },
    {
      id: "LEGACY-CRON",
      kind: "cron",
      category: "application",
      priority: "P1",
      riskLevel: "low",
      telemetryMode: "operation"
    }
  ])
    if (!cache.has(legacy.kind))
      cache.set(legacy.kind, Object.freeze({ ...legacy, coverage: "partial", enabled: true }));
  return cache;
}
function get(kind) {
  return load().get(String(kind || "")) || null;
}
function has(kind) {
  return Boolean(get(kind));
}
function list() {
  return [...load().values()];
}
function categoryFor(kind) {
  return get(kind)?.category || "other";
}
function categoryForTask(task) {
  // Early Task Center projections stored backup imports as "other" before
  // their legacy kind was registered. Preserve all other explicit categories.
  if (!task?.category || (task.kind === "backup_import" && task.category === "other")) return categoryFor(task?.kind);
  return task.category;
}
module.exports = {
  get,
  has,
  list,
  categoryFor,
  categoryForTask,
  reload() {
    cache = null;
    return load();
  }
};
