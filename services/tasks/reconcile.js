"use strict";
const Checkpoint = require("../../models/TaskReconcileCheckpoint");
const logger = require("../logger");
const operationLock = require("../operationLock");
const backgroundWrites = require("../backgroundWrites");
const projector = require("./projector");
const notificationSettings = require("./settings");
const notifications = require("./notifications");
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
const androidBatch = require("./adapters/androidBatch");
const codeEditor = require("./adapters/codeEditor");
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
    androidBatch,
    codeEditor,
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
// Only data/identity errors may be isolated. A database or lease failure must
// still abort the page so its cursor never skips uncommitted observations.
const recordErrors = new Set([
  "task_observation_invalid",
  "task_observation_identity_invalid",
  "task_observation_kind_unregistered",
  "task_observation_time_invalid",
  "task_observation_actor_id_invalid",
  "task_observation_parent_task_id_invalid",
  "task_observation_link_task_id_invalid",
  "task_observation_host_invalid",
  "task_link_target_missing",
  "task_native_identity_conflict",
  "task_resource_scope_conflict",
  "task_event_identity_conflict",
  "task_status_invalid",
  "task_terminal_immutable",
  "task_transition_invalid"
]);

async function runMode(adapter, mode, guard) {
  guard.assert();
  const checkpoint = await Checkpoint.findById(adapter.id).lean();
  const notificationPolicy = ["backup-host", "updates"].includes(adapter.id) ? await notificationSettings.get() : null;
  const cursorField = mode + "Cursor";
  const failureField = mode + "ScanError";
  const completedField = mode + "CompletedAt";
  let cursor = checkpoint?.[cursorField] || "";
  let scanError = cursor ? checkpoint?.[failureField] || "" : "";
  let seen = 0;
  let applied = 0;
  let failures = 0;
  let done = false;
  const scanStartedAt = cursor ? checkpoint?.[mode + "StartedAt"] : new Date();
  for (let pageNumber = 0; !done && pageNumber < MAX_PAGES_PER_MODE; pageNumber++) {
    guard.assert();
    const page = await adapter.scan({ cursor, limit: PAGE_SIZE, mode, assert: guard.assert });
    guard.assert();
    if (page.available === false)
      return { available: false, reason: page.reason || "adapter_unavailable", seen, applied };

    let pageApplied = 0;
    let pageFailures = page.invalidRecords || 0;
    if (pageFailures) scanError = "task_observation_host_invalid";
    for (const observation of page.items || []) {
      guard.assert();
      try {
        const result = await projector.apply(adapter.id, observation, { correction: true });
        if (adapter.afterApply && result.task) await adapter.afterApply(result.task, observation, guard.assert);
        if (notificationPolicy?.notificationsEnabled && result.task && !result.task.deletedAt) {
          // Revisit matching observations even if projection was already applied, so a failed delivery can retry.
          try {
            await notifications.deliver(adapter.id, result.task, observation, notificationPolicy, guard.assert);
          } catch (error) {
            guard.assert();
            logger.warn("task_center.notification_failed", { adapter: adapter.id, code: safeCode(error) });
          }
        }
        if (result.applied && result.task?.isTerminal) require("../zaloBot/signals").emit("task", result.task);
        if (result.applied) pageApplied++;
      } catch (error) {
        guard.assert();
        const code = error?.code || error?.message;
        if (!recordErrors.has(code)) throw error;
        scanError = code;
        pageFailures++;
      }
    }
    const pageSeen = (page.items || []).length + (page.invalidRecords || 0);
    seen += pageSeen;
    applied += pageApplied;
    failures += pageFailures;
    done = page.done === true || !page.nextCursor;
    cursor = done ? "" : String(page.nextCursor);
    guard.assert();
    await Checkpoint.findByIdAndUpdate(
      adapter.id,
      {
        $set: {
          [cursorField]: cursor,
          [failureField]: scanError,
          [mode + "StartedAt"]: scanStartedAt || null,
          ...(done && !scanError && scanStartedAt ? { [completedField]: scanStartedAt } : {})
        },
        $inc: { recordsSeen: pageSeen, recordsApplied: pageApplied, recordsRejected: pageFailures }
      },
      { upsert: true }
    );
  }
  return { available: true, reason: scanError, seen, applied, failures };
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
    return await operationLock.run(
      "task-reconcile:" + adapter.id,
      async guard => {
        const combined = {
          assert: () => {
            writer.assertLease();
            guard.assert();
          }
        };
        const active = await runMode(adapter, "active", combined);
        const recent =
          active.available === false
            ? { available: false, reason: active.reason }
            : await runMode(adapter, "recent", combined);
        const result = { active, recent };
        combined.assert();
        const available = result.active?.available !== false && result.recent?.available !== false;
        const seen = (result.active?.seen || 0) + (result.recent?.seen || 0);
        const applied = (result.active?.applied || 0) + (result.recent?.applied || 0);
        const reason = result.active?.reason || result.recent?.reason || "";
        const healthy = available && !reason;
        const checkedAt = new Date();
        const value = { adapter: adapter.id, available, seen, applied, reason, lastAttemptAt: checkedAt.toISOString() };
        const priorReason = health.get(adapter.id)?.reason;
        health.set(adapter.id, value);
        if ((result.active?.failures || result.recent?.failures) && priorReason !== reason)
          logger.warn("task_center.reconcile_failed", {
            adapter: adapter.id,
            code: reason,
            records: (result.active?.failures || 0) + (result.recent?.failures || 0)
          });
        await Checkpoint.findByIdAndUpdate(
          adapter.id,
          {
            $set: {
              availability: healthy ? "available" : "degraded",
              ...(healthy ? { lastSuccessAt: checkedAt } : {}),
              lastAttemptAt: checkedAt,
              lastErrorCode: reason,
              consecutiveFailures: 0
            }
          },
          { upsert: true }
        );
        return value;
      },
      { key: "task-reconcile:" + adapter.id }
    );
  } catch (error) {
    // A lost writer lease must not write even the degraded checkpoint outside
    // the backup drain fence.
    writer.assertLease();
    if (error?.code === "operation_lock_busy") return { skipped: true, reason: "adapter_busy" };
    const code = safeCode(error);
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
function safeCode(error) {
  const code = error?.code || error?.message;
  return typeof code === "string" && /^[a-z][a-z0-9_]{1,119}$/.test(code) ? code : "reconcile_failed";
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
    const code = safeCode(error);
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
    adapters: [...adapters.values()].map(adapter => {
      const checkpoint = checkpoints.find(item => item._id === adapter.id);
      return {
        id: adapter.id,
        available: adapter.available ? adapter.available() !== false : true,
        health: adapter.health?.() || null,
        checkpoint: checkpoint
          ? {
              availability: checkpoint.availability,
              lastSuccessAt: checkpoint.lastSuccessAt,
              lastAttemptAt: checkpoint.lastAttemptAt,
              lastErrorCode: checkpoint.lastErrorCode,
              activeCompletedAt: checkpoint.activeCompletedAt,
              recentCompletedAt: checkpoint.recentCompletedAt,
              recordsSeen: checkpoint.recordsSeen,
              recordsApplied: checkpoint.recordsApplied,
              recordsRejected: checkpoint.recordsRejected || 0
            }
          : null,
        process: health.get(adapter.id) || null
      };
    })
  };
}
module.exports = { register, runAll, reconcileAdapter, init, stop, status, adapters, PAGE_SIZE };
