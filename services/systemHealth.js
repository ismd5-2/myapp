/** Admin diagnostics: bounded checks, cached snapshots and socket updates only while watched. */
const mongoose = require("mongoose");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { safeBackupId } = require("./backupFormat");
const email = require("./email");
const logger = require("./logger");
const AppError = require("./appError");
const version = require("../package.json").version;
const urlBlocklist = require("./urlBlocklist");
const watchers = new Set();
let cached,
  pending,
  timer,
  previousCpuSample = null;
const INTERVAL_MS = 5000;
const DISK_THRESHOLDS = { notice: 70, warning: 80, critical: 90 };
const RESOURCE_THRESHOLDS = { notice: 70, warning: 85, critical: 95 };

async function bounded(work, ms = 3000) {
  let timeout;
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error("diagnostic_timeout")), ms);
      })
    ]);
  } finally {
    clearTimeout(timeout);
  }
}
function diskLevel(total, available) {
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(available) || available < 0) return "unknown";
  const usedPercent = ((total - available) / total) * 100;
  if (usedPercent >= DISK_THRESHOLDS.critical) return "critical";
  if (usedPercent >= DISK_THRESHOLDS.warning) return "warning";
  if (usedPercent >= DISK_THRESHOLDS.notice) return "notice";
  return "normal";
}
function diskStatus(total, available) {
  const level = diskLevel(total, available);
  if (level === "unknown") return "unknown";
  if (level === "critical") return "down";
  return level === "normal" ? "up" : "warning";
}
function resourceLevel(percent) {
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) return "unknown";
  if (percent >= RESOURCE_THRESHOLDS.critical) return "critical";
  if (percent >= RESOURCE_THRESHOLDS.warning) return "warning";
  if (percent >= RESOURCE_THRESHOLDS.notice) return "notice";
  return "normal";
}
function resourceStatus(level) {
  if (level === "unknown") return "unknown";
  return level === "normal" ? "up" : "warning";
}
function cpuSample() {
  let idle = 0,
    total = 0;
  for (const cpu of os.cpus()) {
    idle += cpu.times.idle;
    total += Object.values(cpu.times).reduce((sum, value) => sum + value, 0);
  }
  return { idle, total };
}
function cpuUsagePercent(previous, current) {
  if (!previous || !current) return null;
  const total = current.total - previous.total;
  const idle = current.idle - previous.idle;
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(idle)) return null;
  return Math.round(Math.max(0, Math.min(100, ((total - idle) / total) * 100)) * 10) / 10;
}
async function cpuCheck() {
  let current = cpuSample();
  if (!previousCpuSample) {
    previousCpuSample = current;
    await new Promise(resolve => setTimeout(resolve, 120));
    current = cpuSample();
  }
  const usagePercent = cpuUsagePercent(previousCpuSample, current);
  previousCpuSample = current;
  const level = resourceLevel(usagePercent);
  return {
    status: resourceStatus(level),
    level,
    thresholds: RESOURCE_THRESHOLDS,
    usagePercent,
    cores: os.cpus().length,
    loadAverage: os.loadavg().map(value => Math.round(value * 100) / 100)
  };
}
function parseMeminfo(raw) {
  const values = {};
  for (const line of String(raw || "").split("\n")) {
    const match = line.match(/^([A-Za-z_()]+):\s+(\d+)\s+kB$/);
    if (match) values[match[1]] = Number(match[2]) * 1024;
  }
  return values;
}
async function memoryCheck() {
  let totalBytes = os.totalmem(),
    availableBytes = os.freemem(),
    swapTotalBytes = 0,
    swapFreeBytes = 0;
  try {
    const info = parseMeminfo(await fs.readFile("/proc/meminfo", "utf8"));
    totalBytes = info.MemTotal || totalBytes;
    availableBytes = info.MemAvailable || info.MemFree || availableBytes;
    swapTotalBytes = info.SwapTotal || 0;
    swapFreeBytes = info.SwapFree || 0;
  } catch {}
  const usedBytes = Math.max(0, totalBytes - availableBytes);
  const usedPercent = totalBytes ? Math.round((usedBytes / totalBytes) * 1000) / 10 : null;
  const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);
  const swapUsedPercent = swapTotalBytes ? Math.round((swapUsedBytes / swapTotalBytes) * 1000) / 10 : 0;
  const level = resourceLevel(usedPercent);
  return {
    status: resourceStatus(level),
    level,
    thresholds: RESOURCE_THRESHOLDS,
    totalBytes,
    availableBytes,
    usedBytes,
    usedPercent,
    swapTotalBytes,
    swapFreeBytes,
    swapUsedBytes,
    swapUsedPercent
  };
}
async function smtpInfo() {
  return require("./smtpHealth").snapshot();
}

// The overview samples this even without viewers. Read only the newest
// metadata. Verification and restore must still inspect the actual artifacts.
async function backupSummary() {
  let entries;
  try {
    entries = await require("./backupCatalog").entries();
  } catch (error) {
    if (error.code === "ENOENT") return { backupCount: 0, lastBackupAt: null };
    throw error;
  }
  let latest = null,
    backupCount = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || !safeBackupId(entry.name)) continue;
    backupCount++;
    if (!latest || entry.name > latest) latest = entry.name;
  }
  if (!latest) return { backupCount, lastBackupAt: null };
  const dir = path.join(require("./backup").BACKUP_ROOT, latest);
  const { createdAt } = await require("./backupInventory").metadata(dir, latest);
  return { backupCount, lastBackupAt: timestamp(createdAt) };
}

function timestamp(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
}

async function coordinatorStatus() {
  try {
    const file = path.join(require("./backupControl").root(), "host.json");
    const heartbeat = JSON.parse(await fs.readFile(file, "utf8"));
    const age = Date.now() - Date.parse(heartbeat?.at);
    return age >= 0 && age <= 120000 ? "up" : "stale";
  } catch (error) {
    return error.code === "ENOENT" ? "stale" : "down";
  }
}

async function recoveryCheck() {
  try {
    const dr = require("./disasterRecovery");
    const [{ backupCount, lastBackupAt }, coordinator] = await Promise.all([backupSummary(), coordinatorStatus()]);
    // This records the last attempt, including failures. It is not evidence
    // that the newest backup has been verified.
    const drill = require("./config").get("dr_last_drill", null);
    const lastDrillAt = timestamp(drill?.checkedAt);
    const drillFresh =
      drill?.status === "success" &&
      drill.success === true &&
      drill.evidenceVersion === 2 &&
      drill.scope === "isolated-data-files-credentials" &&
      drill.recoveryReady === true &&
      dr.fresh(lastDrillAt, 24);
    const current = coordinator === "up" && drillFresh && dr.fresh(lastBackupAt, dr.targets().rpoHours);
    const status = coordinator === "down" ? "down" : current ? "up" : "stale";
    return {
      status,
      lastBackupAt,
      backupCount,
      lastDrillAt,
      drillFresh,
      coordinator,
      reason: status === "down" ? "recovery_coordinator_unavailable" : status === "stale" ? "recovery_stale" : null,
      checkedAt: new Date().toISOString()
    };
  } catch (error) {
    return { status: "down", reason: "recovery_check_failed", checkedAt: new Date().toISOString() };
  }
}
async function mongoCheck() {
  if (mongoose.connection.readyState !== 1) return { status: "down", reason: "disconnected" };
  const started = performance.now();
  try {
    await bounded(mongoose.connection.db.admin().command({ ping: 1 }, { maxTimeMS: 2000 }));
    return { status: "up", latencyMs: Math.round(performance.now() - started) };
  } catch {
    return { status: "down", reason: "ping_failed" };
  }
}
async function diskCheck() {
  try {
    const stat = await fs.statfs(process.cwd());
    const totalBytes = stat.blocks * stat.bsize;
    const availableBytes = stat.bavail * stat.bsize;
    const usedBytes = (stat.blocks - stat.bfree) * stat.bsize;
    const usedPercent = totalBytes ? Math.round((usedBytes / totalBytes) * 1000) / 10 : null;
    return {
      status: diskStatus(totalBytes, availableBytes),
      level: diskLevel(totalBytes, availableBytes),
      thresholds: DISK_THRESHOLDS,
      totalBytes,
      availableBytes,
      usedBytes,
      usedPercent,
      availablePercent: totalBytes ? Math.round((availableBytes / totalBytes) * 1000) / 10 : null
    };
  } catch {
    return { status: "unknown", reason: "unavailable" };
  }
}
async function recentErrors() {
  const since = new Date(Date.now() - 86400000);
  let entries,
    source = "database";
  try {
    if (mongoose.connection.readyState !== 1) throw new Error("offline");
    entries = await bounded(
      require("../models/SystemLog")
        .find({ time: { $gte: since } })
        .sort({ _id: -1 })
        .limit(50)
        .select("time level message requestId method path statusCode details -_id")
        .maxTimeMS(2000)
        .lean()
    );
  } catch {
    source = "memory";
    entries = logger.recent(50).filter(entry => new Date(entry.time) >= since);
  }
  const grouped = new Map();
  for (const entry of entries) {
    const details = logger.clean(entry.details || {}) || {};
    const error = details.error && typeof details.error === "object" ? details.error : {};
    const detail = String(
      error.message || details.message || (typeof details.error === "string" ? details.error : "") || ""
    ).slice(0, 500);
    const item = {
      time: entry.time,
      level: entry.level,
      message: logger.clean(entry.message),
      requestId: entry.requestId || "",
      method: entry.method || "",
      path: entry.path || "",
      statusCode: entry.statusCode,
      code: String(error.code || details.code || "").slice(0, 100),
      detail,
      count: 1
    };
    const key = [item.level, item.message, item.statusCode, item.method, item.path, item.code, item.detail].join("|");
    const current = grouped.get(key);
    if (current) current.count += 1;
    else grouped.set(key, item);
    if (grouped.size >= 8) break;
  }
  return { source, items: [...grouped.values()] };
}
async function snapshot({ force = false } = {}) {
  if (pending) return pending;
  if (!force && cached && Date.now() - Date.parse(cached.checkedAt) < 5000) return cached;
  pending = (async () => {
    const [mongodb, disk, cpu, memory, errors, recovery, labDr, blocklist] = await Promise.all([
      mongoCheck(),
      diskCheck(),
      cpuCheck(),
      memoryCheck(),
      recentErrors(),
      recoveryCheck(),
      require("./labDisasterRecovery").health(),
      bounded(urlBlocklist.healthSummary(), 1800).catch(() => ({
        ...urlBlocklist.health(),
        evidenceUnavailable: true
      }))
    ]);
    const io = require("./realtime").io;
    const smtp = await smtpInfo();
    delete smtp.fingerprint;
    const socket = { status: io ? "up" : "down", connections: io?.sockets.sockets.size || 0 };
    const critical = mongodb.status === "down" || disk.status === "down" || socket.status === "down";
    const warning =
      disk.status !== "up" ||
      cpu.status !== "up" ||
      memory.status !== "up" ||
      smtp.status !== "up" ||
      recovery.status === "down" ||
      blocklist.status === "warning" ||
      (labDr.enabled && labDr.status !== "up");
    cached = {
      checkedAt: new Date().toISOString(),
      intervalSeconds: INTERVAL_MS / 1000,
      status: critical ? "down" : warning ? "warning" : "up",
      mongodb,
      smtp,
      socket,
      disk,
      cpu,
      memory,
      recovery,
      labDr,
      urlBlocklist: blocklist,
      errors,
      runtime: {
        version,
        nodeVersion: process.version,
        uptimeSeconds: Math.floor(process.uptime()),
        rssBytes: process.memoryUsage().rss,
        heapUsedBytes: process.memoryUsage().heapUsed
      }
    };
    return cached;
  })();
  try {
    return await pending;
  } finally {
    pending = null;
  }
}
function publish(data) {
  for (const socket of watchers) {
    if (
      socket.connected &&
      require("./adminPermissions").can(socket.data.user || { role: socket.data.role }, "system.read")
    )
      socket.emit("system:health", data);
  }
}
async function refresh() {
  const data = await snapshot({ force: true });
  publish(data);
  return data;
}
async function subscribe(socket) {
  if (
    !require("./adminPermissions").can(socket.data.user || { role: socket.data.role }, "system.read") ||
    !socket.data.userId
  )
    throw new AppError(403, "errors.forbidden");
  watchers.add(socket);
  if (!timer) {
    timer = setInterval(() => refresh().catch(() => {}), INTERVAL_MS);
    timer.unref();
  }
  return snapshot();
}
function unsubscribe(socket) {
  watchers.delete(socket);
  if (!watchers.size && timer) {
    clearInterval(timer);
    timer = null;
  }
}
async function checkSmtp() {
  await require("./smtpHealth").probe({ force: true });
  return refresh();
}
function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  watchers.clear();
  cached = null;
  require("./smtpHealth").stop();
  previousCpuSample = null;
}
module.exports = {
  snapshot,
  refresh,
  subscribe,
  unsubscribe,
  checkSmtp,
  stop,
  diskStatus,
  diskLevel,
  resourceLevel,
  cpuUsagePercent,
  parseMeminfo,
  DISK_THRESHOLDS,
  RESOURCE_THRESHOLDS
};
