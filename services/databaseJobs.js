"use strict";

const crypto = require("node:crypto");
const mongoose = require("mongoose");
const AppError = require("./appError");
const Job = require("../models/DatabaseJob");
const CoreJob = require("../models/CoreJob");
const Audit = require("../models/AuditLog");
const User = require("../models/User");
const queue = require("./jobQueue");
const tasks = require("./systemTasks");
const permissions = require("./permissionEngine");
const realtime = require("./realtime");

const DAY = 86400000;
const handlers = new Map();
const QUEUE = "database.process";
const now = () => new Date();
const same = (a, b) => String(a) === String(b);
const own = (job, user) => same(job.owner, user?._id);
const scope = job => ({ database: job.database, collection: job.collectionName });
function check(ok, status = 400) {
  if (!ok)
    throw new AppError(
      status,
      {
        403: "errors.forbidden",
        404: "errors.not_found",
        409: "errors.conflict",
        413: "errors.validation",
        429: "errors.rate_limited"
      }[status] || "errors.validation"
    );
}
function objectId(id) {
  check(typeof id === "string" && /^[a-f0-9]{24}$/.test(id));
  return new mongoose.Types.ObjectId(id);
}
function need(user, ...grants) {
  check(user?._id && grants.every(grant => permissions.can(user, grant)), 403);
}
function register(kind, handler) {
  handlers.set(kind, handler);
}
function adapter(kind) {
  const handler = handlers.get(kind);
  check(handler, 404);
  return handler;
}
function seal(job) {
  // Only immutable intent belongs to the review. Worker checkpoints live separately.
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify([
        String(job._id),
        String(job.owner),
        job.kind,
        job.database,
        job.collectionName,
        job.review,
        job.validUntil.toISOString(),
        adapter(job.kind).dynamic?.(job) ? null : job.total,
        job.payload
      ])
    )
    .digest("hex");
}
function verify(job) {
  check(job.digest === seal(job) && job.validUntil > now(), 409);
  if (job.review) check(job.approver && !same(job.approver, job.owner) && job.approvedDigest === job.digest, 403);
}
async function audit(job, action, actor, session, extra = {}) {
  await Audit.create(
    [
      {
        actor,
        action: "database.job_" + action,
        resource: "database",
        target: job.database + "." + job.collectionName,
        metadata: { kind: job.kind, jobId: String(job._id), digest: job.digest, ...extra }
      }
    ],
    { session }
  );
}
async function atomic(work) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session), {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
      maxCommitTimeMS: 5000
    });
  } finally {
    await session.endSession();
  }
}
function notify(job) {
  realtime.emitLocalUser(String(job.owner), "database:job", { id: String(job._id), kind: job.kind });
  if (job.status === "pending")
    realtime.emitLocalPermission("database.governance.approve", "database:review", { kind: job.kind });
}
function describe(job, user, detail = false) {
  return {
    id: String(job._id),
    ...scope(job),
    kind: job.kind,
    owner: own(job, user),
    digest: job.digest,
    status: job.status,
    command: job.command,
    review: job.review,
    approved: !!job.approvedDigest,
    createdAt: job.createdAt,
    validUntil: job.validUntil,
    processed: job.processed,
    total: job.total,
    applied: job.applied,
    skipped: job.skipped,
    taskId: job.taskId,
    error: job.error,
    counting: Boolean(adapter(job.kind).dynamic?.(job) && !job.total && !["completed", "partial"].includes(job.status)),
    ...adapter(job.kind).describe(job, detail)
  };
}
async function create(
  user,
  {
    kind,
    database,
    collection,
    payload,
    review = false,
    total,
    dedupeKey,
    validFor = DAY,
    retention = 30 * DAY,
    autoStart = false
  }
) {
  await Promise.all([Job.init(), Audit.init(), CoreJob.init()]);
  const job = new Job({
    owner: user._id,
    kind,
    database,
    collectionName: collection,
    payload: JSON.parse(JSON.stringify(payload)),
    review,
    total,
    status: review ? "pending" : autoStart ? "queued" : "preview",
    validUntil: new Date(Date.now() + validFor),
    expiresAt: new Date(Date.now() + retention),
    dedupeKey
  });
  check(!autoStart || !review);
  job.digest = seal(job);
  await atomic(async session => {
    if (autoStart) job.queueId = await enqueue(job, session);
    await job.save({ session });
    await audit(job, review ? "requested" : autoStart ? "queued" : "previewed", user._id, session, { total });
  });
  notify(job);
  return describe(job.toObject(), user, true);
}
// A worker may die before entering its catch block. A terminal queue record
// cannot be resumed by the generic Jobs API. Expose this state to the owner.
async function reconcile(job, session) {
  if (!["running", "queued"].includes(job.status)) return job;
  const entry = await CoreJob.findById(job.queueId).select("status").session(session).lean();
  if (entry && !["failed", "cancelled", "completed"].includes(entry.status)) return job;
  return { ...job, persistedStatus: job.status, status: "failed", error: "interrupted", command: "" };
}
async function get(id, session = null) {
  const job = await Job.findById(objectId(id)).session(session).lean();
  check(job && job.expiresAt > now(), 404);
  return reconcile(job, session);
}
async function detail(user, input) {
  const job = await get(input.id);
  await adapter(job.kind).access(user, job, "read");
  return describe(job, user, true);
}
async function list(user, input) {
  const handler = adapter(input.kind);
  const filter = await handler.list(user, input);
  if (input.before) filter._id = { $lt: objectId(input.before) };
  const rows = await Job.find({ ...filter, kind: input.kind, expiresAt: { $gt: now() } })
    .select("-payload.rows -results")
    .sort({ _id: -1 })
    .limit(26)
    .lean();
  return {
    items: rows.slice(0, 25).map(row => describe(row, user)),
    nextCursor: rows.length > 25 ? String(rows[24]._id) : null
  };
}
async function enqueue(job, session) {
  const entry = await queue.enqueue(QUEUE, { id: String(job._id) }, { createdBy: job.owner, maxAttempts: 5, session });
  return entry._id;
}
async function command(user, body, action) {
  check(body && typeof body === "object");
  const job = await get(body.id);
  const handler = adapter(job.kind);
  await handler.access(user, job, action);
  check(body.digest === job.digest && seal(job) === job.digest, 409);
  const update = {};
  const source = {
    _id: job._id,
    status: job.persistedStatus || job.status,
    digest: job.digest,
    queueId: job.queueId,
    ...(action === "pause" || action === "cancel" ? {} : { processed: job.processed })
  };
  if (["approve", "reject"].includes(action)) {
    check(!own(job, user), 403);
    check(job.review && job.status === "pending" && job.validUntil > now(), 409);
    update.status = action === "approve" ? "approved" : "rejected";
    update.approver = user._id;
    if (action === "approve") update.approvedDigest = job.digest;
  } else {
    check(own(job, user), 403);
    if (["execute", "resume"].includes(action)) {
      verify(job);
      check(
        action === "execute"
          ? job.status === (job.review ? "approved" : "preview")
          : ["paused", "failed"].includes(job.status),
        409
      );
      if (handler.beforeRun) await handler.beforeRun(job, user, body);
      update.status = "queued";
      update.command = "";
      update.error = "";
    } else if (action === "pause" || action === "cancel") {
      check(
        (action === "cancel"
          ? ["preview", "approved", "pending", "queued", "running", "paused", "failed"]
          : ["queued", "running"]
        ).includes(job.status),
        409
      );
      if (job.status === "running") {
        update.command = action;
        source.command = { $in: ["", null] };
      } else update.status = action === "pause" ? "paused" : "cancelled";
    } else check(false);
  }
  const saved = await atomic(async session => {
    if (update.status === "queued") update.queueId = await enqueue(job, session);
    const next = await Job.findOneAndUpdate(source, { $set: update }, { session, returnDocument: "after" }).lean();
    check(next, 409);
    await audit(next, action, user._id, session);
    return next;
  });
  notify(saved);
  return describe(saved, user, true);
}
async function userById(id, session) {
  const user = await User.findOne({ _id: id, status: "active", active: true, archivedAt: null })
    .select("_id role permissions")
    .session(session)
    .lean();
  check(user && user.permissions?.login !== false, 403);
  return user;
}
async function authorize(job, handler, session) {
  verify(job);
  const owner = await userById(job.owner, session);
  await handler.access(owner, job, "worker");
  if (job.review) await handler.access(await userById(job.approver, session), job, "reviewer");
  return owner;
}
async function verifyLease(context, session) {
  context.assertLease();
  check(
    context.runToken &&
      (await CoreJob.exists({
        _id: context.id,
        name: QUEUE,
        status: "running",
        runToken: context.runToken,
        leaseUntil: { $gt: now() }
      }).session(session)),
    409
  );
}
function filter(job, context) {
  return {
    _id: job._id,
    queueId: context.id,
    workerToken: context.runToken,
    processed: job.processed,
    status: "running",
    digest: job.digest
  };
}
// This checkpoint is written in the same transaction as business data, revisions and audit events.
async function checkpoint(job, context, session, result) {
  const { processed, applied = 0, skipped = 0, results = [], checkpoint = job.checkpoint } = result;
  const dynamic = adapter(job.kind).dynamic?.(job);
  const done = dynamic ? result.done === true : processed + job.processed === job.total;
  check(
    Number.isSafeInteger(processed) &&
      processed >= 0 &&
      (processed > 0 || (dynamic && done)) &&
      (dynamic || processed + job.processed <= job.total) &&
      applied >= 0 &&
      skipped >= 0 &&
      applied + skipped === processed,
    409
  );
  const status = done ? (job.skipped + skipped ? "partial" : "completed") : "running";
  context.assertLease();
  const saved = await Job.findOneAndUpdate(
    filter(job, context),
    {
      $inc: { processed, applied, skipped },
      $set: {
        checkpoint,
        status,
        ...(done ? { command: "" } : {}),
        ...(dynamic && done ? { total: job.processed + processed } : {})
      },
      ...(results.length ? { $push: { results: { $each: results } } } : {})
    },
    { session, returnDocument: "after" }
  ).lean();
  check(saved, 409);
  await audit(saved, "checkpoint", job.owner, session, { processed: saved.processed, applied, skipped, status });
  return saved;
}
async function workBatch(job, context, task) {
  const handler = adapter(job.kind);
  let prepared;
  if (handler.prepare && !job.command) {
    await verifyLease(context, null);
    const owner = await authorize(job, handler, null);
    prepared = await handler.prepare(job, context, owner);
  }
  return atomic(async session => {
    const current = await Job.findOne(filter(job, context)).session(session).lean();
    check(current, 409);
    await verifyLease(context, session);
    task.assertLease();
    if (current.command) {
      const status = current.command === "pause" ? "paused" : "cancelled";
      const saved = await Job.findOneAndUpdate(
        filter(current, context),
        { $set: { status, command: "" } },
        { session, returnDocument: "after" }
      ).lean();
      check(saved, 409);
      await audit(current, status, current.owner, session);
      return saved;
    }
    const owner = await authorize(current, handler, session);
    const result = await handler.step(current, session, owner, prepared, context);
    task.assertLease();
    return checkpoint(current, context, session, result);
  });
}
async function run({ id }, context) {
  const first = await get(id);
  if (!same(first.queueId, context.id) || !["queued", "running"].includes(first.status))
    return { status: first.status };
  await verifyLease(context, null);
  const handler = adapter(first.kind);
  const task = await tasks.start({
    kind: first.kind,
    title: first.kind,
    actor: first.owner,
    metadata: { jobId: id, ...handler.taskInfo?.(first) }
  });
  let job = first;
  const started = Date.now();
  try {
    job = await atomic(async session => {
      await verifyLease(context, session);
      return Job.findOneAndUpdate(
        { _id: first._id, queueId: context.id, status: { $in: ["queued", "running"] } },
        { $set: { status: "running", taskId: task.id, workerToken: context.runToken } },
        { session, returnDocument: "after" }
      ).lean();
    });
    check(job, 409);
    notify(job);
    while (job.status === "running") {
      job = await workBatch(job, context, task);
      await task.update(
        {
          completed: job.processed,
          total: job.total || null,
          unit: "rows",
          stage: job.status,
          metadata: {
            applied: job.applied,
            skipped: job.skipped,
            remaining: job.total ? job.total - job.processed : null
          }
        },
        job.applied + " / " + (job.total || "…") + " · " + job.skipped
      );
      notify(job);
      if (job.status === "running" && Date.now() - started >= 120000) {
        // Yield before CoreJob's five-minute limit. The next worker resumes from durable state.
        job = await atomic(async session => {
          const queueId = await enqueue(job, session);
          const next = await Job.findOneAndUpdate(
            filter(job, context),
            { $set: { queueId, status: "queued" } },
            { session, returnDocument: "after" }
          ).lean();
          check(next, 409);
          return next;
        });
      }
    }
    await task.success(
      job.status + " · " + job.applied + " / " + job.total + " · " + job.skipped,
      {
        applied: job.applied,
        skipped: job.skipped,
        remaining: job.total ? job.total - job.processed : null
      },
      job.status === "completed" ? "success" : job.status === "cancelled" ? "cancelled" : "partial_success"
    );
    if (handler.finish) await handler.finish(job);
    return { status: job.status, processed: job.processed };
  } catch (error) {
    const code =
      handler.failure?.(error) ||
      (error?.statusCode === 403
        ? "forbidden"
        : error?.statusCode === 409
          ? "conflict"
          : error?.code === 11000
            ? "duplicate"
            : "failed");
    await task.fail(Object.assign(new Error(code), { code })).catch(() => {});
    if (context.signal.aborted) throw new Error(code);
    const failed = await atomic(async session => {
      await verifyLease(context, session);
      return Job.findOneAndUpdate(
        { _id: first._id, queueId: context.id, workerToken: context.runToken, status: "running" },
        { $set: { status: "failed", error: code, command: "" } },
        { session, returnDocument: "after" }
      ).lean();
    });
    if (failed) {
      notify(failed);
      throw Object.assign(new Error(code), { code: "database_job_stopped" });
    }
    throw new Error(code);
  } finally {
    await handler.close?.(context);
  }
}
queue.register(QUEUE, run);
module.exports = {
  register,
  create,
  command,
  detail,
  list,
  get,
  describe,
  run,
  atomic,
  audit,
  objectId,
  need,
  check,
  own,
  scope,
  DAY
};
