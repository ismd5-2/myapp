"use strict";

const CronJob = require("../models/CronJob");
const CronRun = require("../models/CronRun");
const services = require("../services");
const validation = require("../services/validation");
const AppError = require("../services/appError");
const cronSchedule = require("../services/cronSchedule");
const cronHttp = require("../services/cronHttp");
const tablePresentation = require("../services/tablePresentation");

module.exports = function registerCronRoutes(router) {
  const CRON_TASKS = [
    "backup",
    "backup_verify",
    "disaster_recovery_drill",
    "http",
    "tmproxy",
    "backup_cleanup",
    "audit_cleanup",
    "analytics_cleanup",
    "email_cleanup",
    "system_log_cleanup",
    "retention_cleanup"
  ];
  const CLEANUP_TASKS = ["backup_cleanup", "audit_cleanup", "analytics_cleanup", "email_cleanup", "system_log_cleanup"];

  function auditCron(job) {
    return {
      name: job.name,
      task: job.task,
      enabled: job.enabled,
      schedule: job.schedule,
      cleanup: job.cleanup
    };
  }
  const outboundPolicy = require("../services/egress/policy");
  const outboundStore = require("../services/egress/store");
  async function cronRoute(req, request, previous = "inherit") {
    const next = request?.outbound || "inherit";
    if (previous === next) return;
    if (req.user?.role !== "admin") throw new AppError(403, "errors.forbidden");
    if (
      !["direct", "inherit"].includes(next) &&
      !outboundPolicy.choices(await outboundStore.load()).some(row => row.id === next)
    )
      throw new AppError(400, "egress.invalid");
  }
  router.get("/cron/outbound", async (req, res) => {
    if (req.user?.role !== "admin") throw new AppError(403, "errors.forbidden");
    return res.apiSuccess(outboundPolicy.choices(await outboundStore.load()));
  });
  router.get("/cron", async (req, res) => {
    // Unpaged legacy contract is kept for older integrations; current UI uses cursor paging.
    if (
      req.query.limit === undefined &&
      req.query.cursor === undefined &&
      req.query.task === undefined &&
      req.query.overview !== "1" &&
      req.query.page === undefined
    )
      return res.apiSuccess(await CronJob.find({ archivedAt: null }).sort({ name: 1 }).lean());

    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
    const task = req.query.task ? String(req.query.task) : null;
    if (task && !CRON_TASKS.includes(task)) throw new AppError(400, "errors.validation");
    let after = null;
    if (req.query.cursor !== undefined) {
      try {
        const raw = String(req.query.cursor);
        if (!/^[a-zA-Z0-9_-]{1,512}$/.test(raw)) throw new Error("Invalid cursor");
        after = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
        if (
          !after ||
          typeof after.name !== "string" ||
          !after.name ||
          after.name.length > 120 ||
          typeof after.id !== "string"
        )
          throw new Error("Invalid cursor");
        validation.objectId(after.id);
      } catch (_) {
        throw new AppError(400, "errors.validation");
      }
    }
    const filter = { _trash: { $exists: false }, archivedAt: req.query.archived === "1" ? { $ne: null } : null };
    // Scope counts to the collection before filtering or advancing the cursor.
    const overview = {};
    if (req.query.overview === "1" && !after) {
      const [counts] = await CronJob.aggregate([
        { $match: { ...filter } },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            enabled: { $sum: { $cond: ["$enabled", 1, 0] } },
            running: { $sum: { $cond: [{ $eq: ["$lastStatus", "running"] }, 1, 0] } },
            failed: { $sum: { $cond: [{ $eq: ["$lastStatus", "failed"] }, 1, 0] } }
          }
        },
        { $project: { _id: 0 } }
      ]);
      overview.summary = counts || { total: 0, enabled: 0, running: 0, failed: 0 };
    }
    if (req.query.q)
      filter.name = {
        $regex: String(req.query.q)
          .slice(0, 100)
          .replace(/[.*+?^$\{\}()|[\]\\]/g, "\\$&"),
        $options: "i"
      };
    if (["true", "false"].includes(req.query.enabled)) filter.enabled = req.query.enabled === "true";
    if (["idle", "running", "success", "failed"].includes(req.query.status)) filter.lastStatus = req.query.status;
    if (task) filter.task = task;
    const offset = tablePresentation.offset(req.query, limit);
    if (offset !== null) {
      const [items, total] = await Promise.all([
        CronJob.find(filter).sort({ name: 1, _id: 1 }).skip(offset).limit(limit).lean(),
        CronJob.countDocuments(filter)
      ]);
      return res.apiSuccess({ items, total, ...overview });
    }
    if (after) filter.$or = [{ name: { $gt: after.name } }, { name: after.name, _id: { $gt: after.id } }];
    const records = await CronJob.find(filter)
      .sort({ name: 1, _id: 1 })
      .limit(limit + 1)
      .lean();
    const items = records.slice(0, limit);
    const last = items[items.length - 1];
    return res.apiSuccess({
      items,
      ...overview,
      nextCursor:
        records.length > limit && last
          ? Buffer.from(JSON.stringify({ name: last.name, id: String(last._id) })).toString("base64url")
          : null
    });
  });
  router.get("/cron/:id/runs", async (req, res) => {
    validation.objectId(req.params.id);
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 25 });
    if (!(await CronJob.exists({ _id: req.params.id }))) throw new AppError(404, "admin.cron_not_found");
    // Preserve legacy history arrays while newer views request a paged cursor.
    if (req.query.paged !== "1" && req.query.cursor === undefined && req.query.page === undefined)
      return res.apiSuccess(await CronRun.find({ job: req.params.id }).sort({ createdAt: -1 }).limit(limit).lean());
    let after = null;
    if (req.query.cursor !== undefined) {
      try {
        const raw = String(req.query.cursor);
        if (!/^[a-zA-Z0-9_-]{1,512}$/.test(raw)) throw new Error("Invalid cursor");
        after = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
        if (!after || typeof after.at !== "string" || typeof after.id !== "string") throw new Error("Invalid cursor");
        validation.objectId(after.id);
        const date = new Date(after.at);
        if (!Number.isFinite(date.valueOf()) || date.toISOString() !== after.at) throw new Error("Invalid cursor");
        after.at = date;
      } catch (_) {
        throw new AppError(400, "errors.validation");
      }
    }
    const filter = { job: req.params.id };
    for (const [key, allowed] of Object.entries({
      status: ["running", "success", "failed", "interrupted"],
      trigger: ["manual", "scheduled"]
    })) {
      const value = req.query[key];
      if (value === undefined || value === "") continue;
      if (!allowed.includes(value)) throw new AppError(400, "errors.validation");
      filter[key] = value;
    }
    const pattern = tablePresentation.pattern(req.query.q);
    if (pattern) filter.$and = [{ $or: [{ status: pattern }, { message: pattern }] }];
    const offset = tablePresentation.offset(req.query, limit);
    if (offset !== null) {
      const [items, total] = await Promise.all([
        CronRun.find(filter).sort({ createdAt: -1, _id: -1 }).skip(offset).limit(limit).lean(),
        CronRun.countDocuments(filter)
      ]);
      return res.apiSuccess({ items, total });
    }
    if (after) filter.$or = [{ createdAt: { $lt: after.at } }, { createdAt: after.at, _id: { $lt: after.id } }];
    const records = await CronRun.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean();
    const items = records.slice(0, limit);
    const last = items[items.length - 1];
    return res.apiSuccess({
      items,
      nextCursor:
        records.length > limit && last
          ? Buffer.from(JSON.stringify({ at: new Date(last.createdAt).toISOString(), id: String(last._id) })).toString(
              "base64url"
            )
          : null
    });
  });
  router.post("/cron/preview", (req, res) => {
    return res.apiSuccess({ times: cronSchedule.preview(req.body.schedule) });
  });
  router.post("/cron", async (req, res) => {
    const name = validation.text(req.body.name, { min: 1, max: 120 });
    const task = req.body.task || "backup";
    if (!name || !CRON_TASKS.includes(task)) throw new AppError(400, "errors.validation");
    const schedule = cronSchedule.normalizeSchedule(req.body.schedule || { type: "daily", time: "03:00" });
    const request = task === "http" ? cronHttp.normalizeRequest(req.body.request) : undefined;
    if (request) await cronRoute(req, request);
    const cleanup = CLEANUP_TASKS.includes(task)
      ? {
          retentionDays: validation.integer(req.body.cleanup?.retentionDays, {
            min: 1,
            max: 3650,
            fallback: services.retention.days(services.retention.LEGACY_TASK_MAP[task])
          })
        }
      : undefined;
    if (task === "retention_cleanup" && (await CronJob.exists({ task })))
      throw new AppError(409, "errors.duplicate_data");
    const job = new CronJob({
      name,
      task,
      enabled: req.body.enabled !== false,
      schedule,
      request,
      cleanup,
      misfirePolicy: req.body.misfirePolicy || "once"
    });
    job.nextRunAt = job.enabled ? cronSchedule.nextRun(job) : null;
    if (job.enabled && !job.nextRunAt) throw new AppError(400, "errors.validation");
    await job.save();
    if (cleanup && req.body.cleanup) await services.retention.setDaysByTask(task, cleanup.retentionDays);
    require("../services/realtime").emitLocalPermission("cron.read", "cron:changed", { id: String(job._id) });
    await services.audit.record(req, {
      action: "cron.create",
      resource: "cron",
      target: job._id,
      metadata: auditCron(job)
    });
    return res.apiSuccess(job, 201);
  });
  router.patch("/cron/:id", async (req, res) => {
    validation.objectId(req.params.id);
    const job = await CronJob.findOne({ _id: req.params.id, _trash: { $exists: false } });
    if (!job) throw new AppError(404, "admin.cron_not_found");
    if (job.lastStatus === "running") throw new AppError(409, "errors.validation");
    // Editing a seeded schedule hands timing back to its administrator.
    if (job.recoveryPolicy || ["backup", "disaster_recovery_drill"].includes(job.task)) {
      job.recoveryPolicy = "manual";
      job.recoveryFailures = 0;
    }
    if (req.body.name !== undefined) {
      const name = validation.text(req.body.name, { min: 1, max: 120 });
      if (!name) throw new AppError(400, "errors.validation");
      job.name = name;
    }
    if (req.body.task !== undefined) {
      if (!CRON_TASKS.includes(req.body.task)) throw new AppError(400, "errors.validation");
      if (
        req.body.task === "retention_cleanup" &&
        (await CronJob.exists({ task: "retention_cleanup", _id: { $ne: job._id } }))
      )
        throw new AppError(409, "errors.duplicate_data");
      job.task = req.body.task;
    }
    if (req.body.enabled !== undefined) job.enabled = req.body.enabled === true;
    if (req.body.misfirePolicy !== undefined) {
      if (!["once", "skip"].includes(req.body.misfirePolicy)) throw new AppError(400, "errors.validation");
      job.misfirePolicy = req.body.misfirePolicy;
    }
    if (req.body.archived === false) job.archivedAt = null;
    if (req.body.schedule !== undefined) {
      job.schedule = cronSchedule.normalizeSchedule({ ...job.toObject().schedule, ...req.body.schedule });
    }
    if (job.task === "http") {
      const next = cronHttp.normalizeRequest(
        req.body.request !== undefined ? req.body.request : job.toObject().request
      );
      if (req.body.request?.outbound === undefined && job.request?.outbound) next.outbound = job.request.outbound;
      await cronRoute(req, next, job.request?.outbound);
      job.request = next;
    } else {
      job.request = undefined;
    }
    if (CLEANUP_TASKS.includes(job.task)) {
      const currentDays = services.retention.days(services.retention.LEGACY_TASK_MAP[job.task]);
      job.cleanup = {
        retentionDays: validation.integer(req.body.cleanup?.retentionDays, { min: 1, max: 3650, fallback: currentDays })
      };
    } else {
      job.cleanup = undefined;
    }
    job.nextRunAt = job.enabled ? cronSchedule.nextRun(job) : null;
    if (job.enabled && !job.nextRunAt) throw new AppError(400, "errors.validation");
    const values = job.toObject();
    delete values._id;
    delete values.createdAt;
    delete values.updatedAt;
    if (job.task !== "http") delete values.request;
    const changed = await CronJob.findOneAndUpdate(
      { _id: job._id, _trash: { $exists: false }, updatedAt: job.updatedAt, lastStatus: { $ne: "running" } },
      { $set: values, ...(job.task !== "http" ? { $unset: { request: "" } } : {}) },
      { returnDocument: "after", runValidators: true }
    );
    if (!changed) throw new AppError(409, "errors.validation");
    require("../services/realtime").emitLocalPermission("cron.read", "cron:changed", { id: String(job._id) });
    if (job.cleanup?.retentionDays && req.body.cleanup)
      await services.retention.setDaysByTask(job.task, job.cleanup.retentionDays);
    await services.audit.record(req, {
      action: "cron.update",
      resource: "cron",
      target: job._id,
      metadata: auditCron(job)
    });
    return res.apiSuccess(job);
  });
  router.post("/cron/:id/run", async (req, res) => {
    validation.objectId(req.params.id);
    const job = await CronJob.findOne({ _id: req.params.id, _trash: { $exists: false } });
    if (!job) throw new AppError(404, "admin.cron_not_found");
    if (req.body?.background === true) {
      const audited = await services.audit.record(req, {
        action: "cron.run_requested",
        resource: "cron",
        target: job._id,
        metadata: { name: job.name }
      });
      if (!audited) throw new AppError(503, "errors.audit_unavailable");
      return res.apiSuccess(await services.cron.enqueue(job, { request: req }), 202);
    }
    const result = await services.cron.execute(job, { request: req });
    if (!result) throw new AppError(409, "errors.validation");
    await services.audit.record(req, {
      action: "cron.run",
      resource: "cron",
      target: job._id,
      metadata: { name: job.name, lastStatus: result.lastStatus }
    });
    return res.apiSuccess(result);
  });
  router.delete("/cron/:id", async (req, res) => {
    validation.objectId(req.params.id);
    const current = await CronJob.findOne({ _id: req.params.id, _trash: { $exists: false } }).lean();
    if (!current) throw new AppError(404, "admin.cron_not_found");
    if (
      current.task === "http" &&
      !current.archivedAt &&
      require("../services/adminPermissions").can(req.user, "trash.write")
    ) {
      await services.trash.discard("core.cron-jobs", { _id: current._id }, req);
      return res.apiSuccess(null);
    }
    const job = await CronJob.findOneAndUpdate(
      { _id: req.params.id, _trash: { $exists: false }, lastStatus: { $ne: "running" } },
      { $set: { enabled: false, nextRunAt: null, archivedAt: new Date() } },
      { returnDocument: "after" }
    );
    if (!job) throw new AppError(409, "errors.validation");
    require("../services/realtime").emitLocalPermission("cron.read", "cron:changed", { id: String(job._id) });
    await services.audit.record(req, {
      action: "cron.delete",
      resource: "cron",
      target: job._id,
      metadata: { name: job.name }
    });
    return res.apiSuccess(null);
  });
};
