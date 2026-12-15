const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const mongoose = require("mongoose");
const CoreMigration = require("../models/CoreMigration");
const Lock = require("../models/OperationLock");
const AppError = require("./appError");
const lease = require("./asyncLease");
const DIR = path.join(__dirname, "..", "migrations");
const KEY = "core-migrations";
// Do not edit already-applied files: their original checksums must remain valid.
// Historical file MUST NOT be edited: already-applied MongoDB migration checksums
// are part of the rollback/readiness contract. Review the exact *original*
// index-only migration by source SHA-256, not by an unrestricted filename.
const reviewedIndexOnlyCompatibility = new Map([
  ["20261012_001_commerce_access", "3ee3d4e0ce45d6d5cc198110a374ee1bcc7891165788d8786b44bd2aa03a8f59"],
  ["20261112_001_incident_center", "eb82917187a63e011b24fafb762282e5813414d509d543fa7d8fcf78fdd6b09e"]
]);
const legacy = new Set([
  "20261005_001_core_platform_foundations",
  "20261005_002_retention_manager",
  "20261006_001_event_timeline",
  "20261006_002_module_auto_recovery",
  "20261008_001_async_ownership"
]);
let activeGuard = null,
  refreshTimer = null;
let state = { initialized: false, ready: false, reason: "not_initialized" };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function conflict(code) {
  const error = new AppError(409, "errors.validation");
  error.code = code;
  error.message = code;
  return error;
}
function discover() {
  if (!fs.existsSync(DIR)) return [];
  return fs
    .readdirSync(DIR)
    .filter(file => /^\d{8}[_-].+\.js$/.test(file))
    .sort()
    .map(file => {
      const full = path.join(DIR, file);
      const content = fs.readFileSync(full, "utf8");
      delete require.cache[require.resolve(full)];
      const migration = require(full);
      const id = String(migration.id || file.replace(/\.js$/, ""));
      if (id !== file.replace(/\.js$/, "") || typeof migration.up !== "function")
        throw new Error("Invalid migration: " + file);
      const checksum = crypto.createHash("sha256").update(content).digest("hex");
      const compatibility =
        migration.compatibility ||
        (legacy.has(id) || reviewedIndexOnlyCompatibility.get(id) === checksum ? "backward-compatible" : "unknown");
      if (!["backward-compatible", "destructive", "unknown"].includes(compatibility))
        throw new Error("Invalid compatibility: " + id);
      return {
        id,
        description: String(migration.description || ""),
        checksum,
        compatibility,
        rollbackSafe: migration.rollbackSafe === true || (legacy.has(id) && id !== "20261005_002_retention_manager"),
        up: migration.up,
        down: typeof migration.down === "function" ? migration.down : null
      };
    });
}
async function inspect({ recoveryId } = {}) {
  const files = discover();
  const records = await CoreMigration.find({}).lean();
  const result = require("./migrationCompatibility").evaluate(files, records, { recoveryId });
  if (result.reason) throw conflict(result.reason);
  return { files, records, pending: result.pending };
}

async function list() {
  const files = discover(),
    records = await CoreMigration.find({}).lean();
  const known = new Set(files.map(file => file.id));
  return [
    ...files.map(file => {
      const record = records.find(item => item.migrationId === file.id);
      return {
        id: file.id,
        description: file.description,
        checksum: file.checksum,
        compatibility: file.compatibility,
        rollbackSafe: file.rollbackSafe,
        status: record?.status || "pending",
        drift: Boolean(record?.checksum && record.checksum !== file.checksum),
        executionMs: record?.executionMs || 0,
        appliedAt: record?.appliedAt || null,
        error: record?.error || "",
        workerId: record?.workerId || "",
        leaseUntil: record?.leaseUntil || null,
        direction: record?.direction || "up"
      };
    }),
    ...records
      .filter(record => !known.has(record.migrationId))
      .map(record => ({
        id: record.migrationId,
        checksum: record.checksum,
        status: record.status,
        drift: true,
        compatibility: "unknown",
        error: "migration_schema_newer_than_source"
      }))
  ];
}
function readiness() {
  return { ...state };
}
async function refresh() {
  try {
    const current = await inspect();
    state = {
      initialized: true,
      ready: current.pending.length === 0,
      reason: current.pending.length ? "migration_pending" : "compatible"
    };
  } catch (error) {
    state = { initialized: true, ready: false, reason: error.code || "migration_check_failed" };
    throw error;
  }
  return readiness();
}
async function recoverExpired(guard) {
  guard.assert();
  await CoreMigration.updateMany(
    { status: "running", ...lease.expired() },
    {
      $set: {
        status: "interrupted",
        error: "migration_interrupted_review_required",
        workerId: "",
        runToken: "",
        leaseUntil: null
      }
    }
  );
}
async function locked(work, { waitMs = 0 } = {}) {
  if (activeGuard) throw conflict("migration_busy");
  await Promise.all([CoreMigration.init(), Lock.init()]);
  const deadline = Date.now() + Math.max(0, Math.min(180000, Number(waitMs) || 0));
  let item;
  do {
    try {
      item = await Lock.findOneAndUpdate(
        {
          _id: KEY,
          $or: [{ status: "completed" }, { leaseUntil: { $lte: new Date() } }]
        },
        {
          $set: {
            status: "running",
            kind: "migration",
            ...lease.identity(),
            expiresAt: new Date(Date.now() + 86400000)
          }
        },
        { upsert: true, returnDocument: "after" }
      ).lean();
    } catch (error) {
      if (error.code !== 11000) throw error;
      if (Date.now() >= deadline) throw conflict("migration_wait_timeout");
      await pause(Math.min(250, deadline - Date.now()));
    }
  } while (!item);
  const guard = lease.monitor(Lock, item);
  activeGuard = guard;
  state = { initialized: true, ready: false, reason: "migration_running" };
  try {
    await recoverExpired(guard);
    return await work(guard);
  } finally {
    await guard.close();
    await Lock.updateOne(guard.filter(), { $set: { status: "completed", leaseUntil: null } }).catch(() => {});
    activeGuard = null;
    if (state.reason !== "worker_shutdown") await refresh().catch(() => {});
  }
}
async function execute(file, direction, current, globalGuard) {
  globalGuard.assert();
  const identity = lease.identity(),
    started = Date.now();
  const record = await CoreMigration.findOneAndUpdate(
    { migrationId: file.id },
    {
      $set: {
        checksum: file.checksum,
        description: file.description,
        compatibility: file.compatibility,
        status: "running",
        direction,
        error: "",
        ...identity
      }
    },
    { upsert: true, returnDocument: "after" }
  ).lean();
  const guard = lease.monitor(CoreMigration, record);
  let task, timer, onLost, onAbort;
  try {
    task = await require("./systemTasks").start({
      kind: "migration",
      title: direction + ": " + file.id,
      metadata: { migrationId: file.id, direction }
    });
    onLost = () => guard.abort("migration_global_lease_lost");
    globalGuard.signal.addEventListener("abort", onLost, { once: true });
    if (globalGuard.signal.aborted) onLost();
    timer = setTimeout(() => guard.abort("migration_runtime_timeout"), 300000);
    timer.unref?.();
    const assertLease = () => {
      globalGuard.assert();
      guard.assert();
      task.assertLease();
    };
    assertLease();
    await Promise.race([
      Promise.resolve().then(() =>
        file[direction]({ mongoose, db: mongoose.connection.db, signal: guard.signal, assertLease })
      ),
      new Promise((_, reject) => {
        onAbort = () => reject(guard.signal.reason);
        guard.signal.addEventListener("abort", onAbort, { once: true });
        if (guard.signal.aborted) onAbort();
      })
    ]);
    assertLease();
    const result =
      direction === "up"
        ? await CoreMigration.updateOne(guard.filter(), {
            $set: {
              status: "applied",
              executionMs: Date.now() - started,
              appliedAt: new Date(),
              error: "",
              workerId: "",
              runToken: "",
              leaseUntil: null
            }
          })
        : await CoreMigration.deleteOne(guard.filter());
    if ((result.matchedCount ?? result.deletedCount) !== 1) throw conflict("migration_lease_lost");
    await task.success("completed");
    require("./eventBus")
      .emit(
        direction === "up" ? "migration.applied" : "migration.rolled_back",
        { id: file.id },
        { source: "migrations" }
      )
      .catch(() => {});
    return direction === "up" ? await CoreMigration.findOne({ migrationId: file.id }).lean() : { id: file.id };
  } catch (error) {
    await CoreMigration.updateOne(guard.filter(), {
      $set: {
        status: "failed",
        executionMs: Date.now() - started,
        error: String(error.code || error.message || error).slice(0, 3000),
        appliedAt: current?.appliedAt || null,
        workerId: "",
        runToken: "",
        leaseUntil: null
      }
    }).catch(() => {});
    await task?.fail(error).catch(() => {});
    require("./incidents")
      .capture({ message: "migration.execution_failed", error: { code: error.code, message: file.id }, alert: true })
      .catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
    globalGuard.signal.removeEventListener("abort", onLost);
    guard.signal.removeEventListener("abort", onAbort);
    await guard.close();
  }
}
async function applyOne(id, options = {}) {
  return locked(async guard => {
    const file = discover().find(item => item.id === id);
    if (!file) throw new AppError(404, "errors.not_found");
    const records = await CoreMigration.find({}).lean();
    const current = records.find(item => item.migrationId === id);
    // Failed/interrupted work is never replayed at startup. Operator must stop old workers and review partial effects.
    if (current && current.status !== "applied") {
      if (!["failed", "interrupted"].includes(current.status) || options.confirmation !== "RECOVER " + id)
        throw conflict("migration_recovery_required");
      if (current.direction === "down") throw conflict("migration_rollback_recovery_required");
      if (current.checksum !== file.checksum) throw conflict("migration_checksum_drift");
    }
    const snapshot = await inspect({ recoveryId: current?.status !== "applied" ? id : undefined });
    if (!snapshot.pending.some(item => item.id === id)) return current;
    if (snapshot.pending[0]?.id !== id) throw conflict("migration_order_violation");
    if (
      file.compatibility !== "backward-compatible" &&
      options.confirmation !== "MIGRATE " + id &&
      !(current && ["failed", "interrupted"].includes(current.status) && options.confirmation === "RECOVER " + id)
    )
      throw conflict("migration_maintenance_required");
    state = { initialized: true, ready: false, reason: "migration_running" };
    const result = await execute(file, "up", current, guard);
    await refresh();
    return result;
  }, options);
}
async function applyPending(options = {}) {
  return locked(async guard => {
    const snapshot = await inspect();
    if (snapshot.pending.some(file => file.compatibility !== "backward-compatible"))
      throw conflict("migration_maintenance_required");
    state = { initialized: true, ready: false, reason: "migration_running" };
    const results = [];
    for (const file of snapshot.pending) results.push(await execute(file, "up", null, guard));
    await refresh();
    return results;
  }, options);
}
async function rollbackLast(options = {}) {
  return locked(async guard => {
    const files = discover(),
      records = await CoreMigration.find({}).lean();
    const recovery = records.find(
      record => ["failed", "interrupted"].includes(record.status) && record.direction === "down"
    );
    if (recovery && options.confirmation !== "RECOVER " + recovery.migrationId)
      throw conflict("migration_rollback_recovery_required");
    if (!recovery) await inspect();
    const current =
      recovery ||
      records
        .filter(record => record.status === "applied")
        .sort((a, b) => b.migrationId.localeCompare(a.migrationId))[0];
    if (!current) throw new AppError(404, "errors.not_found");
    const file = files.find(item => item.id === current.migrationId);
    if (!file?.down || file.checksum !== current.checksum) throw conflict("migration_checksum_or_down_invalid");
    if (!file.rollbackSafe && options.confirmation !== "ROLLBACK " + file.id && !recovery)
      throw conflict("migration_maintenance_required");
    // Even a recovery must validate all the other records before executing a down hook.
    for (const record of records.filter(record => record._id.toString() !== current._id.toString())) {
      const other = files.find(item => item.id === record.migrationId);
      if (!other || other.checksum !== record.checksum || record.status !== "applied")
        throw conflict("migration_schema_mismatch");
    }
    state = { initialized: true, ready: false, reason: "migration_rollback" };
    return execute(file, "down", current, guard);
  }, options);
}
async function init({ autoApply = true, waitMs = 180000 } = {}) {
  state = { initialized: true, ready: false, reason: "migration_startup" };
  try {
    if (autoApply) await applyPending({ waitMs });
    await refresh();
    if (!state.ready) throw conflict("migration_pending");
    if (!refreshTimer) {
      refreshTimer = setInterval(() => refresh().catch(() => {}), 20000);
      refreshTimer.unref?.();
    }
  } catch (error) {
    state = { initialized: true, ready: false, reason: error.code || "migration_startup_failed" };
    throw error;
  }
}
function stop() {
  clearInterval(refreshTimer);
  refreshTimer = null;
  state = { initialized: true, ready: false, reason: "worker_shutdown" };
  activeGuard?.abort("worker_shutdown");
}
module.exports = { init, discover, list, applyOne, applyPending, rollbackLast, readiness, stop };
