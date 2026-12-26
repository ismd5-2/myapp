const crypto = require("crypto");
const CoreJob = require("../models/CoreJob");
const AppError = require("./appError");
const idempotency = require("./apiIdempotency");
const lease = require("./asyncLease");
const handlers = new Map();
const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.JOB_QUEUE_CONCURRENCY || 2)));
const active = new Map();
let lastHeartbeatAt = null;
let timer = null,
  draining = null,
  stopped = true;

function register(name, handler) {
  const key = String(name || "").trim();
  if (!/^[a-z][a-z0-9_.:-]{2,120}$/i.test(key) || typeof handler !== "function") throw new Error("Invalid job handler");
  handlers.set(key, handler);
}
function publish(payload = {}) {
  try {
    require("./realtime").emitLocalPermission?.("jobs.read", "core:jobs", payload);
  } catch {}
}
function schedule(delay = 200) {
  if (stopped || timer) return;
  timer = setTimeout(
    () => {
      timer = null;
      drain().catch(error => console.warn("job_queue_drain_failed", error?.message || error));
    },
    Math.max(0, delay)
  );
  timer.unref?.();
}
async function recoverExpired() {
  const base = { status: "running", ...lease.expired() };
  const fields = { lastError: "worker_lease_expired", lockedAt: null, workerId: "", runToken: "", leaseUntil: null };
  await CoreJob.updateMany(
    { ...base, $expr: { $gte: ["$attempts", "$maxAttempts"] } },
    { $set: { ...fields, status: "failed", finishedAt: new Date() } }
  );
  await CoreJob.updateMany(
    { ...base, $expr: { $lt: ["$attempts", "$maxAttempts"] } },
    { $set: { ...fields, status: "retry", runAt: new Date() } }
  );
}
async function claim() {
  if (stopped || (await require("./operationLock").active()) || (await require("./recoveryDispatch").held()))
    return null;
  if (require("./releaseCheckpoint").peerPaused()) return null;
  const names = [...handlers.keys()];
  if (!names.length) return null;
  return CoreJob.findOneAndUpdate(
    {
      name: { $in: names },
      status: { $in: ["queued", "retry"] },
      runAt: { $lte: new Date() },
      $and: [
        ...(require("./runtimeIdentity").role() === "combined" || process.env.APP_BACKUP_OWNER === "true"
          ? []
          : [{ "payload.rule.ruleId": { $ne: "backup_overdue" } }]),
        {
          $or: [
            { targetNode: "" },
            { targetNode: { $exists: false } },
            { targetNode: require("./runtimeIdentity").nodeId() }
          ]
        },
        {
          $or: [
            { targetInstance: "" },
            { targetInstance: { $exists: false } },
            { targetInstance: require("./runtimeIdentity").instanceId }
          ]
        },
        {
          $or: [
            { sourceSha: "" },
            { sourceSha: { $exists: false } },
            { sourceSha: require("./releaseIdentity").current().releaseSha }
          ]
        }
      ]
    },
    { $set: { status: "running", lockedAt: new Date(), ...lease.identity() }, $inc: { attempts: 1 } },
    { returnDocument: "after", sort: { priority: -1, runAt: 1, createdAt: 1 } }
  ).lean();
}
async function execute(job, guard) {
  const started = performance.now();
  let succeeded = false,
    deadline,
    onAbort;
  publish({ id: String(job._id), status: "running" });
  try {
    guard.assert();
    deadline = setTimeout(() => guard.abort("job_runtime_timeout"), 300_000);
    deadline.unref?.();
    const result = await Promise.race([
      Promise.resolve().then(() => {
        const invoke = writer =>
          handlers.get(job.name)(job.payload || {}, {
            id: String(job._id),
            runToken: job.runToken,
            attempt: job.attempts,
            maxAttempts: job.maxAttempts,
            idempotencyKey: String(job._id),
            signal: writer ? AbortSignal.any([guard.signal, writer.signal]) : guard.signal,
            assertLease: () => {
              guard.assert();
              writer?.assertLease();
            }
          });
        // Backup owns the write/drain gate and must not wait for its own queue writer.
        return job.name === "management.run" ? invoke(null) : require("./backgroundWrites").run(invoke);
      }),
      new Promise((_, reject) => {
        onAbort = () => reject(guard.signal.reason);
        guard.signal.addEventListener("abort", onAbort, { once: true });
        if (guard.signal.aborted) onAbort();
      })
    ]);
    guard.assert();
    const updated = await CoreJob.updateOne(guard.filter(), {
      $set: {
        status: "completed",
        result: result === undefined ? null : result,
        lastError: "",
        lockedAt: null,
        workerId: "",
        runToken: "",
        leaseUntil: null,
        finishedAt: new Date()
      }
    });
    succeeded = updated.matchedCount === 1;
    if (succeeded) publish({ id: String(job._id), status: "completed" });
  } catch (error) {
    const cancelled = job.name === "storage.copy" && error?.code === "task_user_cancelled";
    const terminal =
      cancelled ||
      job.attempts >= job.maxAttempts ||
      error?.code === "job_runtime_timeout" ||
      (job.name === "database.process" && error?.code === "database_job_stopped");
    const status = cancelled ? "cancelled" : terminal ? "failed" : "retry";
    const backoff = Math.min(300000, 1000 * 2 ** Math.max(0, job.attempts - 1));
    const retryDelay = Math.max(backoff, Math.min(30 * 86400000, Number(error?.retryDelayMs) || 0));
    // Token/expiry fencing prevents stale workers from completing or retrying newer runs.
    const updated = await CoreJob.updateOne(guard.filter(), {
      $set: {
        status,
        lastError: String(error?.message || error).slice(0, 2000),
        lockedAt: null,
        workerId: "",
        runToken: "",
        leaseUntil: null,
        runAt: terminal ? job.runAt : new Date(Date.now() + retryDelay),
        finishedAt: terminal ? new Date() : null
      }
    });
    if (updated.matchedCount) publish({ id: String(job._id), status });
  } finally {
    clearTimeout(deadline);
    guard.signal.removeEventListener("abort", onAbort);
    await guard.close();
    require("./sloCapacity").recordJob(performance.now() - started, succeeded);
    schedule(0);
  }
}
function drain() {
  if (draining) return draining;
  draining = (async () => {
    if (stopped) return;
    lastHeartbeatAt = new Date().toISOString();
    if (await require("./recoveryDispatch").held()) return;
    await recoverExpired();
    while (!stopped && active.size < CONCURRENCY) {
      const job = await claim();
      if (!job) break;
      const guard = lease.monitor(CoreJob, job);
      const work = require("./requestScope")
        .runCorrelation(job.requestId, () => execute(job, guard))
        .catch(error => console.warn("job_execute_failed", error?.message))
        .finally(() => {
          active.delete(work);
          schedule(0);
        });
      active.set(work, { guard, job });
      if (stopped) guard.abort("worker_shutdown");
    }
  })().finally(() => {
    draining = null;
    schedule(active.size ? 250 : 1500);
  });
  return draining;
}
async function init() {
  await CoreJob.init();
  if (!(await require("./recoveryDispatch").held())) await recoverExpired();
  register("core.echo", async payload => ({ message: String(payload?.message || "").slice(0, 500) }));
  const cacheRebuild = require("./cacheRebuild");
  register(cacheRebuild.kind, cacheRebuild.runJob);
  const studio = require("./studioSchedules");
  register(studio.kind, studio.run);
  const delivery = require("./websiteDelivery");
  register(delivery.kind, delivery.run);
  if (!(await require("./recoveryDispatch").held()))
    await studio.recover().catch(() => console.warn("studio_dispatch_pending"));
  stopped = false;
  schedule(0);
}
function stop() {
  stopped = true;
  clearTimeout(timer);
  timer = null;
}
async function waitForActive({ timeoutMs = 5000 } = {}) {
  stop();
  await draining;
  let timeout;
  try {
    await Promise.race([
      Promise.allSettled([...active.keys()]),
      new Promise(resolve => {
        timeout = setTimeout(resolve, timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timeout);
  }
  for (const { guard } of active.values()) guard.abort("worker_shutdown");
  await Promise.allSettled([...active.keys()]);
}

function assertDedupeIdentity(job, data) {
  // Legacy jobs have no stored request hash; compare immutable persisted request
  // fields so a retry never silently returns a different job.
  const identity = row =>
    idempotency.fingerprint({
      name: row.name,
      payload: row.payload || {},
      actor: String(row.createdBy || ""),
      targetNode: row.targetNode || "",
      targetInstance: row.targetInstance || "",
      sourceSha: row.sourceSha || ""
    });
  if (identity(job) !== identity(data)) throw new AppError(409, "wallet.request_conflict");
}

async function enqueue(name, payload = {}, options = {}) {
  if (!handlers.has(name)) throw new AppError(400, "errors.validation");
  return enqueueDurable(name, payload, options);
}
async function enqueueDurable(name, payload = {}, options = {}) {
  if (!/^[a-z][a-z0-9_.:-]{2,120}$/i.test(name || "")) throw new AppError(400, "errors.validation");
  const maxAttempts = Math.max(1, Math.min(10, Number(options.maxAttempts) || 3));
  const data = {
    requestId: require("./requestScope").correlation(),
    name,
    payload,
    targetNode: options.targetNode || "",
    targetInstance: options.targetInstance || "",
    sourceSha: options.sourceSha || "",
    priority: Math.max(-100, Math.min(100, Number(options.priority) || 0)),
    maxAttempts,
    runAt: new Date(Date.now() + Math.max(0, Number(options.delayMs) || 0)),
    createdBy: options.createdBy || null
  };
  // A domain checkpoint and its queue entry must commit together. The regular
  // drain loop only sees committed rows and will pick the work up after restart.
  if (options.session) {
    if (options.dedupeKey !== undefined || !options.session.inTransaction())
      throw new AppError(400, "errors.validation");
    const [job] = await CoreJob.create([data], { session: options.session });
    return job.toObject();
  }
  let job;
  if (options.dedupeKey !== undefined) {
    if (
      typeof options.dedupeKey !== "string" ||
      !options.dedupeKey.trim() ||
      options.dedupeKey.length > 240 ||
      /[\u0000-\u001f\u007f]/.test(options.dedupeKey)
    )
      throw new AppError(400, "errors.validation");
    data.dedupeKey = options.dedupeKey;
    try {
      job = await CoreJob.findOneAndUpdate(
        { dedupeKey: data.dedupeKey },
        { $setOnInsert: data },
        { returnDocument: "after", upsert: true }
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
      job = await CoreJob.findOne({ dedupeKey: data.dedupeKey });
    }
    if (!job) throw new AppError(503, "errors.internal");
    assertDedupeIdentity(job, data);
  } else job = await CoreJob.create(data);
  schedule(0);
  publish({ id: String(job._id), status: job.status });
  return job.toObject();
}

async function list({
  page,
  limit,
  status = "",
  name = "",
  q = "",
  cursor,
  mode,
  archived = false,
  includeTotal = false
} = {}) {
  const apiContract = require("./apiContract");
  const apiPagination = require("./apiPagination");
  if (status && !["queued", "running", "retry", "completed", "failed", "cancelled"].includes(status))
    throw new AppError(400, "errors.validation");
  if (typeof name !== "string" || name.length > 120 || (name && !/^[a-zA-Z0-9._:-]+$/.test(name)))
    throw new AppError(400, "errors.validation");
  if (typeof q !== "string" || q.length > 120) throw new AppError(400, "errors.validation");
  const scope = { archivedAt: archived ? { $ne: null } : null };
  const filter = { ...scope };
  if (status) filter.status = status;
  if (name) filter.name = name;
  if (q.trim()) {
    const term = q.trim();
    const regex = new RegExp(require("./validation").escapeRegex(term), "i");
    filter.$or = [{ name: regex }, { status: regex }];
    if (/^[a-f0-9]{24}$/i.test(term)) filter.$or.push({ _id: term });
  }
  const bounded = apiContract.pageLimit({ page, limit }, { defaultPage: 1, defaultLimit: 10, maxPage: 100000 });
  const cursorMode = mode === "cursor" || cursor !== undefined;
  if (mode !== undefined && mode !== "cursor") throw new AppError(400, "errors.validation");
  if (cursorMode && page !== undefined) throw new AppError(400, "errors.validation");
  if (cursor !== undefined) {
    const before = apiPagination.parse({ limit: bounded.limit, cursor }).before;
    filter._id = { $lt: before };
  }
  const query = CoreJob.find(filter).sort({ _id: -1 });
  if (!cursorMode) query.skip((bounded.page - 1) * bounded.limit);
  const items = await query
    .limit(bounded.limit + (cursorMode ? 1 : 0))
    .select("-payload -runToken")
    .lean();
  if (cursorMode) {
    const nextCursor = items.length > bounded.limit ? String(items[bounded.limit - 1]._id) : null;
    return { items: items.slice(0, bounded.limit), limit: bounded.limit, nextCursor, hasMore: Boolean(nextCursor) };
  }
  const total = await CoreJob.countDocuments(filter);
  const result = { items, total, page: bounded.page, limit: bounded.limit };
  if (includeTotal) result.recordsTotal = status || name || q.trim() ? await CoreJob.countDocuments(scope) : total;
  return result;
}

async function detail(id) {
  const validation = require("./validation");
  validation.objectId(id);
  const job = await CoreJob.findById(id).select("-payload -runToken -dedupeKey").lean();
  if (!job) throw new AppError(404, "errors.not_found");
  return job;
}

async function retry(id) {
  const result = await CoreJob.findOneAndUpdate(
    { _id: id, name: { $ne: "database.process" }, status: { $in: ["failed", "cancelled"] }, archivedAt: null },
    [
      {
        $set: {
          status: "queued",
          attempts: 0,
          runAt: { $cond: [{ $eq: ["$name", "website.notify"] }, { $max: ["$$NOW", "$runAt"] }, "$$NOW"] },
          lastError: "",
          result: null,
          finishedAt: null,
          workerId: "",
          lockedAt: null,
          runToken: "",
          leaseUntil: null
        }
      }
    ],
    { updatePipeline: true, returnDocument: "after" }
  );
  if (!result) throw new AppError(409, "errors.validation");
  schedule(0);
  publish({ id: String(result._id), status: "queued" });
  return result.toObject();
}

async function cancel(id) {
  const result = await CoreJob.findOneAndUpdate(
    { _id: id, name: { $ne: "database.process" }, status: { $in: ["queued", "retry"] }, archivedAt: null },
    { $set: { status: "cancelled", finishedAt: new Date() } },
    { returnDocument: "after" }
  );
  if (!result) throw new AppError(409, "errors.validation");
  publish({ id: String(result._id), status: "cancelled" });
  return result.toObject();
}

async function archive(req, id, remove) {
  require("./validation").objectId(id);
  const actor = req.user._id;
  return require("./audit").transaction(
    req,
    { action: remove ? "job.archive" : "job.restore", resource: "job", target: id },
    async ({ session, afterCommit }) => {
      const patch = remove ? { archivedAt: new Date(), archivedBy: actor } : { archivedAt: null, archivedBy: null };
      const job = await CoreJob.findOneAndUpdate(
        { _id: id, status: "failed", archivedAt: remove ? null : { $ne: null }, leaseUntil: null },
        { $set: patch },
        { returnDocument: "after", session }
      )
        .select("-payload -runToken -dedupeKey")
        .lean();
      if (!job) throw new AppError(409, "errors.validation");
      afterCommit(() => publish({ id, status: "failed", archived: remove }));
      return job;
    }
  );
}

function unregister(name, handler) {
  if (handlers.get(name) !== handler) return false;
  handlers.delete(name);
  return true;
}

function registered() {
  return [...handlers.keys()].sort();
}

function health() {
  return {
    state: stopped
      ? "stopped"
      : lastHeartbeatAt && Date.now() - Date.parse(lastHeartbeatAt) < 15000
        ? "up"
        : "unavailable",
    measuredAt: lastHeartbeatAt,
    scope: "process",
    active: active.size
  };
}

module.exports = {
  init,
  stop,
  drain: waitForActive,
  recoverExpired,
  register,
  unregister,
  registered,
  archive,
  health,
  workerActivity: () => ({
    health: health().state,
    concurrency: CONCURRENCY,
    activity: [...active.values()].map(({ job }) => ({
      id: String(job._id),
      name: job.name,
      startedAt: job.lockedAt,
      attempt: job.attempts
    }))
  }),
  enqueue,
  enqueueDurable,
  list,
  detail,
  retry,
  cancel
};
