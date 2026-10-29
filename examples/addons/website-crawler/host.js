/** Durable owner-scoped jobs. Credentials are encrypted and erased on terminal states. */
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { normalize, displayUrl, crawl } = require("./crawler");

module.exports = host => {
  const { AppError, secrets, realtime, jobs, cron, manager } = host.services;
  const resourceLimits = actor => ({
    pages: host.limits.upper("crawlPages", 100, actor),
    bytes: host.limits.upper("crawlBytes", 100 * 1024 * 1024, actor),
    file: host.limits.upper("crawlFileBytes", 5 * 1024 * 1024, actor),
    depth: host.limits.upper("crawlDepth", 10, actor),
    runtime: host.limits.get("crawlRuntimeMs", 240000, actor)
  });
  const schema = new host.mongoose.Schema(
    {
      owner: { type: host.mongoose.Schema.Types.ObjectId, required: true },
      requestId: { type: String, required: true },
      fingerprint: { type: String, select: false },
      secret: { type: String, select: false },
      url: String,
      status: { type: String, default: "queued" },
      active: { type: Boolean, default: true },
      revision: { type: Number, default: 0 },
      queueId: String,
      runToken: String,
      node: String,
      done: { type: Number, default: 0 },
      queued: { type: Number, default: 1 },
      bytes: { type: Number, default: 0 },
      pages: { type: Number, default: 0 },
      assets: { type: Number, default: 0 },
      errorCount: { type: Number, default: 0 },
      limited: Boolean,
      archive: Boolean,
      stopCode: String,
      expiresAt: { type: Date, required: true, index: true }
    },
    { timestamps: true }
  );
  schema.index({ owner: 1, requestId: 1 }, { unique: true });
  schema.index({ owner: 1, active: 1 }, { unique: true, partialFilterExpression: { active: true } });
  const Job = host.model("CrawlJob", schema);
  const root = path.join(host.dataRoot, "native", host.id, "crawls");
  const controllers = new Map();
  let stopped = false,
    handlerName,
    timer,
    recovering = false;
  const event = "addon:website-crawler:job";
  const dir = id => path.join(root, String(id));
  const serialize = row => ({
    id: String(row._id),
    revision: row.revision,
    url: row.url,
    status: row.status,
    done: row.done,
    queued: row.queued,
    bytes: row.bytes,
    pages: row.pages,
    assets: row.assets,
    errors: row.errorCount,
    limited: !!row.limited,
    archive: !!row.archive,
    stopCode: row.stopCode || "",
    expiresAt: row.expiresAt,
    createdAt: row.createdAt
  });
  const emit = row => {
    if (row && !stopped) realtime.emitLocalUser(String(row.owner), event, serialize(row));
  };
  const error = code =>
    new AppError(
      code,
      code === 404 ? "addons.not_found" : code === 429 ? "addons.budget_exceeded" : "errors.validation"
    );
  const owner = req => req.user._id;
  const filter = req => {
    if (!/^[a-f0-9]{24}$/.test(String(req.params.id))) throw error(404);
    return { _id: req.params.id, owner: owner(req), expiresAt: { $gt: new Date() } };
  };
  async function update(query, values) {
    values = { ...values };
    if (values.errors !== undefined) {
      values.errorCount = values.errors;
      delete values.errors;
    }
    const row = await Job.findOneAndUpdate(query, { $set: values, $inc: { revision: 1 } }, { new: true }).lean();
    emit(row);
    return row;
  }
  async function terminal(query, values) {
    return update(query, { ...values, active: false, secret: "", runToken: "", queued: 0 });
  }
  async function run(payload, context) {
    const token = crypto.randomUUID();
    const row = await Job.findOneAndUpdate(
      { _id: payload.id, status: "queued", active: true, expiresAt: { $gt: new Date() } },
      {
        $set: { status: "running", runToken: token, node: process.env.CLUSTER_NODE_ID || "single" },
        $inc: { revision: 1 }
      },
      { new: true }
    )
      .select("+secret")
      .lean();
    if (!row) return { ignored: true };
    emit(row);
    const query = { _id: row._id, runToken: token, active: true };
    const controller = new AbortController();
    controllers.set(String(row._id), controller);
    const signal = AbortSignal.any([context.signal, controller.signal]);
    async function check() {
      context.assertLease();
      signal.throwIfAborted();
      const current = await Job.findOne(query).lean();
      if (!current || current.status === "cancel_requested" || current.expiresAt <= new Date()) {
        const e = new Error("cancelled");
        e.code = "cancelled";
        throw e;
      }
      const user = await host.models.User.findById(row.owner).lean();
      if (!user || user.status !== "active" || user.active === false) throw error(403);
      // Existing manager checks enabled/role/paid entitlement using the current account.
      await manager.asset(host.id, user);
    }
    try {
      const config = JSON.parse(secrets.decrypt(row.secret));
      await check();
      const result = await crawl(config, dir(row._id), {
        libraries: host.libraries,
        limits: resourceLimits(await host.models.User.findById(row.owner).lean()),
        signal,
        check,
        progress: data => update(query, data)
      });
      context.assertLease();
      const current = await Job.findOne(query).lean();
      if (current?.status === "cancel_requested") result.status = "cancelled";
      await terminal(query, result);
      return { status: result.status };
    } catch (e) {
      // Never copy upstream errors/URLs, headers or login bodies to CoreJob logs.
      try {
        context.assertLease();
        await terminal(query, { status: controller.signal.aborted ? "cancelled" : "failed", stopCode: "interrupted" });
      } catch {}
      return { status: "interrupted" };
    } finally {
      controllers.delete(String(row._id));
    }
  }
  async function recover() {
    if (recovering || stopped) return;
    recovering = true;
    try {
      const expired = await Job.find({ expiresAt: { $lte: new Date() }, active: false })
        .limit(100)
        .lean();
      for (const row of expired) {
        await fs.rm(dir(row._id), { recursive: true, force: true });
        await Job.deleteOne({ _id: row._id, active: false });
      }
      const active = await Job.find({ active: true }).limit(100).lean();
      for (const row of active) {
        if (controllers.has(String(row._id))) continue;
        if (row.status === "queued" && !row.queueId) {
          const queued = await jobs.enqueue(
            handlerName,
            { id: String(row._id) },
            { createdBy: row.owner, maxAttempts: 1, dedupeKey: String(row._id) }
          );
          await Job.updateOne({ _id: row._id, status: "queued" }, { $set: { queueId: String(queued._id) } });
        } else {
          const state = row.queueId ? await jobs.state(row.queueId) : null;
          if (
            row.expiresAt <= new Date() ||
            ["failed", "cancelled", "completed"].includes(state?.status) ||
            (row.updatedAt < new Date(Date.now() - 360000) && row.status !== "queued")
          )
            await terminal(
              { _id: row._id, active: true, revision: row.revision },
              { status: row.status === "cancel_requested" ? "cancelled" : "failed", stopCode: "interrupted" }
            );
        }
      }
      // Reap crash directories only after their retention deadline; no TTL orphaning of files.
      for (const entry of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
        if (!entry.isDirectory() || !/^[a-f0-9]{24}$/.test(entry.name)) continue;
        if (
          !(await Job.exists({ _id: entry.name })) &&
          (await fs.stat(dir(entry.name))).mtimeMs < Date.now() - 86400000
        )
          await fs.rm(dir(entry.name), { recursive: true, force: true });
      }
    } finally {
      recovering = false;
    }
  }
  const api = host.express.Router();
  api.use(host.middleware.auth, host.middleware.rateLimit({ windowMs: 60000, max: 60, scope: host.id + "-api" }));
  api.use((req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  const route = action => async (req, res, next) => {
    try {
      await action(req, res);
    } catch (e) {
      if (res.headersSent) return res.destroy();
      if (e instanceof AppError) return next(e);
      if (e.status && e.code) return res.apiError(e.status, "errors.validation");
      next(new AppError(503, "addons.execution_failed"));
    }
  };
  api.get(
    "/jobs",
    route(async (req, res) =>
      res.apiSuccess(
        (
          await Job.find({ owner: owner(req), expiresAt: { $gt: new Date() } })
            .sort({ _id: -1 })
            .limit(20)
            .lean()
        ).map(serialize)
      )
    )
  );
  api.post(
    "/jobs",
    route(async (req, res) => {
      if (stopped || !handlerName) throw error(409);
      const requestId = req.body?.requestId;
      if (typeof requestId !== "string" || !/^[a-f0-9-]{36}$/.test(requestId)) throw error(400);
      const config = normalize(req.body, resourceLimits(req.user));
      const fingerprint = crypto.createHash("sha256").update(JSON.stringify(config)).digest("hex");
      const previous = await Job.findOne({ owner: owner(req), requestId })
        .select("+fingerprint")
        .lean();
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw error(409);
        return res.apiSuccess(serialize(previous));
      }
      if (
        (await Job.countDocuments({ owner: owner(req) })) >= host.limits.upper("crawlOwnerJobs", 3, req.user) ||
        (await Job.countDocuments()) >= host.limits.upper("crawlTotalJobs", 20, req.user)
      )
        throw error(429);
      await fs.mkdir(root, { recursive: true, mode: 0o700 });
      const disk = await fs.statfs(root);
      if (Number(disk.bavail) * Number(disk.bsize) < config.maxBytes * 4 + 512 * 1024 * 1024) throw error(429);
      let row;
      try {
        row = await Job.create({
          owner: owner(req),
          requestId,
          fingerprint,
          secret: secrets.encrypt(JSON.stringify(config)),
          url: displayUrl(config.url),
          expiresAt: new Date(Date.now() + 86400000)
        });
      } catch (e) {
        if (e.code !== 11000) throw e;
        const replay = await Job.findOne({ owner: owner(req), requestId })
          .select("+fingerprint")
          .lean();
        if (!replay) throw error(429);
        if (replay.fingerprint !== fingerprint) throw error(409);
        return res.apiSuccess(serialize(replay));
      }
      try {
        const queued = await jobs.enqueue(
          handlerName,
          { id: String(row._id) },
          { createdBy: row.owner, maxAttempts: 1, dedupeKey: String(row._id) }
        );
        await Job.updateOne({ _id: row._id }, { $set: { queueId: String(queued._id) } });
      } catch (e) {
        await terminal({ _id: row._id, status: "queued" }, { status: "failed", stopCode: "queue_failed" });
        throw e;
      }
      row = await Job.findById(row._id).lean();
      emit(row);
      res.apiSuccess(serialize(row), 202);
    })
  );
  api.get(
    "/jobs/:id",
    route(async (req, res) => {
      const row = await Job.findOne(filter(req)).lean();
      if (!row) throw error(404);
      res.apiSuccess(serialize(row));
    })
  );
  api.post(
    "/jobs/:id/cancel",
    route(async (req, res) => {
      const query = filter(req);
      let row = await Job.findOne(query).lean();
      if (!row) throw error(404);
      if (row.status === "queued")
        row =
          (await terminal({ ...query, status: "queued" }, { status: "cancelled", stopCode: "cancelled" })) ||
          (await Job.findOne(query).lean());
      if (row.status === "running")
        row =
          (await update({ ...query, status: "running" }, { status: "cancel_requested" })) ||
          (await Job.findOne(query).lean());
      const controller = controllers.get(String(row._id));
      if (controller) {
        const e = new Error("cancelled");
        e.code = "cancelled";
        controller.abort(e);
      }
      res.apiSuccess(serialize(row));
    })
  );
  api.delete(
    "/jobs/:id",
    route(async (req, res) => {
      const query = filter(req),
        row = await Job.findOne(query).lean();
      if (!row) throw error(404);
      if (row.active) throw error(409);
      await fs.rm(dir(row._id), { recursive: true, force: true });
      await Job.deleteOne({ ...query, active: false });
      realtime.emitLocalUser(String(row.owner), event, {
        id: String(row._id),
        revision: row.revision + 1,
        deleted: true
      });
      res.apiSuccess({ deleted: true });
    })
  );
  api.get(
    "/jobs/:id/download",
    route(async (req, res) => {
      const row = await Job.findOne(filter(req)).lean();
      if (!row) throw error(404);
      if (row.active || !row.archive) throw error(409);
      await fs.access(path.join(dir(row._id), "website.zip"));
      res.set("X-Content-Type-Options", "nosniff");
      res.download(path.join(dir(row._id), "website.zip"), "website-" + row._id + ".zip", e => {
        if (e && !res.headersSent) res.apiError(404, "addons.not_found");
      });
    })
  );
  return {
    api,
    async init() {
      await Job.init();
      stopped = false;
      await fs.mkdir(root, { recursive: true, mode: 0o700 });
      handlerName = jobs.register("crawl", run);
      await recover();
      timer = cron.every(60, recover);
    },
    async stop() {
      stopped = true;
      if (timer) cron.clear(timer);
      for (const c of controllers.values()) c.abort(new Error("addon_stopped"));
      await jobs.release();
    },
    async removeData() {
      await fs.rm(root, { recursive: true, force: true });
      await Job.deleteMany({});
    }
  };
};
