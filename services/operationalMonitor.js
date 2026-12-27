const tls = require("tls");
const os = require("node:os");
const mongoose = require("mongoose");
const config = require("./config");
const logger = require("./logger");
const backup = require("./backup");
const AppError = require("./appError");
const OperationsCheck = require("../models/OperationsCheck");
const AlertSlot = require("../models/OperationsAlertSlot");
const CHECK_INTERVAL_MS = 5 * 60000;
const HISTORY_DAYS = 30;
let timer = null,
  pending = null,
  latest = null;
function settings() {
  return {
    enabled: config.get("operations_monitor_enabled", false) === true,
    backupHours: Number(config.get("operations_backup_hours", 48)),
    certificateDays: Number(config.get("operations_certificate_days", 14)),
    diskPercent: Number(config.get("operations_disk_percent", 90)),
    memoryPercent: Number(config.get("operations_memory_percent", 90))
  };
}
async function update(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (Object.hasOwn(input, "enabled") && typeof input.enabled !== "boolean")
  )
    throw new AppError(400, "errors.validation");
  const next = { ...settings(), ...input };
  for (const field of ["backupHours", "certificateDays", "diskPercent", "memoryPercent"])
    if (
      !Number.isFinite(Number(next[field])) ||
      Number(next[field]) <= 0 ||
      (field.endsWith("Percent") && Number(next[field]) > 100)
    )
      throw new AppError(400, "errors.validation");
  const names = {
    enabled: "operations_monitor_enabled",
    backupHours: "operations_backup_hours",
    certificateDays: "operations_certificate_days",
    diskPercent: "operations_disk_percent",
    memoryPercent: "operations_memory_percent"
  };
  await config.setMany(
    Object.entries(names).map(([field, key]) => ({
      key,
      value: field === "enabled" ? next[field] === true : Number(next[field]),
      type: field === "enabled" ? "boolean" : "number"
    }))
  );
  return settings();
}
function certificate() {
  let url;
  try {
    url = new URL(process.env.APP_URL);
  } catch {
    return Promise.resolve({ status: "unavailable" });
  }
  if (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    return Promise.resolve({ status: "development" });
  if (url.protocol !== "https:") return Promise.resolve({ status: "unavailable" });
  return new Promise(resolve => {
    let socket,
      finished = false;
    const done = value => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      socket?.destroy();
      resolve(value);
    };
    const timeout = setTimeout(() => done({ status: "unavailable" }), 5000);
    socket = tls.connect(
      { host: url.hostname, port: Number(url.port || 443), servername: url.hostname, rejectUnauthorized: true },
      () => {
        const cert = socket.getPeerCertificate();
        const at = new Date(cert.valid_to);
        done({
          status: socket.authorized ? "valid" : "invalid",
          expiresAt: Number.isFinite(at.getTime()) ? at.toISOString() : null,
          days: Math.floor((at.getTime() - Date.now()) / 86400000)
        });
      }
    );
    socket.once("error", error => done({ status: error.code === "CERT_HAS_EXPIRED" ? "expired" : "unavailable" }));
  });
}
async function alertIncident(code, now) {
  const slot = Math.floor(now / CHECK_INTERVAL_MS);
  const id = slot + ":" + code;
  try {
    await AlertSlot.create({ _id: id, expiresAt: new Date((slot + 2) * CHECK_INTERVAL_MS) });
  } catch (error) {
    if (error.code !== 11000) throw error;
    return (await AlertSlot.findById(id).maxTimeMS(2000).lean())?.incidentId;
  }
  const incident = await logger.error("operations." + code, { alert: true });
  if (!incident?._id) return null;
  const incidentId = String(incident._id);
  await AlertSlot.updateOne({ _id: id }, { $set: { incidentId } }, { maxTimeMS: 2000 }).catch(() => {});
  return incidentId;
}

async function history({ limit = 10, cursor } = {}) {
  const size = Number(limit);
  if (!Number.isInteger(size) || size < 1 || size > 50) throw new AppError(400, "errors.validation");
  if (cursor !== undefined && (typeof cursor !== "string" || !/^[a-f0-9]{24}$/.test(cursor)))
    throw new AppError(400, "errors.validation");
  if (mongoose.connection.readyState !== 1) return { available: false, items: [], nextCursor: null };
  try {
    const items = await OperationsCheck.find({
      checkedAt: { $gte: new Date(Date.now() - HISTORY_DAYS * 86400000) },
      ...(cursor ? { _id: { $lt: cursor } } : {})
    })
      .sort({ _id: -1 })
      .limit(size + 1)
      .maxTimeMS(2000)
      .lean();
    return {
      available: true,
      items: items.slice(0, size).map(item => ({ ...item.result, id: String(item._id), stored: true })),
      nextCursor: items.length > size ? String(items[size - 1]._id) : null
    };
  } catch {
    return { available: false, items: [], nextCursor: null };
  }
}

async function readLatest() {
  const { items } = await history({ limit: 1 });
  const stored = items[0];
  return !stored || Date.parse(latest?.checkedAt) > Date.parse(stored.checkedAt) ? latest : stored;
}

async function check({ trigger = "manual" } = {}) {
  if (pending) return pending;
  pending = (async () => {
    const policy = settings();
    const [healthResult, backupResult, sslResult, mailResult] = await Promise.allSettled([
      Promise.resolve().then(() => require("./systemHealth").snapshot()),
      Promise.resolve().then(() => backup.list({ readOnly: true, includeSize: false })),
      Promise.resolve().then(certificate),
      Promise.resolve().then(() => {
        if (mongoose.connection.readyState !== 1) throw new Error("mongodb_unavailable");
        return require("../models/EmailOutbox").countDocuments({ status: "failed" }).maxTimeMS(2000);
      })
    ]);
    const now = Date.now();
    const health = healthResult.value;
    const backups = backupResult.value || [];
    const ssl = sslResult.value || { status: "unavailable" };
    const failedMail = mailResult.value ?? null;
    const issues = [];
    const checks = {};
    const add = (key, status, data, issue) => {
      checks[key] = { status, ...data };
      if (issue) issues.push(issue);
    };
    for (const [key, limit] of [
      ["disk", policy.diskPercent],
      ["memory", policy.memoryPercent]
    ]) {
      const used = health?.[key]?.usedPercent;
      const exceeded = Number.isFinite(used) && used >= limit;
      add(
        key,
        !Number.isFinite(used) ? "unavailable" : exceeded ? "warning" : "ok",
        { value: used ?? null, limit },
        exceeded ? key + "_usage" : null
      );
    }
    const backupAt = backups.find(item => Number.isFinite(Date.parse(item.createdAt)))?.createdAt ?? null;
    const offsite = require("./backupOffsite").settings();
    const offsiteEnabled = offsite.enabled;
    const copy = config.get("backup_offsite_last_copy", null);
    const scope = require("./backupR2Trash").scope(offsite);
    const offsiteAt = copy ? (copy.scope === scope ? copy.at : null) : config.get("backup_offsite_last_success", null);
    for (const [key, at, available, enabled] of [
      ["backup", backupAt, backupResult.status === "fulfilled" && (!backups.length || !!backupAt), true],
      ["offsite_backup", offsiteAt, !offsiteAt || Number.isFinite(Date.parse(offsiteAt)), offsiteEnabled]
    ]) {
      const age = at ? Math.max(0, (now - Date.parse(at)) / 3600000) : null;
      const status = !enabled
        ? "skipped"
        : !available
          ? "unavailable"
          : age === null || age > policy.backupHours
            ? "warning"
            : "ok";
      add(
        key,
        status,
        { value: Number.isFinite(age) ? Math.round(age * 10) / 10 : null, limit: policy.backupHours },
        status === "warning" ? key + "_overdue" : null
      );
    }
    // Reuse the same incident slots across nodes. Missing or stale backups
    // already have a primary incident, so omit their dependent drill alert.
    const objective = require("./disasterRecovery").targets();
    for (const [location, enabled] of [
      ["local", true],
      ["offsite", offsiteEnabled]
    ]) {
      const last = config.get("dr_last_" + location + "_drill", null);
      if (
        !enabled ||
        (!last && process.env.DR_DRILL_ENABLED !== "true") ||
        checks[location === "local" ? "backup" : "offsite_backup"].status !== "ok"
      )
        continue;
      const age = (now - Date.parse(last?.recoveryCreatedAt)) / 3600000;
      const valid =
        last?.status === "success" &&
        last.source === location &&
        last.recoveryReady &&
        last.scope === "isolated-data-files-credentials" &&
        last.evidenceVersion === 2 &&
        (location === "offsite"
          ? last.remoteEvidence?.scope === scope
          : backups.some(row => row.id === last.backupId)) &&
        age >= 0 &&
        age <= objective.rpoHours;
      const key = location + "_drill";
      add(
        key,
        valid ? "ok" : "warning",
        { value: Number.isFinite(age) ? Math.round(age * 10) / 10 : null, limit: objective.rpoHours },
        valid ? null : key + "_overdue"
      );
    }
    if (policy.enabled && mongoose.connection.readyState === 1) {
      const storage = await require("./backupMaintenance")
        .disk()
        .catch(() => null);
      const tier = storage?.threshold;
      add(
        "backup_disk",
        !storage ? "unavailable" : tier ? "warning" : "ok",
        { value: storage ? Math.round(storage.percent) : null, limit: tier || 80 },
        tier >= 90 ? "backup_disk_" + tier : null
      );
      const evidence = await require("./recoveryOverview")
        .overview()
        .catch(() => null);
      const ready = evidence?.verified || evidence?.offsite;
      add(
        "backup_ready",
        !evidence ? "unavailable" : ready ? "ok" : "warning",
        { value: ready ? 1 : 0, limit: 1 },
        evidence && !ready ? "backup_not_ready" : null
      );
    }
    const certificateIssue =
      ssl.status === "expired"
        ? "certificate_expired"
        : ssl.status === "valid" && ssl.days <= policy.certificateDays
          ? "certificate_expiring"
          : null;
    const certificateStatus =
      ssl.status === "development"
        ? "skipped"
        : certificateIssue
          ? "warning"
          : ssl.status === "valid" && Number.isFinite(ssl.days)
            ? "ok"
            : "unavailable";
    add(
      "certificate",
      certificateStatus,
      { value: ssl.days ?? null, limit: policy.certificateDays },
      certificateIssue || (certificateStatus === "unavailable" ? "certificate_unavailable" : null)
    );
    add(
      "mail",
      failedMail === null ? "unavailable" : failedMail ? "warning" : "ok",
      { value: failedMail, limit: 0 },
      failedMail ? "email_delivery_failed" : null
    );
    const report = {
      checkedAt: new Date(now).toISOString(),
      source: String(process.env.CLUSTER_NODE_LABEL || os.hostname()).slice(0, 100),
      trigger,
      status: Object.values(checks).some(item => item.status === "unavailable")
        ? "partial"
        : issues.length
          ? "warning"
          : "ok",
      issues,
      checks,
      certificate: ssl,
      lastBackup: backupAt,
      failedMail,
      incidentIds: {}
    };
    let id = null;
    if (mongoose.connection.readyState === 1) {
      if (policy.enabled) {
        const incidentIds = await Promise.allSettled(issues.map(code => alertIncident(code, now)));
        for (const [index, result] of incidentIds.entries())
          if (result.status === "fulfilled" && result.value) report.incidentIds[issues[index]] = result.value;
      }
      try {
        const entry = await OperationsCheck.create({ checkedAt: new Date(now), result: report });
        id = String(entry._id);
      } catch (error) {
        logger.warn("operations.history_store_failed", { error });
      }
    }
    latest = { ...report, id, stored: id !== null };
    if (policy.enabled && id) require("./zaloBot/signals").emit("monitor", { source: report.source, issues, checks });
    require("./realtime").emitLocalPermission?.("system.read", "operations:changed", latest);
    return latest;
  })().finally(() => (pending = null));
  return pending;
}
function start(listenerPort) {
  if (timer) return;
  require("./dockerIncidents").start(() => settings().enabled);
  timer = setInterval(() => {
    const port = listenerPort?.();
    if (port)
      require("./userJourney")
        .run(port, true)
        .catch(() => logger.warn("journey.schedule_failed"));
    if (settings().enabled)
      check({ trigger: "scheduled" }).catch(error => logger.warn("operations.monitor_failed", { error }));
  }, CHECK_INTERVAL_MS);
  timer.unref();
}
function stop() {
  require("./userJourney").stop();
  require("./dockerIncidents").stop();
  clearInterval(timer);
  timer = null;
}
module.exports = { settings, update, check, start, stop, latest: readLatest, history, __test: { alertIncident } };
