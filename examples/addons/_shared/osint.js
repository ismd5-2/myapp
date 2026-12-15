/** OSINT routers, models and handlers exist only in an enabled installed ZIP. */
const crypto = require("node:crypto");

const TYPES = {
  sherlock: ["username"],
  spiderfoot: ["domain"],
  theharvester: ["domain"],
  amass: ["domain"],
  epieos: ["email", "phone"]
};
function validateTarget(tool, kind, value) {
  if (!TYPES[tool]?.includes(kind) || typeof value !== "string") throw new Error("invalid");
  const target = value.trim();
  if (kind === "username" && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,59}$/.test(target)) throw new Error("invalid");
  if (
    kind === "domain" &&
    (!/^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/.test(target) ||
      /\.(local|internal|localhost)$/i.test(target))
  )
    throw new Error("invalid");
  if (kind === "email" && !/^[^\s@]{1,64}@[^\s@.]+(?:\.[^\s@.]+)+$/.test(target)) throw new Error("invalid");
  if (kind === "phone" && !/^\+[1-9][0-9]{7,14}$/.test(target)) throw new Error("invalid");
  return kind === "domain" ? target.toLowerCase() : target;
}
function endpoint(tool, value) {
  const url = new URL(value);
  if (tool === "epieos") {
    if (
      url.protocol !== "https:" ||
      !(url.hostname === "epieos.com" || url.hostname.endsWith(".epieos.com")) ||
      (url.port && url.port !== "443")
    )
      throw new Error("invalid");
  } else if (url.href !== "http://osint-" + tool + ":8765/") throw new Error("invalid");
  if (url.username || url.password || url.hash || url.search) throw new Error("invalid");
  return url;
}
async function boundedJson(response, limit = 1024 * 1024) {
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("worker_http_" + response.status);
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error("worker_response_limit");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

module.exports = (host, selectedTool) => {
  const tool = selectedTool || host.id.replace(/^osint-/, "");
  const unified = host.id === "osint";
  const modelName = name => (unified ? tool + "_" + name : name);
  if (!TYPES[tool]) throw new Error("Unknown OSINT addon");
  const { AppError, secrets, realtime, jobs, cron } = host.services;
  const fail = (status, key) => new AppError(status, "osint." + key);
  const schema = host.mongoose.Schema;
  const Settings = host.model(
    modelName("Settings"),
    new schema({
      _id: { type: String, default: "worker" },
      endpoint: { type: String, default: tool === "epieos" ? "" : "http://osint-" + tool + ":8765/" },
      token: { type: String, default: "", select: false },
      header: { type: String, default: "Authorization" },
      bearer: { type: Boolean, default: true },
      emailField: { type: String, default: "email" },
      phoneField: { type: String, default: "phone" }
    })
  );
  const scanSchema = new schema({
    owner: { type: String, required: true, index: true },
    activeKey: { type: String },
    target: String,
    kind: String,
    status: { type: String, default: "queued" },
    jobId: String,
    error: String,
    result: { type: schema.Types.Mixed, select: false },
    createdAt: { type: Date, default: Date.now, expires: 7 * 86400 },
    finishedAt: Date
  });
  scanSchema.index({ activeKey: 1 }, { unique: true, sparse: true });
  scanSchema.index({ owner: 1, createdAt: -1, _id: -1 });
  const Scan = host.model(modelName("Scan"), scanSchema);
  const api = host.express.Router();
  const running = new Map();
  let jobName,
    timer,
    enabled = false;
  const owner = req => String(req.user._id || req.user.id);
  const readSettings = async () => (await Settings.findById("worker").select("+token").lean()) || {};
  const changed = userId => realtime.emitLocalUser(userId, "osint:changed", { addon: host.id, tool });
  const update = async (scan, status, fields = {}) => {
    const terminal = ["completed", "failed", "cancelled"].includes(status);
    const value = await Scan.findOneAndUpdate(
      { _id: scan._id, status: { $in: ["queued", "running"] } },
      {
        $set: { status, ...fields, ...(terminal ? { finishedAt: new Date() } : {}) },
        ...(terminal ? { $unset: { activeKey: 1 } } : {})
      },
      { returnDocument: "after" }
    ).lean();
    if (value) changed(scan.owner);
    return value;
  };
  async function call(settings, route, body, signal, timeout = 240000) {
    endpoint(tool, settings.endpoint || "");
    const token = secrets.decrypt(settings.token);
    if (!token) throw fail(503, "notConfigured");
    const headers = {
      "content-type": "application/json",
      [settings.header || "Authorization"]: (settings.bearer !== false ? "Bearer " : "") + token
    };
    const url = tool === "epieos" ? settings.endpoint : new URL(route, settings.endpoint).href;
    return boundedJson(
      await fetch(url, {
        method: body === undefined ? "GET" : "POST",
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout)
      })
    );
  }
  async function cancelRemote(scan, settings) {
    if (tool === "epieos" || !settings.token) return;
    await call(settings, "cancel", { id: String(scan._id) }, undefined, 3000).catch(() => {});
  }
  async function execute(payload, context) {
    let scan = await Scan.findOne({ _id: payload.scanId, owner: payload.owner }).lean();
    if (!scan || !["queued", "running"].includes(scan.status)) return { skipped: true };
    context.assertLease();
    if (!enabled) throw new Error("addon_stopped");
    scan = await update(scan, "running");
    if (!scan) return { skipped: true };
    const settings = await readSettings();
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, context.signal]);
    const onAbort = () => {
      void cancelRemote(scan, settings);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    running.set(String(scan._id), controller);
    try {
      if (signal.aborted) throw signal.reason;
      const body =
        tool === "epieos"
          ? { [scan.kind === "email" ? settings.emailField || "email" : settings.phoneField || "phone"]: scan.target }
          : { id: String(scan._id), target: scan.target, kind: scan.kind };
      const result = await call(settings, "run", body, signal);
      context.assertLease();
      if (signal.aborted) throw signal.reason;
      if (tool !== "epieos" && (!Array.isArray(result.entries) || result.tool !== tool))
        throw new Error("worker_invalid_response");
      await update(scan, "completed", { result, error: "" });
      return { scanId: String(scan._id) };
    } catch (error) {
      // Never persist provider headers, keys or request URLs in logs/results.
      await update(scan, "failed", { error: "osint.workerFailed" });
      throw new Error("osint_worker_failed");
    } finally {
      signal.removeEventListener("abort", onAbort);
      running.delete(String(scan._id));
    }
  }
  async function reconcile(filter = {}) {
    const items = await Scan.find({ ...filter, status: { $in: ["queued", "running"] } })
      .limit(50)
      .lean();
    for (const scan of items) {
      if (running.has(String(scan._id))) continue;
      const state = scan.jobId ? await jobs.state(scan.jobId) : null;
      if (
        (state && ["failed", "cancelled", "completed"].includes(state.status)) ||
        (!state && Date.now() - scan.createdAt.getTime() > 300000)
      )
        await update(scan, state?.status === "cancelled" ? "cancelled" : "failed", { error: "osint.workerFailed" });
    }
  }
  const wrap = action => (req, res, next) =>
    Promise.resolve()
      .then(() => action(req, res))
      .catch(next);
  const admin = (req, res, next) => (req.user.role === "admin" ? next() : next(fail(403, "adminOnly")));
  const scanFor = async req => {
    if (!/^[a-f0-9]{24}$/.test(req.params.id)) throw fail(404, "notFound");
    const scan = await Scan.findOne({ _id: req.params.id, owner: owner(req) })
      .select("+result")
      .lean();
    if (!scan) throw fail(404, "notFound");
    return scan;
  };
  async function scanPage(userId, query = {}) {
    const limit = query.limit === undefined ? 10 : Number(query.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw fail(400, "invalidTarget");
    const { page, q = "" } = query;
    if (
      typeof q !== "string" ||
      q.length > 100 ||
      (page !== undefined &&
        (typeof page !== "string" || !/^[1-9][0-9]{0,4}$/.test(page) || query.cursor !== undefined))
    )
      throw fail(400, "invalidTarget");
    const filter = { owner: userId };
    const text = q.trim();
    if (text) {
      const regex = new RegExp(text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "i");
      filter.$and = [{ $or: [{ target: regex }, { status: regex }] }];
    }
    if (query.cursor !== undefined) {
      let cursor;
      try {
        if (typeof query.cursor !== "string" || !/^[A-Za-z0-9_-]{1,512}$/.test(query.cursor))
          throw new Error("invalid cursor");
        cursor = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
        if (typeof cursor.at !== "string" || typeof cursor.id !== "string" || !/^[a-f0-9]{24}$/i.test(cursor.id))
          throw new Error("invalid cursor");
        const at = new Date(cursor.at);
        if (!Number.isFinite(at.valueOf()) || at.toISOString() !== cursor.at) throw new Error("invalid cursor");
        filter.$or = [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: cursor.id } }];
      } catch {
        throw fail(400, "invalidTarget");
      }
    }
    const ordered = Scan.find(filter).sort({ createdAt: -1, _id: -1 });
    if (page !== undefined) {
      const [items, total] = await Promise.all([
        ordered
          .skip((Number(page) - 1) * limit)
          .limit(limit)
          .lean(),
        Scan.countDocuments(filter)
      ]);
      return { items, total };
    }
    const rows = await ordered.limit(limit + 1).lean();
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return {
      items,
      nextCursor:
        rows.length > limit && last
          ? Buffer.from(JSON.stringify({ at: new Date(last.createdAt).toISOString(), id: String(last._id) })).toString(
              "base64url"
            )
          : null
    };
  }
  api.get(
    "/",
    wrap(async (req, res) => {
      await reconcile({ owner: owner(req) });
      const settings = await readSettings();
      let provider = settings.token && settings.endpoint ? "configured" : "notConfigured";
      let version = "";
      if (provider === "configured" && tool !== "epieos") {
        try {
          const health = await call(settings, "health", undefined, undefined, 3000);
          if (health.tool !== tool || !health.ready) throw new Error("worker_unavailable");
          provider = "ready";
          version = health.version || "";
        } catch {
          provider = "unavailable";
        }
      }
      if (req.query.limit !== undefined || req.query.cursor !== undefined) {
        const page = await scanPage(owner(req), req.query);
        const hasActive = Boolean(await Scan.exists({ owner: owner(req), status: { $in: ["queued", "running"] } }));
        return res.apiSuccess({ ...page, tool, types: TYPES[tool], provider, version, hasActive });
      }
      const items = await Scan.find({ owner: owner(req) })
        .sort({ createdAt: -1 })
        .limit(30)
        .lean();
      return res.apiSuccess({ items, tool, types: TYPES[tool], provider, version });
    })
  );
  api.get(
    "/scans",
    wrap(async (req, res) => res.apiSuccess(await scanPage(owner(req), req.query)))
  );
  api.get(
    "/settings",
    admin,
    wrap(async (req, res) => {
      const settings = await readSettings();
      res.apiSuccess({
        endpoint: settings.endpoint || (tool === "epieos" ? "" : "http://osint-" + tool + ":8765/"),
        hasToken: Boolean(settings.token),
        header: settings.header || "Authorization",
        bearer: settings.bearer !== false,
        emailField: settings.emailField || "email",
        phoneField: settings.phoneField || "phone"
      });
    })
  );
  api.put(
    "/settings",
    admin,
    wrap(async (req, res) => {
      const body = req.body || {};
      let value;
      try {
        value = endpoint(tool, String(body.endpoint || "")).href;
        if (!["Authorization", "X-API-Key"].includes(body.header || "Authorization")) throw new Error("invalid");
        for (const key of ["emailField", "phoneField"])
          if (body[key] !== undefined && !/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(body[key])) throw new Error("invalid");
        if (
          body.token !== undefined &&
          (typeof body.token !== "string" || body.token.length > 2000 || /[\r\n]/.test(body.token))
        )
          throw new Error("invalid");
      } catch {
        throw fail(400, "invalidSettings");
      }
      const data = {
        endpoint: value,
        header: body.header || "Authorization",
        bearer: body.bearer !== false,
        emailField: body.emailField || "email",
        phoneField: body.phoneField || "phone"
      };
      if (body.token) data.token = secrets.encrypt(body.token);
      if (body.clearToken === true) data.token = "";
      await Settings.updateOne({ _id: "worker" }, { $set: data }, { upsert: true });
      await host.services.audit.record(req, {
        action: "osint.configure",
        resource: "addon",
        target: host.id,
        metadata: { addon: host.id, tool }
      });
      res.apiSuccess({ saved: true });
    })
  );
  api.post(
    "/scans",
    wrap(async (req, res) => {
      let target;
      try {
        target = validateTarget(tool, req.body?.kind, req.body?.target);
      } catch {
        throw fail(400, "invalidTarget");
      }
      if (!enabled || !jobName) throw fail(503, "unavailable");
      const settings = await readSettings();
      if (!settings.token || !settings.endpoint) throw fail(503, "notConfigured");
      if (tool !== "epieos") {
        try {
          const health = await call(settings, "health", undefined, undefined, 3000);
          if (!health.ready || health.tool !== tool) throw new Error("unavailable");
        } catch {
          throw fail(503, "unavailable");
        }
      }
      let scan;
      try {
        scan = await Scan.create({ owner: owner(req), activeKey: owner(req), target, kind: req.body.kind });
      } catch (error) {
        if (error.code === 11000) throw fail(409, "busy");
        throw error;
      }
      try {
        const job = await jobs.enqueue(
          jobName,
          { scanId: String(scan._id), owner: scan.owner },
          { maxAttempts: 1, createdBy: req.user._id, dedupeKey: String(scan._id) }
        );
        await Scan.updateOne({ _id: scan._id }, { $set: { jobId: String(job._id) } });
        changed(scan.owner);
        res.apiSuccess({ id: String(scan._id), status: "queued" });
      } catch (error) {
        await update(scan, "failed", { error: "osint.workerFailed" });
        throw error;
      }
    })
  );
  api.get(
    "/scans/:id",
    wrap(async (req, res) => res.apiSuccess(await scanFor(req)))
  );
  api.post(
    "/scans/:id/cancel",
    wrap(async (req, res) => {
      const scan = await scanFor(req);
      if (!(await update(scan, "cancelled"))) throw fail(409, "finished");
      running.get(String(scan._id))?.abort(new Error("scan_cancelled"));
      await cancelRemote(scan, await readSettings());
      res.apiSuccess({ cancelled: true });
    })
  );
  api.get(
    "/scans/:id/download",
    wrap(async (req, res) => {
      const scan = await scanFor(req);
      if (scan.status !== "completed") throw fail(409, "finished");
      res.setHeader("Content-Disposition", 'attachment; filename="' + host.id + "-" + scan._id + '.json"');
      res.type("application/json").send(
        JSON.stringify(
          {
            tool,
            target: scan.target,
            kind: scan.kind,
            createdAt: scan.createdAt,
            finishedAt: scan.finishedAt,
            result: scan.result
          },
          null,
          2
        )
      );
    })
  );
  api.delete(
    "/scans/:id",
    wrap(async (req, res) => {
      const scan = await scanFor(req);
      if (["queued", "running"].includes(scan.status)) throw fail(409, "busy");
      await Scan.deleteOne({ _id: scan._id, owner: scan.owner });
      changed(scan.owner);
      res.apiSuccess({ deleted: true });
    })
  );
  return {
    api,
    reconcile,
    async init() {
      await Promise.all([Settings.init(), Scan.init()]);
      enabled = true;
      jobName = jobs.register(unified ? "scan_" + tool : "scan", execute);
      if (!unified) timer = cron.every(10, () => reconcile());
    },
    async stop() {
      enabled = false;
      if (timer) cron.clear(timer);
      await jobs.release();
    },
    async removeData() {
      await Promise.all([Settings.deleteMany({}), Scan.deleteMany({})]);
    }
  };
};
module.exports.validateTarget = validateTarget;
module.exports.endpoint = endpoint;
module.exports.boundedJson = boundedJson;
