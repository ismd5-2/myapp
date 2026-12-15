"use strict";
const crypto = require("node:crypto");
const Batch = require("../models/AndroidAutomationBatch"),
  Device = require("../models/AndroidDevice"),
  Lease = require("../models/AndroidAutomationLease"),
  Run = require("../models/AndroidAutomationRun"),
  Script = require("../models/AndroidAutomationScript"),
  Session = require("../models/AuthSession"),
  User = require("../models/User");
const policy = require("./androidAutomationOrchestration"),
  scripts = require("./androidAutomationScripts"),
  permissions = require("./adminPermissions"),
  accountControl = require("./accountControl"),
  audit = require("./audit"),
  realtime = require("./realtime"),
  devices = require("./androidDevices"),
  maintenance = require("./maintenancePolicy"),
  operationLock = require("./operationLock"),
  AppError = require("./appError"),
  logger = require("./logger");
const activeStates = ["queued", "waiting", "running"],
  running = new Map();
let timer = null,
  started = false,
  stopping = false,
  scanning = false;
const notices = new Map();
function changed(owner) {
  const key = String(owner);
  if (notices.has(key)) return;
  const timer = setTimeout(() => {
    notices.delete(key);
    realtime.emitLocalUser(key, "android:automation-batches", {});
  }, 1000);
  timer.unref();
  notices.set(key, timer);
}
function fail(status = 400) {
  throw new AppError(status, "android_automation.batch_invalid");
}
function check(req, write = false) {
  if (
    !req?.user?._id ||
    !req.authSessionId ||
    !permissions.can(req.user, "android.read") ||
    (write && !permissions.can(req.user, "android.write"))
  )
    throw new AppError(403, "errors.forbidden");
}
function id(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value))
    fail();
  return value.toLowerCase();
}
function state(row) {
  const counts = {};
  for (const job of row.jobs) counts[job.state] = (counts[job.state] || 0) + 1;
  const status = row.cancelled
    ? counts.running
      ? "stopping"
      : "cancelled"
    : counts.running
      ? "running"
      : counts.queued || counts.waiting
        ? "queued"
        : counts.unknown
          ? "unknown"
          : counts.failed
            ? "failed"
            : "completed";
  return { counts, status };
}
const safe = row => ({
  id: row._id,
  scriptId: row.scriptId,
  scriptRevision: row.scriptRevision,
  revision: row.revision,
  continuous: row.continuous,
  maxParallel: row.maxParallel,
  offlinePolicy: row.offlinePolicy,
  startWhen: row.startWhen,
  cancelled: row.cancelled,
  createdAt: row.createdAt,
  ...state(row)
});
async function record(req, action, target) {
  if (
    !(await audit.record(req, {
      action: "android.automation.batch." + action,
      resource: "android-automation",
      target: String(target)
    }))
  )
    throw new AppError(503, "android_agent.unavailable");
}
async function authorized(row) {
  const session = await Session.exists({
    _id: row.session,
    user: row.createdBy,
    revokedAt: null,
    expiresAt: { $gt: new Date() }
  });
  const user = await User.findById(row.createdBy).select("active status role permissions accountControl").lean();
  accountControl.assertAccess(user);
  const req = { user, authSessionId: row.session, ip: "127.0.0.1", get: () => "Android Automation batch" };
  if (!session) fail(403);
  check(req, true);
  return req;
}
async function recover(owner) {
  const now = new Date(),
    rows = await Batch.find({
      ...(owner ? { createdBy: owner } : {}),
      jobs: { $elemMatch: { state: "running", leaseUntil: { $lte: now } } }
    })
      .select("_id createdBy")
      .limit(100)
      .lean();
  if (!rows.length) return;
  await Batch.updateMany(
    { _id: { $in: rows.map(row => row._id) } },
    {
      $set: {
        "jobs.$[job].state": "unknown",
        "jobs.$[job].reason": "PROCESS_INTERRUPTED",
        "jobs.$[job].runToken": null,
        "jobs.$[job].leaseUntil": null
      }
    },
    { arrayFilters: [{ "job.state": "running", "job.leaseUntil": { $lte: now } }] }
  );
  for (const row of rows) await finishExpiry(row._id);
  for (const ownerId of new Set(rows.map(row => String(row.createdBy)))) changed(ownerId);
}
async function list(req) {
  check(req);
  await recover(req.user._id);
  const input = req.query || {};
  const limit = require("./validation").integer(input.limit, { min: 1, max: 100, fallback: 10 });
  if (limit === null) fail();
  const before = input.cursor ? id(input.cursor) : null;
  const tablePresentation = require("./tablePresentation");
  const filter = { createdBy: req.user._id };
  if (before) filter._id = { $gt: before };
  const match = tablePresentation.pattern(input.q);
  if (match) filter.$or = ["_id", "scriptId", "status"].map(key => ({ [key]: match }));
  const { nextCursor, ...page } = await tablePresentation.mongoPage(Batch, filter, input, {
    limit,
    direction: 1,
    serialize: safe
  });
  return nextCursor === undefined ? page : { ...page, hasMore: Boolean(nextCursor), cursor: nextCursor };
}
async function get(req, batchId) {
  check(req);
  id(batchId);
  await recover(req.user._id);
  const row = await Batch.findOne({ _id: batchId, createdBy: req.user._id }).lean();
  if (!row) fail(404);
  const input = req.query || {};
  const { limit, before } = require("./apiPagination").parse(input, { defaultLimit: 10 });
  const tablePresentation = require("./tablePresentation");
  const start = tablePresentation.offset(input, limit);
  const match = tablePresentation.pattern(input.q);
  const jobs = row.jobs
    .filter(job => !before || String(job.deviceId) > before)
    .filter(
      job =>
        !match || [job.deviceId, job.state, job.lastType, job.reason].some(value => value && match.test(String(value)))
    )
    .sort((a, b) => String(a.deviceId).localeCompare(String(b.deviceId)));
  const items = jobs.slice(start ?? 0, (start ?? 0) + limit).map(job => ({
    deviceId: String(job.deviceId),
    state: job.state,
    runId: job.runId,
    completed: job.completed,
    lastStep: job.lastStep,
    lastType: job.lastType,
    reason: job.reason
  }));
  const page =
    start !== null
      ? { total: jobs.length }
      : { hasMore: jobs.length > limit, cursor: jobs.length > limit ? String(jobs[limit - 1].deviceId) : null };
  return { ...safe(row), items, ...page };
}
async function preview(req, raw) {
  check(req, true);
  let plan;
  try {
    plan = policy.planBatch(raw);
  } catch {
    fail();
  }
  const script = await scripts.get(req, plan.scriptId, plan.revision);
  if (!script.enabled || script.revision !== plan.revision) fail(409);
  const rows = await Device.find({ _id: { $in: plan.devices }, revokedAt: null })
    .select("_id connectionId controller controllerUntil")
    .lean();
  const leases = await Lease.find({ _id: { $in: plan.devices }, expiresAt: { $gt: new Date() } })
    .select("_id")
    .lean();
  const locked = new Set(leases.map(row => String(row._id)));
  return {
    ...plan,
    devices: plan.devices.map(deviceId => {
      const device = rows.find(row => String(row._id) === deviceId);
      return {
        deviceId,
        state: policy.classifyDevice({
          authorized: !!device,
          online: !!device?.connectionId && devices.automationOnline(deviceId),
          leaseAvailable:
            !locked.has(deviceId) &&
            (!device?.controller ||
              new Date(device.controllerUntil) <= new Date() ||
              device.controller === String(req.authSessionId))
        })
      };
    })
  };
}
async function create(req, raw) {
  check(req, true);
  let plan;
  try {
    plan = policy.planBatch(raw);
  } catch {
    fail();
  }
  if (!plan.requestId) fail();
  const digest = crypto.createHash("sha256").update(JSON.stringify(plan)).digest("hex");
  const existing = await Batch.findById(plan.requestId).select("+digest +session").lean();
  if (existing) {
    if (
      String(existing.createdBy) !== String(req.user._id) ||
      existing.session !== String(req.authSessionId) ||
      existing.digest !== digest
    )
      fail(409);
    return safe(existing);
  }
  const script = await scripts.get(req, plan.scriptId, plan.revision);
  if (!script.enabled || script.revision !== plan.revision) fail(409);
  const selected = await Device.find({ _id: { $in: plan.devices }, revokedAt: null })
    .select("_id connectionId")
    .lean();
  if (selected.length !== plan.devices.length) fail();
  await record(req, "create", plan.requestId);
  let row;
  try {
    row = await Batch.create({
      _id: plan.requestId,
      digest,
      scriptId: plan.scriptId,
      scriptRevision: plan.revision,
      maxParallel: plan.maxParallel,
      continuous: plan.continuous,
      offlinePolicy: plan.offlinePolicy,
      startWhen: plan.startWhen,
      session: String(req.authSessionId),
      createdBy: req.user._id,
      jobs: plan.devices.map(deviceId => ({
        deviceId,
        baselineConnection:
          plan.startWhen === "next_online" ? selected.find(row => String(row._id) === deviceId).connectionId : null
      }))
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    row = await Batch.findOne({
      _id: plan.requestId,
      createdBy: req.user._id,
      session: String(req.authSessionId),
      digest
    }).lean();
    if (!row) fail(409);
  }
  changed(req.user._id);
  if (started) queueMicrotask(() => tick().catch(() => logger.warn("android.batch_tick_failed")));
  return safe(row);
}
async function cancel(req, batchId, revision) {
  check(req, true);
  id(batchId);
  if (!Number.isSafeInteger(revision)) fail();
  await record(req, "cancel", batchId);
  const row = await Batch.findOneAndUpdate(
    { _id: batchId, createdBy: req.user._id, revision, cancelled: false },
    { $set: { cancelled: true, "jobs.$[job].state": "cancelled" }, $inc: { revision: 1 } },
    { returnDocument: "after", arrayFilters: [{ "job.state": { $in: ["queued", "waiting"] } }] }
  ).lean();
  if (!row) fail(409);
  for (const entry of running.values()) if (entry.batchId === batchId) entry.controller.abort();
  await finishExpiry(row._id);
  changed(req.user._id);
  return safe(row);
}
function match(row, job) {
  return {
    _id: row._id,
    jobs: {
      $elemMatch: { deviceId: job.deviceId, runToken: job.runToken, state: "running", leaseUntil: { $gt: new Date() } }
    }
  };
}
async function finishExpiry(batchId) {
  await Batch.updateOne(
    { _id: batchId, jobs: { $not: { $elemMatch: { state: { $in: activeStates } } } } },
    { $set: { expiresAt: new Date(Date.now() + 7 * 86400000) } }
  );
}
async function runJob(row, job) {
  const controller = new AbortController(),
    key = row._id + ":" + job.deviceId;
  let heartbeat = null,
    renewing = false,
    lastProgress = 0,
    runId = "",
    outcome = "failed",
    reason = "",
    done = false;
  const active = () => Batch.exists({ ...match(row, job), cancelled: false });
  const task = (async () => {
    try {
      const req = await authorized(row);
      const renew = async () => {
        if (renewing) return;
        renewing = true;
        try {
          await authorized(row);
          if (
            stopping ||
            !(await Script.exists({ _id: row.scriptId, revision: row.scriptRevision, enabled: true })) ||
            !(await active())
          )
            throw Error("BATCH_STOPPED");
          const updated = await Batch.updateOne(
            { ...match(row, job), cancelled: false },
            { $set: { "jobs.$.leaseUntil": new Date(Date.now() + 45000) } }
          );
          if (!updated.matchedCount) throw Error("BATCH_FENCE_LOST");
          if (runId)
            await Run.updateOne(
              { _id: runId, state: "running" },
              { $set: { leaseUntil: new Date(Date.now() + 45000), expiresAt: null } }
            );
        } catch {
          controller.abort();
        } finally {
          renewing = false;
        }
      };
      heartbeat = setInterval(() => void renew(), 5000);
      heartbeat.unref();
      const result = await scripts.run(
        req,
        row.scriptId,
        { deviceId: String(job.deviceId), revision: row.scriptRevision },
        {
          signal: controller.signal,
          unbounded: true,
          quietHistory: true,
          assertActive: active,
          onStarted: async value => {
            runId = value;
            const updated = await Batch.updateOne(
              { ...match(row, job), cancelled: false },
              { $set: { "jobs.$.runId": runId, "jobs.$.reason": "" } }
            );
            if (!updated.matchedCount) {
              controller.abort();
              throw Error("BATCH_STOPPED");
            }
          },
          onEvent: async event => {
            if (Date.now() - lastProgress < 1000) return;
            lastProgress = Date.now();
            await Batch.updateOne(match(row, job), {
              $set: {
                "jobs.$.lastStep": String(event.index).slice(0, 120),
                "jobs.$.lastType": String(event.type).slice(0, 24)
              }
            });
            changed(row.createdBy);
          }
        }
      );
      runId = result.runId;
      done = true;
      outcome = row.continuous ? "queued" : "succeeded";
    } catch (error) {
      const code = String(error.code || "");
      reason = /^ANDROID_[A-Z_]+$/.test(code) ? code : "BATCH_EXECUTION_FAILED";
      if (error.outcomeUnknown || /UNKNOWN|TIMEOUT/.test(reason)) outcome = "unknown";
      else if (
        ["ANDROID_AUTOMATION_DEVICE_LOCKED", "ANDROID_AUTOMATION_DEVICE_OFFLINE", "ANDROID_WORKFLOW_JS_BUSY"].includes(
          code
        )
      ) {
        outcome = row.offlinePolicy === "wait" ? "waiting" : "skipped";
      }
    } finally {
      clearInterval(heartbeat);
      try {
        const updated = await Batch.updateOne(
          { ...match(row, job), cancelled: false },
          {
            $set: {
              "jobs.$.state": outcome,
              "jobs.$.reason": reason,
              "jobs.$.runId": runId,
              "jobs.$.runToken": null,
              "jobs.$.leaseUntil": null,
              "jobs.$.nextAt": new Date(Date.now() + (outcome === "waiting" ? 30000 : 0))
            },
            ...(done ? { $inc: { "jobs.$.completed": 1 } } : {})
          }
        );
        if (!updated.matchedCount)
          await Batch.updateOne(
            {
              _id: row._id,
              cancelled: true,
              jobs: { $elemMatch: { deviceId: job.deviceId, runToken: job.runToken, state: "running" } }
            },
            {
              $set: {
                "jobs.$.state": "cancelled",
                "jobs.$.reason": reason,
                "jobs.$.runId": runId,
                "jobs.$.runToken": null,
                "jobs.$.leaseUntil": null
              }
            }
          );
        await finishExpiry(row._id);
        changed(row.createdBy);
      } catch {
        logger.warn("android.batch_outcome_write_failed");
      }
    }
  })();
  running.set(key, { task, controller, batchId: row._id });
  try {
    await task;
  } finally {
    running.delete(key);
    if (started && !stopping) queueMicrotask(() => tick().catch(() => logger.warn("android.batch_tick_failed")));
  }
}
async function waitJob(row, job, reason) {
  const wait = row.offlinePolicy === "wait" || row.startWhen === "next_online";
  await Batch.updateOne(
    {
      _id: row._id,
      cancelled: false,
      jobs: { $elemMatch: { deviceId: job.deviceId, state: { $in: ["queued", "waiting"] } } }
    },
    {
      $set: {
        "jobs.$.state": wait ? "waiting" : "skipped",
        "jobs.$.reason": reason,
        "jobs.$.nextAt": new Date(Date.now() + 30000)
      }
    }
  );
  await finishExpiry(row._id);
  changed(row.createdBy);
}
async function claimJob(row, candidate) {
  const token = crypto.randomUUID(),
    now = new Date();
  const claimed = await Batch.findOneAndUpdate(
    {
      _id: row._id,
      cancelled: false,
      jobs: {
        $elemMatch: { deviceId: candidate.deviceId, state: { $in: ["queued", "waiting"] }, nextAt: { $lte: now } }
      },
      $expr: {
        $lt: [
          { $size: { $filter: { input: "$jobs", as: "j", cond: { $eq: ["$$j.state", "running"] } } } },
          "$maxParallel"
        ]
      }
    },
    {
      $set: {
        "jobs.$.state": "running",
        "jobs.$.runToken": token,
        "jobs.$.leaseUntil": new Date(Date.now() + 45000),
        "jobs.$.reason": ""
      }
    },
    { returnDocument: "after" }
  )
    .select("+session +jobs.runToken")
    .lean();
  if (!claimed) return null;
  const job = claimed.jobs.find(j => String(j.deviceId) === String(candidate.deviceId) && j.runToken === token);

  return job ? { row: claimed, job } : null;
}
async function tick() {
  if (scanning || stopping || running.size >= 3 || maintenance.enabled() || (await operationLock.active())) return;
  scanning = true;
  try {
    await recover();
    const rows = await Batch.find({
      cancelled: false,
      jobs: { $elemMatch: { state: { $in: ["queued", "waiting"] }, nextAt: { $lte: new Date() } } }
    })
      .select("+session +jobs.runToken")
      .sort({ updatedAt: 1, _id: 1 })
      .limit(20)
      .lean();
    outer: for (const row of rows) {
      let denied = "";
      try {
        await authorized(row);
      } catch {
        denied = "AUTHORIZATION_EXPIRED";
      }
      if (!denied && !(await Script.exists({ _id: row.scriptId, revision: row.scriptRevision, enabled: true })))
        denied = "SCRIPT_REVISION_CHANGED";
      if (denied) {
        await Batch.updateOne(
          { _id: row._id, cancelled: false },
          { $set: { "jobs.$[job].state": "failed", "jobs.$[job].reason": denied } },
          { arrayFilters: [{ "job.state": { $in: ["queued", "waiting"] } }] }
        );
        await finishExpiry(row._id);
        changed(row.createdBy);
        continue;
      }
      for (const candidate of row.jobs
        .filter(job => ["queued", "waiting"].includes(job.state) && new Date(job.nextAt) <= new Date())
        .sort((a, b) => new Date(a.nextAt) - new Date(b.nextAt))) {
        if (stopping || running.size >= 3) break outer;
        const device = await Device.findOne({ _id: candidate.deviceId, revokedAt: null })
          .select("connectionId controller controllerUntil")
          .lean();
        if (!device) {
          await Batch.updateOne(
            {
              _id: row._id,
              cancelled: false,
              jobs: { $elemMatch: { deviceId: candidate.deviceId, state: { $in: ["queued", "waiting"] } } }
            },
            { $set: { "jobs.$.state": "failed", "jobs.$.reason": "DEVICE_REVOKED" } }
          );
          await finishExpiry(row._id);
          changed(row.createdBy);
          continue;
        }
        if (
          !device.connectionId ||
          !devices.automationOnline(String(candidate.deviceId)) ||
          (row.startWhen === "next_online" &&
            !candidate.completed &&
            device.connectionId === candidate.baselineConnection)
        ) {
          await waitJob(
            row,
            candidate,
            device.connectionId && row.startWhen === "next_online" ? "WAITING_NEXT_CONNECTION" : "DEVICE_OFFLINE"
          );
          continue;
        }
        const lease = await Lease.findById(String(candidate.deviceId)).select("expiresAt").lean();
        if (
          (device.controller && device.controller !== row.session && new Date(device.controllerUntil) > new Date()) ||
          (lease && new Date(lease.expiresAt) > new Date())
        ) {
          await waitJob(row, candidate, "DEVICE_BUSY");
          continue;
        }
        const claim = await claimJob(row, candidate);
        if (!claim) continue;
        const { row: claimed, job } = claim;
        if (job) {
          changed(row.createdBy);
          void runJob(claimed, job).catch(() => logger.warn("android.batch_job_failed"));
        }
      }
    }
  } finally {
    scanning = false;
  }
}
async function wake(deviceId) {
  await Batch.updateMany(
    { cancelled: false, "jobs.deviceId": deviceId },
    { $set: { "jobs.$[job].nextAt": new Date() } },
    { arrayFilters: [{ "job.deviceId": deviceId, "job.state": "waiting" }] }
  );
  if (started) void tick().catch(() => logger.warn("android.batch_tick_failed"));
}
async function init() {
  stopping = false;
  started = true;
  await Batch.init();
  await recover();
  devices.setAutomationListener?.(deviceId => {
    void wake(deviceId).catch(() => logger.warn("android.batch_wake_failed"));
  });
  if (!timer) {
    timer = setInterval(() => void tick().catch(() => logger.warn("android.batch_tick_failed")), 2000);
    timer.unref();
  }
  void tick().catch(() => logger.warn("android.batch_tick_failed"));
}
async function stop() {
  stopping = true;
  started = false;
  clearInterval(timer);
  timer = null;
  devices.setAutomationListener?.(null);
  for (const notice of notices.values()) clearTimeout(notice);
  notices.clear();
  for (const entry of running.values()) entry.controller.abort();
  await Promise.allSettled([...running.values()].map(entry => entry.task));
}
module.exports = { preview, create, list, get, cancel, tick, init, stop, wake, claimJob, state };
