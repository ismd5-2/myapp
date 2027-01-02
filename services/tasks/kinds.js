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
  // Supplemental CI observation kinds, outside the frozen 110-activity baseline.
  for (const legacy of [
    {
      id: "REALTIME-SERVICE",
      kind: "realtime.service",
      name: "Soketi",
      category: "application",
      priority: "P1",
      riskLevel: "high",
      telemetryMode: "operation"
    },
    {
      id: "REALTIME-POLICY",
      kind: "realtime.policy",
      name: "Realtime",
      category: "application",
      priority: "P1",
      riskLevel: "high",
      telemetryMode: "operation"
    },
    {
      id: "MIKA-AGENT",
      kind: "android.mika.run",
      name: "Mika AI Agent",
      category: "application",
      priority: "P1",
      riskLevel: "high",
      telemetryMode: "domain-adapter"
    },
    ...["export", "backfill"].map(name => ({
      id: "ANALYTICS-" + name.toUpperCase(),
      kind: "analytics." + name,
      name: "Analytics " + name,
      category: "application",
      priority: "P2",
      riskLevel: "low",
      telemetryMode: "operation"
    })),
    {
      id: "DATABASE-TRANSFER",
      kind: "database.transfer",
      name: "Database transfer",
      category: "database",
      priority: "P1",
      riskLevel: "high",
      telemetryMode: "operation"
    },
    {
      id: "URL-BLOCKLIST-SYNC",
      kind: "security.url_blocklist.sync",
      name: "URL Blocklist sync",
      category: "security",
      priority: "P1",
      riskLevel: "low",
      telemetryMode: "operation"
    },
    {
      id: "DOCKER-OPERATION",
      kind: "docker.operation",
      name: "Docker container operation",
      category: "infrastructure",
      priority: "P1",
      riskLevel: "high",
      telemetryMode: "domain-adapter"
    },
    {
      id: "BACKUP-UPLOAD-TRANSFER",
      kind: "backup.upload.transfer",
      name: "Backup upload",
      category: "backup",
      priority: "P1",
      riskLevel: "medium",
      telemetryMode: "operation"
    },
    {
      id: "VPS-OPERATION",
      kind: "vps.operation",
      name: "VPS operation",
      category: "infrastructure",
      priority: "P1",
      riskLevel: "high",
      telemetryMode: "domain-adapter"
    },
    {
      id: "CI-RESERVATION-OBSERVATION",
      kind: "ci.coordinator.reservation",
      name: "CI runner reservation",
      category: "update",
      priority: "P1",
      riskLevel: "medium",
      telemetryMode: "domain-adapter",
      capabilities: { cancel: false, retry: false, resume: false, archive: false }
    },
    {
      id: "CI-RECOVERY-OBSERVATION",
      kind: "ci.coordinator.recovery",
      name: "CI recovery recommendation",
      category: "update",
      priority: "P1",
      riskLevel: "medium",
      telemetryMode: "domain-adapter",
      capabilities: { cancel: false, retry: false, resume: false, archive: false }
    },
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
      id: "BACKUP-PREPARE",
      kind: "backup_prepare",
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
  // Supplement the historical 110-activity coverage baseline without relabeling
  // its static acceptance as runtime verification. LDR is read-only telemetry.
  for (const [operation, name, category] of [
    ["backup", "CI Lab: backup", "backup"],
    ["restore", "CI Lab: restore", "backup"],
    ["migration", "CI Lab: migration", "backup"],
    ["preflight", "CI Lab: preflight", "infrastructure"],
    ["runner", "CI Lab: runner recovery", "infrastructure"],
    ["drill", "CI Lab: disaster drill", "backup"]
  ]) {
    const kind = "lab.dr." + operation;
    if (!cache.has(kind))
      cache.set(
        kind,
        Object.freeze({
          id: "LDR-" + operation.toUpperCase(),
          kind,
          name,
          category,
          priority: "P0",
          riskLevel: operation === "preflight" ? "low" : "high",
          telemetryMode: "domain-adapter",
          coverage: "partial",
          enabled: true,
          runtimeVerified: false,
          capabilities: { cancel: false, retry: false, resume: false, archive: true }
        })
      );
  }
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
