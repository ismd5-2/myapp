"use strict";
const permissions = require("../adminPermissions");

function canRead(user) {
  return permissions.can(user, "tasks.read") || permissions.can(user, "system.read");
}
function canReadCategory(user, category, kind = "") {
  if (permissions.can(user, "system.read")) return true;
  if (!canRead(user)) return false;
  const taskKind = String(kind || "");
  switch (String(category || "")) {
    case "backup":
      return permissions.can(user, "backups.read");
    case "update":
      return permissions.can(user, "updates.read");
    case "database":
      return permissions.can(user, "database.read");
    case "infrastructure":
      if (taskKind.startsWith("vps.") || taskKind.startsWith("fleet.")) return permissions.can(user, "vps.inspect");
      if (taskKind.startsWith("nginx.")) return permissions.can(user, "nginx.read");
      if (taskKind.startsWith("loadbalancer.")) return permissions.can(user, "loadbalancer.read");
      if (taskKind.startsWith("docker.")) return permissions.can(user, "docker.read");
      return false;
    case "storage":
      if (taskKind.startsWith("trash.") || taskKind.startsWith("studio.")) return permissions.can(user, "trash.read");
      return permissions.can(user, "storage.read");
    case "security":
      if (taskKind.startsWith("incident.")) return permissions.can(user, "incidents.read");
      if (taskKind.startsWith("repair.") || taskKind.startsWith("module.")) return permissions.can(user, "repair.read");
      return permissions.can(user, "security.read");
    case "application":
      if (taskKind.startsWith("cron")) return permissions.can(user, "cron.read");
      if (taskKind.startsWith("email") || taskKind.startsWith("smtp")) return permissions.can(user, "email.read");
      if (taskKind.startsWith("addon")) return permissions.can(user, "addons.manage");
      if (taskKind.startsWith("webhook") || taskKind.startsWith("event.delivery"))
        return permissions.can(user, "webhooks.read");
      if (taskKind.startsWith("analytics")) return permissions.can(user, "analytics.read");
      if (taskKind === "core.job") return permissions.can(user, "jobs.read");
      return false;
    default:
      return false;
  }
}
function queryScope(user) {
  if (permissions.can(user, "system.read")) return {};
  if (!canRead(user)) return { _id: { $exists: false } };
  const or = [];
  const category = (value, legacyKinds = []) => {
    or.push({ category: value });
    if (legacyKinds.length) or.push({ category: { $in: ["", null] }, kind: { $in: legacyKinds } });
  };
  if (permissions.can(user, "backups.read")) {
    category("backup", ["backup", "backup_verify", "backup_offsite", "backup_import", "disaster_recovery_drill"]);
    // Older v2 projections assigned this one legacy kind to "other".
    or.push({ category: "other", kind: "backup_import" });
  }
  if (permissions.can(user, "updates.read")) category("update", ["release_smoke"]);
  if (permissions.can(user, "database.read")) category("database", ["migration", "data_export", "data_import"]);
  if (permissions.can(user, "docker.read")) {
    or.push({ category: "infrastructure", kind: /^docker\./ });
    or.push({ category: { $in: ["", null] }, kind: { $in: ["docker.build"] } });
  }
  if (permissions.can(user, "vps.inspect")) or.push({ category: "infrastructure", kind: /^(vps|fleet)\./ });
  if (permissions.can(user, "nginx.read")) {
    or.push({ category: "infrastructure", kind: /^nginx\./ });
    or.push({ category: { $in: ["", null] }, kind: { $in: ["nginx"] } });
  }
  if (permissions.can(user, "loadbalancer.read")) or.push({ category: "infrastructure", kind: /^loadbalancer\./ });
  if (permissions.can(user, "storage.read")) {
    or.push({ category: "storage", kind: /^storage\./ });
    or.push({ category: { $in: ["", null] }, kind: { $in: ["storage.copy"] } });
  }
  if (permissions.can(user, "trash.read")) or.push({ category: "storage", kind: /^(trash|studio)\./ });
  if (permissions.can(user, "incidents.read")) or.push({ category: "security", kind: /^incident\./ });
  if (permissions.can(user, "repair.read")) {
    or.push({ category: "security", kind: /^(repair|module)\./ });
    or.push({ category: { $in: ["", null] }, kind: { $in: ["repair", "incident_repair", "module_auto_recovery"] } });
  }
  if (permissions.can(user, "security.read")) or.push({ category: "security", kind: /^(security|credential)\./ });
  if (permissions.can(user, "cron.read")) {
    or.push({ category: "application", kind: /^cron(\.|$)/ });
    or.push({ category: { $in: ["", null] }, kind: { $in: ["cron"] } });
  }
  if (permissions.can(user, "email.read")) or.push({ category: "application", kind: /^(email|smtp)(\.|_|$)/ });
  if (permissions.can(user, "addons.manage")) {
    or.push({ category: "application", kind: /^addon/ });
    or.push({ category: { $in: ["", null] }, kind: { $in: ["addon_install"] } });
  }
  if (permissions.can(user, "webhooks.read")) or.push({ category: "application", kind: /^(webhook|event\.delivery)/ });
  if (permissions.can(user, "analytics.read")) or.push({ category: "application", kind: /^analytics/ });
  if (permissions.can(user, "jobs.read")) or.push({ category: "application", kind: /^core\.job$/ });
  return or.length ? { $or: or } : { _id: { $exists: false } };
}
function canReadTask(user, task) {
  if (!task || !canRead(user)) return false;
  if (permissions.can(user, "system.read")) return true;
  const category = require("./kinds").categoryForTask(task);
  return canReadCategory(user, category, task.kind);
}
function canReadLogs(user, task) {
  return canReadTask(user, task) && (permissions.can(user, "tasks.logs.read") || permissions.can(user, "system.read"));
}
function canAct(user) {
  return permissions.can(user, "tasks.actions") || permissions.can(user, "system.write");
}
function canDiagnostics(user) {
  return permissions.can(user, "tasks.diagnostics") || permissions.can(user, "system.read");
}
function canCoverage(user) {
  return permissions.can(user, "tasks.coverage.read") || canRead(user);
}
function canSettings(user) {
  return permissions.can(user, "tasks.settings") || permissions.can(user, "system.write");
}
module.exports = {
  canRead,
  canReadCategory,
  queryScope,
  canReadTask,
  canReadLogs,
  canAct,
  canDiagnostics,
  canCoverage,
  canSettings
};
