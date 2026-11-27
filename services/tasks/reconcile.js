"use strict";
const Checkpoint = require("../../models/TaskReconcileCheckpoint");
const logger = require("../logger");
const operationLock = require("../operationLock");
const backgroundWrites = require("../backgroundWrites");
const projector = require("./projector");
const coreJob = require("./adapters/coreJob");
const cronRun = require("./adapters/cron");
const backupHost = require("./adapters/backupHost");
const backupTrash = require("./adapters/backupTrash");
const backupOffsite = require("./adapters/backupOffsite");
const updates = require("./adapters/updates");
const githubActions = require("./adapters/githubActions");
const ciCoordinator = require("./adapters/ciCoordinator");
const docker = require("./adapters/docker");
const vpsFleet = require("./adapters/vpsFleet");
const database = require("./adapters/database");
const storage = require("./adapters/storage");
const repair = require("./adapters/repair");
const email = require("./adapters/email");
const application = require("./adapters/application");
const labDr = require("./adapters/labDr");
const adapters = new Map(
  [
    coreJob,
    cronRun,
    backupHost,
    backupTrash,
    backupOffsite,
    updates,
    githubActions,
    ciCoordinator,
    docker,
    vpsFleet,
    database,
    storage,
    repair,
    email,
    application,
    labDr
  ].map(adapter => [adapter.id, adapter])
);
const PAGE_SIZE = 100;
const MAX_PAGES_PER_MODE = 2;
let timer = null;
let running = null;
let stopped = true;
let lastRunAt = null;
const health = new Map();

function register(adapter) {
  if (
    !adapter ||
    !/^[a-z][a-z0-9-]{1,60}$/.test(adapter.id || "") ||
    typeof adapter.scan !== "function" ||
    typeof adapter.map !== "function"
  )
    throw new Error("task_adapter_invalid");
  adapters.set(adapter.id, adapter);
}
async function runMode(adapter, mode, guard) {
  guard.assert();
  let checkpoint = await Checkpoint.findById(adapter.id).lean();
  let cursor = mode === "active" ? checkpoint?.activeCursor || "" : checkpoint?.recentCursor || "";
  let seen = 0,
    applied = 0,
    pages = 0,
    done = false;
  while (!done && pages < MAX_PAGES_PER_MODE) {
    guard.assert();
    const page = await adapter.scan({ cursor, limit: PAGE_SIZE, mode });
    guard.assert();
    if (page.available === false)
      return { available: false, reason: page.reason || "adapter_unavailable", seen, applied };
    for (const observation of page.items || []) {
      guard.assert();
      seen++;
      const result = await projector.apply(adapter.id, observation, { correction: true });
      if (result.applied) applied++;
    }
    pages++;
    done = page.done === true || !page.nextCursor;
    cursor = done ? "" : String(page.nextCursor);
    const update = mode === "active" ? { activeCursor: cursor } : { recentCursor: cursor };
    guard.assert();
    await Checkpoint.findByIdAndUpdate(
      adapter.id,
      {
        $set: { ...update, lastAttemptAt: new Date(), availability: "available" },
        $inc: { recordsSeen: seen, recordsApplied: applied }
      },
      { upsert: true, new: true }
    );
  }
  if (!done && pages >= MAX_PAGES_PER_MODE) {
    const update = mode === "active" ? { activeCursor: cursor } : { recentCursor: cursor };
    guard.assert();
    await Checkpoint.findByIdAndUpdate(adapter.id, { $set: update }, { upsert: true });
  }
  guard.assert();
  return { available: true, seen, applied, pages, cursor, done };
}
async function reconcileRegistered(adapter, writer) {
  writer.assertLease();
  if (stopped) return { skipped: true, reason: "stopped" };
  if (adapter.available && adapter.available() === false) {
    const reason = adapter.health?.().reason || "adapter_disabled";
    await Checkpoint.findByIdAndUpdate(
      adapter.id,
      { $set: { availability: "unavailable", lastAttemptAt: new Date(), lastErrorCode: reason } },
      { upsert: true }
    );
    health.set(adapter.id, { availability: "unavailable", reason, lastAttemptAt: new Date().toISOString() });
    return { adapter: adapter.id, available: false, reason };
  }
  try {
    const result = await operationLock.run(
      "task-reconcile:" + adapter.id,
      async guard => {
        const combined = {
          assert: () => {
            writer.assertLease();
            guard.assert();
          }
        };
        const active = await runMode(adapter, "active", combined);
        if (active.available === false) return { active, recent: { available: false, reason: active.reason } };
        const recent = await runMode(adapter, "recent", combined);
        return { active, recent };
      },
      { key: "task-reconcile:" + adapter.id }
    );
    writer.assertLease();
    const available = result.active?.available !== false && result.recent?.available !== false;
    const seen = (result.active?.seen || 0) + (result.recent?.seen || 0);
    const applied = (result.active?.applied || 0) + (result.recent?.applied || 0);
    const value = { adapter: adapter.id, available, seen, applied, lastSuccessAt: new Date().toISOString() };
    health.set(adapter.id, value);
    await Checkpoint.findByIdAndUpdate(
      adapter.id,
      {
        $set: {
          availability: available ? "available" : "degraded",
          lastSuccessAt: new Date(),
          lastAttemptAt: new Date(),
          lastErrorCode: available ? "" : result.active?.reason || result.recent?.reason || "adapter_unavailable",
          consecutiveFailures: 0
        }
      },
      { upsert: true }
    );
    return value;
  } catch (error) {
    // A lost writer lease must not write even the degraded checkpoint outside
    // the backup drain fence.
    writer.assertLease();
    const code = String(error?.code || error?.message || "reconcile_failed").slice(0, 120);
    logger.warn("task_center.reconcile_failed", { adapter: adapter.id, code });
    health.set(adapter.id, {
      adapter: adapter.id,
      available: false,
      reason: code,
      lastAttemptAt: new Date().toISOString()
    });
    await Checkpoint.findByIdAndUpdate(
      adapter.id,
      {
        $set: { availability: "degraded", lastAttemptAt: new Date(), lastErrorCode: code },
        $inc: { consecutiveFailures: 1 }
      },
      { upsert: true }
    ).catch(() => {});
    return { adapter: adapter.id, available: false, reason: code };
  }
}
async function reconcileAdapter(adapter) {
  if (stopped) return { skipped: true, reason: "stopped" };
  try {
    // Register before checking the global backup lock. A restore either sees
    // this writer during drain or the writer sees the restore and skips: its
    // separate task-reconcile lock alone cannot provide that ordering.
    return await backgroundWrites.run(writer => reconcileRegistered(adapter, writer));
  } catch (error) {
    if (error?.i18nKey === "admin.backup_busy") return { skipped: true, reason: "backup_in_progress" };
    const code = String(error?.code || error?.message || "reconcile_failed").slice(0, 120);
    logger.warn("task_center.reconcile_failed", { adapter: adapter.id, code });
    health.set(adapter.id, {
      adapter: adapter.id,
      available: false,
      reason: code,
      lastAttemptAt: new Date().toISOString()
    });
    // Registration failed or its lease was lost: do not mutate the checkpoint.
    return { adapter: adapter.id, available: false, reason: code };
  }
}
async function runAll() {
  if (running) return running;
  running = Promise.resolve()
    .then(async () => {
      lastRunAt = new Date();
      const output = [];
      for (const adapter of adapters.values()) output.push(await reconcileAdapter(adapter));
      return output;
    })
    .finally(() => {
      running = null;
    });
  return running;
}
async function init({ intervalMs = 30000, runOnStart = true } = {}) {
  stopped = false;
  if (runOnStart) await runAll();
  if (!timer) {
    timer = setInterval(
      () =>
        runAll().catch(error =>
          logger.warn("task_center.reconcile_loop_failed", { code: error?.code || "reconcile_failed" })
        ),
      Math.max(10000, Number(intervalMs) || 30000)
    );
    timer.unref?.();
  }
  return status();
}
async function stop() {
  stopped = true;
  clearInterval(timer);
  timer = null;
  await running?.catch(() => {});
}
async function status() {
  const checkpoints = await Checkpoint.find({})
    .sort({ _id: 1 })
    .lean()
    .catch(() => []);
  return {
    lastRunAt: lastRunAt?.toISOString() || null,
    adapters: [...adapters.values()].map(adapter => ({
      id: adapter.id,
      available: adapter.available ? adapter.available() !== false : true,
      health: adapter.health?.() || null,
      checkpoint: checkpoints.find(item => item._id === adapter.id)
        ? {
            availability: checkpoints.find(item => item._id === adapter.id).availability,
            lastSuccessAt: checkpoints.find(item => item._id === adapter.id).lastSuccessAt,
            lastAttemptAt: checkpoints.find(item => item._id === adapter.id).lastAttemptAt,
            lastErrorCode: checkpoints.find(item => item._id === adapter.id).lastErrorCode,
            recordsSeen: checkpoints.find(item => item._id === adapter.id).recordsSeen,
            recordsApplied: checkpoints.find(item => item._id === adapter.id).recordsApplied
          }
        : null,
      process: health.get(adapter.id) || null
    }))
  };
}
module.exports = { register, runAll, reconcileAdapter, init, stop, status, adapters, PAGE_SIZE };
