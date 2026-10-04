const tls = require("tls");
const config = require("./config");
const logger = require("./logger");
const backup = require("./backup");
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
  const next = { ...settings(), ...input };
  for (const field of ["backupHours", "certificateDays", "diskPercent", "memoryPercent"])
    if (
      !Number.isFinite(Number(next[field])) ||
      Number(next[field]) <= 0 ||
      (field.endsWith("Percent") && Number(next[field]) > 100)
    )
      throw new (require("./appError"))(400, "errors.validation");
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
  const url = new URL(process.env.APP_URL);
  if (url.protocol !== "https:") return Promise.resolve({ status: "development" });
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
    socket.once("error", () => done({ status: "unavailable" }));
  });
}
async function check() {
  if (pending) return pending;
  pending = (async () => {
    const policy = settings();
    const [health, backups, ssl, failedMail] = await Promise.all([
      require("./systemHealth").snapshot(),
      backup.list(),
      certificate(),
      require("../models/EmailOutbox").countDocuments({ status: "failed" })
    ]);
    const issues = [];
    if (Number(health.disk?.usedPercent) >= policy.diskPercent) issues.push("disk_usage");
    if (Number(health.memory?.usedPercent) >= policy.memoryPercent) issues.push("memory_usage");
    if (!backups[0] || Date.now() - new Date(backups[0].createdAt).getTime() > policy.backupHours * 3600000)
      issues.push("backup_overdue");
    if (
      require("./backupOffsite").settings().enabled &&
      Date.now() - new Date(config.get("backup_offsite_last_success", 0)).getTime() > policy.backupHours * 3600000
    )
      issues.push("offsite_backup_overdue");
    if (ssl.status === "valid" && ssl.days <= policy.certificateDays) issues.push("certificate_expiring");
    else if (!["valid", "development"].includes(ssl.status)) issues.push("certificate_unavailable");
    if (failedMail) issues.push("email_delivery_failed");
    latest = {
      checkedAt: new Date().toISOString(),
      issues,
      certificate: ssl,
      lastBackup: backups[0]?.createdAt || null,
      failedMail
    };
    if (policy.enabled) for (const code of issues) logger.error("operations." + code, { alert: true });
    require("./realtime").emitLocalPermission?.("system.read", "operations:changed", latest);
    return latest;
  })().finally(() => (pending = null));
  return pending;
}
function start() {
  if (timer) return;
  timer = setInterval(() => {
    if (settings().enabled) check().catch(error => logger.warn("operations.monitor_failed", { error }));
  }, 5 * 60000);
  timer.unref();
}
function stop() {
  clearInterval(timer);
  timer = null;
}
module.exports = { settings, update, check, start, stop, latest: () => latest };
