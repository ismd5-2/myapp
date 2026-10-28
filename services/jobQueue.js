const crypto = require("crypto");
const CoreJob = require("../models/CoreJob");
const AppError = require("./appError");
const lease = require("./asyncLease");
const handlers = new Map();
const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.JOB_QUEUE_CONCURRENCY || 2)));
const active = new Map();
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
  if (stopped || (await require("./operationLock").active())) return null;
  const names = [...handlers.keys()];
  if (!names.length) return null;
  return CoreJob.findOneAndUpdate(
    { name: { $in: names }, status: { $in: ["queued", "retry"] }, runAt: { $lte: new Date() } },
    { $set: { status: "running", lockedAt: new Date(), ...lease.identity() }, $inc: { attempts: 1 } },
    { new: true, sort: { priority: -1, runAt: 1, createdAt: 1 } }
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
      Promise.resolve().then(() =>
        require("./backgroundWrites").run(writer =>
          handlers.get(job.name)(job.payload || {}, {
            id: String(job._id),
            attempt: job.attempts,
            maxAttempts: job.maxAttempts,
            idempotencyKey: String(job._id),
            signal: AbortSignal.any([guard.signal, writer.signal]),
            assertLease: () => {
              guard.assert();
              writer.assertLease();
            }
          })
        )
      ),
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
    const terminal = job.attempts >= job.maxAttempts || error?.code === "job_runtime_timeout";
    const retryDelay = Math.min(300000, 1000 * 2 ** Math.max(0, job.attempts - 1));
    // Token/expiry fencing prevents stale workers from completing or retrying newer runs.
    const updated = await CoreJob.updateOne(guard.filter(), {
      $set: {
        status: terminal ? "failed" : "retry",
        lastError: String(error?.message || error).slice(0, 2000),
        lockedAt: null,
        workerId: "",
        runToken: "",
        leaseUntil: null,
        runAt: terminal ? job.runAt : new Date(Date.now() + retryDelay),
        finishedAt: terminal ? new Date() : null
      }
    });
    if (updated.matchedCount) publish({ id: String(job._id), status: terminal ? "failed" : "retry" });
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
    await recoverExpired();
    while (!stopped && active.size < CONCURRENCY) {
      const job = await claim();
      if (!job) break;
      const guard = lease.monitor(CoreJob, job);
      const work = execute(job, guard)
        .catch(error => console.warn("job_execute_failed", error?.message))
        .finally(() => {
          active.delete(work);
          schedule(0);
        });
      active.set(work, guard);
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
  await recoverExpired();
  register("core.echo", async payload => ({ message: String(payload?.message || "").slice(0, 500) }));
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
  for (const guard of active.values()) guard.abort("worker_shutdown");
  await Promise.allSettled([...active.keys()]);
}

async function enqueue(name, payload = {}, options = {}) {
  if (!handlers.has(name)) throw new AppError(400, "errors.validation");
  const maxAttempts = Math.max(1, Math.min(10, Number(options.maxAttempts) || 3));
  const data = {
    name,
    payload,
    priority: Math.max(-100, Math.min(100, Number(options.priority) || 0)),
    maxAttempts,
    runAt: new Date(Date.now() + Math.max(0, Number(options.delayMs) || 0)),
    createdBy: options.createdBy || null
  };
  let job;
  if (options.dedupeKey) {
    data.dedupeKey = String(options.dedupeKey);
    try {
      job = await CoreJob.findOneAndUpdate(
        { dedupeKey: data.dedupeKey },
        { $setOnInsert: data },
        { new: true, upsert: true }
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
      job = await CoreJob.findOne({ dedupeKey: data.dedupeKey });
    }
  } else job = await CoreJob.create(data);
  schedule(0);
  publish({ id: String(job._id), status: job.status });
  return job.toObject();
}

async function list({ page = 1, limit = 10, status = "", name = "" } = {}) {
  const filter = {};
  if (status) filter.status = status;
  if (name) filter.name = name;
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 10));
  const [items, total] = await Promise.all([
    CoreJob.find(filter)
      .sort({ _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .select("-payload -runToken")
      .lean(),
    CoreJob.countDocuments(filter)
  ]);
  return { items, total, page: safePage, limit: safeLimit };
}

async function retry(id) {
  const result = await CoreJob.findOneAndUpdate(
    { _id: id, status: { $in: ["failed", "cancelled"] } },
    {
      $set: {
        status: "queued",
        attempts: 0,
        runAt: new Date(),
        lastError: "",
        result: null,
        finishedAt: null,
        workerId: "",
        lockedAt: null
      }
    },
    { new: true }
  );
  if (!result) throw new AppError(409, "errors.validation");
  schedule(0);
  publish({ id: String(result._id), status: "queued" });
  return result.toObject();
}

async function cancel(id) {
  const result = await CoreJob.findOneAndUpdate(
    { _id: id, status: { $in: ["queued", "retry"] } },
    { $set: { status: "cancelled", finishedAt: new Date() } },
    { new: true }
  );
  if (!result) throw new AppError(409, "errors.validation");
  publish({ id: String(result._id), status: "cancelled" });
  return result.toObject();
}

function unregister(name, handler) {
  if (handlers.get(name) !== handler) return false;
  handlers.delete(name);
  return true;
}

function registered() {
  return [...handlers.keys()].sort();
}

module.exports = {
  init,
  stop,
  drain: waitForActive,
  recoverExpired,
  register,
  unregister,
  registered,
  enqueue,
  list,
  retry,
  cancel
};
