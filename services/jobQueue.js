const crypto = require("crypto");
const CoreJob = require("../models/CoreJob");
const AppError = require("./appError");

const handlers = new Map();
const workerId = crypto.randomUUID();
const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.JOB_QUEUE_CONCURRENCY || 2)));
let running = 0;
let timer = null;
let stopped = true;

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

async function claim() {
  const names = [...handlers.keys()];
  if (!names.length) return null;
  return CoreJob.findOneAndUpdate(
    {
      name: { $in: names },
      status: { $in: ["queued", "retry"] },
      runAt: { $lte: new Date() }
    },
    {
      $set: { status: "running", lockedAt: new Date(), workerId },
      $inc: { attempts: 1 }
    },
    { new: true, sort: { priority: -1, runAt: 1, createdAt: 1 } }
  ).lean();
}

async function execute(job) {
  running += 1;
  const started = performance.now();
  let succeeded = false;
  publish({ id: String(job._id), status: "running" });
  try {
    const handler = handlers.get(job.name);
    const result = await handler(job.payload || {}, {
      id: String(job._id),
      attempt: job.attempts,
      maxAttempts: job.maxAttempts
    });
    await CoreJob.updateOne(
      { _id: job._id, status: "running", workerId },
      {
        $set: {
          status: "completed",
          result: result === undefined ? null : result,
          lastError: "",
          lockedAt: null,
          workerId: "",
          finishedAt: new Date()
        }
      }
    );
    succeeded = true;
    publish({ id: String(job._id), status: "completed" });
  } catch (error) {
    const terminal = job.attempts >= job.maxAttempts;
    const retryDelay = Math.min(300000, 1000 * 2 ** Math.max(0, job.attempts - 1));
    await CoreJob.updateOne(
      { _id: job._id, status: "running", workerId },
      {
        $set: {
          status: terminal ? "failed" : "retry",
          lastError: String(error?.message || error || "Job failed").slice(0, 2000),
          lockedAt: null,
          workerId: "",
          runAt: terminal ? job.runAt : new Date(Date.now() + retryDelay),
          finishedAt: terminal ? new Date() : null
        }
      }
    );
    publish({ id: String(job._id), status: terminal ? "failed" : "retry" });
  } finally {
    require("./sloCapacity").recordJob(performance.now() - started, succeeded);
    running -= 1;
    schedule(0);
  }
}

async function drain() {
  if (stopped) return;
  while (running < CONCURRENCY) {
    const job = await claim();
    if (!job) break;
    execute(job).catch(() => {});
  }
  schedule(running ? 250 : 1500);
}

async function init() {
  await CoreJob.init();
  await CoreJob.updateMany(
    { status: "running" },
    {
      $set: {
        status: "retry",
        workerId: "",
        lockedAt: null,
        runAt: new Date(),
        lastError: "worker_restarted"
      }
    }
  );
  register("core.echo", async payload => ({ message: String(payload?.message || "").slice(0, 500) }));
  stopped = false;
  schedule(0);
}

function stop() {
  stopped = true;
  if (timer) clearTimeout(timer);
  timer = null;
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
      .select("-payload")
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

function registered() {
  return [...handlers.keys()].sort();
}

module.exports = { init, stop, register, registered, enqueue, list, retry, cancel };
