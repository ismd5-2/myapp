"use strict";
const tablePresentation = require("./tablePresentation");
const crypto = require("node:crypto");
const { domainToASCII } = require("node:url");
const Run = require("../models/NginxOperation");
const Draft = require("../models/NginxDraft");
const bridge = require("./adminHostBridge");
const permissions = require("./adminPermissions");
const AppError = require("./appError");
const audit = require("./audit");
const tasks = require("./systemTasks");
const locks = require("./operationLock");
const pending = new Map();
const actions = Object.freeze({
  start: "nginx.service.write",
  stop: "nginx.service.write",
  restart: "nginx.service.write",
  reload: "nginx.service.write",
  enable: "nginx.service.write",
  disable: "nginx.service.write",
  config: "nginx.config.write",
  "https-issue": "nginx.config.write",
  "https-renew": "nginx.config.write",
  restore: "nginx.config.write",
  install: "nginx.install",
  upgrade: "nginx.install"
});
const sha = () => require("./releaseIdentity").current().releaseSha;
const hex = value => typeof value === "string" && /^[a-f0-9]{24}$/.test(value);
function allowed(user, grant) {
  if (!permissions.can(user, grant)) throw new AppError(403, "errors.forbidden");
}
function invalid() {
  return new AppError(400, "errors.validation");
}
function conflict() {
  return new AppError(409, "nginx_manager.stale");
}
function instanceId(value) {
  if (typeof value !== "string" || !/^[a-z][a-z0-9-]{0,79}$/.test(value)) throw invalid();
  return value;
}
async function hosts(user) {
  allowed(user, "nginx.read");
  return (await bridge.list({ includeFleet: true })).filter(
    row => row.enabled && permissions.can(user, row.source === "vps" ? "vps.inspect" : "capacity.read")
  );
}
async function target(user, host) {
  if (typeof host !== "string" || (host !== "primary" && !hex(host))) throw invalid();
  const row = (await hosts(user)).find(x => x.id === host);
  if (!row) throw new AppError(403, "errors.forbidden");
  return row;
}
async function call(user, host, action, body = {}) {
  await target(user, host);
  try {
    return await bridge.run(host, "nginx-" + action, body);
  } catch (error) {
    const reason = error.vars?.reason;
    if (["https", "preview"].includes(action) && typeof reason === "string" && /^https_[a-z_]{3,50}$/.test(reason))
      throw new AppError(409, "nginx_manager." + reason);
    throw error;
  }
}
async function snapshot(req, host) {
  const result = await call(req.user, host, "snapshot");
  if (result.version !== 1 || !/^[a-f0-9]{64}$/.test(result.identity || ""))
    throw new AppError(409, "nginx_manager.helper_required");
  return result;
}
async function config(req, host, instance) {
  allowed(req.user, "nginx.config.read");
  return call(req.user, host, "config", { instance: instanceId(instance) });
}
async function httpsStatus(req, host, instance) {
  const selected = instanceId(instance);
  const row = await target(req.user, host);
  if (row.source === "vps" || selected !== "system")
    return { version: 1, available: false, ready: false, renewalActive: false, upstreams: [], items: [] };
  const data = await call(req.user, host, "https", { instance: selected });
  if (data.version !== 1) throw new AppError(409, "nginx_manager.helper_required");
  return data;
}
async function packageInfo(req, host, instance) {
  return call(req.user, host, "config", { instance: instanceId(instance), packages: true });
}
async function validate(req, host, body) {
  allowed(req.user, "nginx.config.write");
  allowed(req.user, "nginx.config.read");
  const params = configInput(body.params);
  if (!params.file) throw invalid();
  const release = sha();
  if (!/^[a-f0-9]{40}$/.test(release || "")) throw new AppError(409, "nginx_manager.release_required");
  const result = await call(req.user, host, "config", {
    instance: instanceId(body.instance),
    validate: true,
    params,
    release
  });
  if (result.validationVersion !== 1 || ![true, false, null].includes(result.valid))
    throw new AppError(409, "nginx_manager.helper_required");
  return result;
}
async function sources(req, host, instance) {
  allowed(req.user, "nginx.logs.read");
  return call(req.user, host, "sources", { instance: instanceId(instance) });
}
function logInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid();
  const result = { instance: instanceId(body.instance) };
  if (!hex(body.source)) throw invalid();
  result.source = body.source;
  if (body.query !== undefined && (typeof body.query !== "string" || body.query.length > 200)) throw invalid();
  result.query = body.query || "";
  if (body.cursor?.journal) {
    if (typeof body.cursor.journal !== "string" || !/^[A-Za-z0-9;:=_-]{1,512}$/.test(body.cursor.journal))
      throw invalid();
    result.cursor = { journal: body.cursor.journal };
  } else if (body.cursor) {
    if (
      typeof body.cursor.file !== "string" ||
      !/^\d+:\d+$/.test(body.cursor.file) ||
      !Number.isSafeInteger(body.cursor.offset) ||
      body.cursor.offset < 0
    )
      throw invalid();
    result.cursor = { file: body.cursor.file, offset: body.cursor.offset };
  }
  if (body.direction !== undefined && !["older", "newer"].includes(body.direction)) throw invalid();
  result.direction = body.direction || "newer";
  if (body.status) {
    if (typeof body.status !== "string" || !/^[1-5](?:[0-9]{2}|xx)$/.test(body.status)) throw invalid();
    result.status = body.status;
  }
  if (body.ip) {
    if (typeof body.ip !== "string" || !require("node:net").isIP(body.ip)) throw invalid();
    result.ip =
      require("node:net").isIP(body.ip) === 6 ? new URL("http://[" + body.ip + "]").hostname.slice(1, -1) : body.ip;
  }
  for (const key of ["since", "until"])
    if (body[key] !== undefined && body[key] !== null) {
      if (!Number.isFinite(body[key]) || body[key] < 0 || body[key] > 4102444800) throw invalid();
      result[key] = body[key];
    }
  if (result.since !== undefined && result.until !== undefined && result.since > result.until) throw invalid();
  return result;
}
async function logs(req, host, body) {
  allowed(req.user, "nginx.logs.read");
  return call(req.user, host, "logs", logInput(body));
}
async function exported(req, host, body) {
  allowed(req.user, "nginx.logs.export");
  const result = await logs(req, host, body);
  if (
    !(await audit.record(req, {
      action: "nginx.logs.export",
      resource: "nginx",
      target: host,
      metadata: { instance: body.instance, source: body.source }
    }))
  )
    throw new AppError(503, "nginx_manager.audit_unavailable");
  return result;
}
function siteInput(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(
      k => !["key", "domain", "upstream", "port", "timeout", "maxBodyMiB", "tlsProfile"].includes(k)
    )
  )
    throw invalid();
  if (
    !/^[a-z][a-z0-9-]{0,39}$/.test(body.key || "") ||
    typeof body.domain !== "string" ||
    body.domain.length > 253 ||
    !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(body.domain) ||
    typeof body.upstream !== "string" ||
    body.upstream.length > 80 ||
    (body.tlsProfile !== undefined && !/^[a-z][a-z0-9-]{0,39}$/.test(body.tlsProfile))
  )
    throw invalid();
  for (const [key, min, max] of [
    ["port", 1, 65535],
    ["timeout", 1, 300],
    ["maxBodyMiB", 1, 1024]
  ])
    if (!Number.isInteger(body[key]) || body[key] < min || body[key] > max) throw invalid();
  return { ...body };
}
function configInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid();
  if (!Object.prototype.hasOwnProperty.call(body, "file")) return siteInput(body);
  if (
    Object.keys(body).some(key => !["file", "revision", "content"].includes(key)) ||
    !hex(body.file) ||
    typeof body.revision !== "string" ||
    !/^[a-f0-9]{64}$/.test(body.revision) ||
    typeof body.content !== "string" ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body.content) ||
    Buffer.byteLength(body.content) > 65536
  )
    throw invalid();
  return { file: body.file, revision: body.revision, content: body.content };
}
async function drafts(req, host, instance) {
  allowed(req.user, "nginx.config.write");
  await target(req.user, host);
  const items = await Draft.find({ actor: req.user._id, host, instance: instanceId(instance) })
    .sort({ _id: -1 })
    .limit(50)
    .lean();
  return { items };
}
async function saveDraft(req, host, body) {
  allowed(req.user, "nginx.config.write");
  await target(req.user, host);
  const value = configInput(body.value),
    instance = instanceId(body.instance);
  if (!Number.isInteger(body.revision) || body.revision < 0) throw invalid();
  const filter = { actor: req.user._id, host, instance, key: value.file ? "file-" + value.file : value.key };
  if (
    !(await audit.record(req, {
      action: "nginx.draft.save",
      resource: "nginx",
      target: host,
      metadata: { instance, site: filter.key, revision: body.revision }
    }))
  )
    throw new AppError(503, "nginx_manager.audit_unavailable");
  let item;
  try {
    item =
      body.revision === 0
        ? await Draft.create({ ...filter, value })
        : await Draft.findOneAndUpdate(
            { ...filter, revision: body.revision },
            { $set: { value }, $inc: { revision: 1 } },
            { returnDocument: "after" }
          );
  } catch (error) {
    if (error.code === 11000) throw conflict();
    throw error;
  }
  if (!item) throw conflict();
  return item.toObject();
}
function httpsInput(action, body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid();
  const issue = action === "https-issue";
  if (Object.keys(body).some(key => key !== "domain" && (!issue || key !== "upstream"))) throw invalid();
  const input = typeof body.domain === "string" ? body.domain.trim() : "";
  const domain = input.length <= 253 && !/[\s:/\\@#%*?\[\]]/.test(input) ? domainToASCII(input).replace(/\.$/, "") : "";
  const labels = domain.split(".");
  if (
    domain.length > 253 ||
    labels.length < 2 ||
    !/^[a-z]/.test(labels.at(-1)) ||
    labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    throw new AppError(400, "nginx_manager.https_invalid_domain");
  if (issue && (typeof body.upstream !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(body.upstream))) throw invalid();
  return issue ? { domain, upstream: body.upstream } : { domain };
}
async function preview(req, host, body) {
  const grant = actions[body.action];
  if (!Object.hasOwn(actions, body.action)) throw invalid();
  allowed(req.user, grant);
  if (body.action === "config") allowed(req.user, "nginx.config.read");
  const isHttps = ["https-issue", "https-renew"].includes(body.action);
  if (isHttps && (body.instance !== "system" || (await target(req.user, host)).source === "vps"))
    throw new AppError(409, "nginx_manager.https_unavailable");
  const params =
    body.action === "config"
      ? configInput(body.params)
      : body.action === "restore"
        ? { backup: body.params?.backup }
        : isHttps
          ? httpsInput(body.action, body.params)
          : {};
  const sourceSha = sha();
  if (!/^[a-f0-9]{40}$/.test(sourceSha || "")) throw new AppError(409, "nginx_manager.release_required");
  if ((await Run.countDocuments({ actor: req.user._id, status: "preview", expiresAt: { $gt: new Date() } })) >= 50)
    throw conflict();
  const receipt = await call(req.user, host, "preview", {
    actor: String(req.user._id),
    release: sourceSha,
    instance: instanceId(body.instance),
    action: body.action,
    params,
    maintenanceConfirmed: body.maintenanceConfirmed === true
  });
  if (!/^[a-f0-9]{32}$/.test(receipt.id || "") || receipt.status !== "preview") throw conflict();
  const row = await Run.create({
    actor: req.user._id,
    host,
    instance: body.instance,
    action: body.action,
    sourceSha,
    hostOperation: receipt.id,
    expiresAt: new Date(receipt.expiresAt * 1000),
    receipt
  });
  return serialize(row, true);
}
function serialize(row, detail = false) {
  const item = row.toObject ? row.toObject() : row;
  const { receipt, purgeAt, __v, ...out } = item;
  return { ...out, id: String(item._id), ...(detail ? { receipt } : {}) };
}
async function find(req, id, write = false) {
  if (!hex(id)) throw invalid();
  const row = await Run.findById(id).select("+receipt").lean();
  if (!row) throw new AppError(404, "errors.not_found");
  await target(req.user, row.host);
  if (write && String(row.actor) !== String(req.user._id)) throw new AppError(403, "errors.forbidden");
  if (write) allowed(req.user, actions[row.action]);
  return row;
}
function notify() {
  require("./realtime").emitLocalPermission("nginx.read", "nginx:changed", {});
}
async function sync(row, user) {
  const receipt = await call(user, row.host, "receipt", { id: row.hostOperation, actor: String(row.actor) });
  if (!["preview", "queued", "running", "success", "failed", "unknown", "rolled_back"].includes(receipt.status))
    throw conflict();
  await Run.updateOne(
    { _id: row._id, hostOperation: row.hostOperation },
    {
      $set: {
        status: receipt.status,
        progress: Math.min(100, Number(receipt.progress) || 0),
        receipt,
        error: String(receipt.operationError || "").slice(0, 120)
      }
    }
  );
  return receipt;
}
async function detail(req, id) {
  const row = await find(req, id);
  if (["queued", "running", "unknown"].includes(row.status)) {
    try {
      await sync(row, req.user);
    } catch {
      /* Retain Unknown; a read never replays an operation. */
    }
  }
  const result = await find(req, id);
  const canDetail =
    permissions.can(req.user, actions[result.action]) &&
    (!["config", "restore"].includes(result.action) || permissions.can(req.user, "nginx.config.read"));
  return serialize(result, canDetail);
}
async function history(req, query = {}) {
  allowed(req.user, "nginx.read");
  const permitted = (await hosts(req.user)).map(x => x.id);
  const filter = { host: { $in: permitted } };
  if (query.host) {
    await target(req.user, query.host);
    filter.host = query.host;
  }
  if (query.cursor) {
    if (!hex(query.cursor)) throw invalid();
    filter._id = { $lt: query.cursor };
  }
  const search = tablePresentation.pattern(query.q);
  if (search) filter.$or = ["host", "instance", "action", "status"].map(field => ({ [field]: search }));
  const limit = require("./validation").integer(query.limit, { min: 1, max: 100, fallback: 10 });
  return tablePresentation.mongoPage(Run, filter, query, { limit, serialize: row => serialize(row) });
}
async function execute(req, id, body, onComplete) {
  if (body.confirmed !== true || Object.keys(body).some(k => k !== "confirmed")) throw invalid();
  const row = await find(req, id, true);
  if (row.status !== "preview") return serialize(row);
  if (row.sourceSha !== sha() || row.expiresAt <= new Date()) throw conflict();
  if (
    !(await audit.record(req, {
      action: "nginx.execute",
      resource: "nginx",
      target: row.host,
      metadata: { operation: id, instance: row.instance, action: row.action, sourceSha: row.sourceSha }
    }))
  )
    throw new AppError(503, "nginx_manager.audit_unavailable");
  const claimed = await Run.findOneAndUpdate(
    { _id: id, status: "preview", expiresAt: { $gt: new Date() } },
    { $set: { status: "queued" } }
  );
  if (!claimed) return serialize(await find(req, id));
  let task;
  try {
    task = await tasks.start({
      kind: "nginx",
      title: "Nginx " + row.action,
      actor: req.user._id,
      metadata: { operation: id, host: row.host, instance: row.instance, action: row.action }
    });
    await Run.updateOne({ _id: id }, { $set: { taskId: task.id } });
  } catch (error) {
    await task?.fail(error).catch(() => {});
    await Run.updateOne({ _id: id }, { $set: { status: "failed", error: "task_admission_failed" } });
    throw error;
  }
  const work = perform(row, task).finally(async () => {
    pending.delete(id);
    if (typeof onComplete === "function") {
      try {
        await onComplete();
      } catch (error) {
        require("./logger").warn("nginx.operation_observer_failed", { id, error });
      }
    }
  });
  pending.set(id, work);
  notify();
  return { id, taskId: task.id, status: "queued" };
}
async function perform(row, task) {
  let admitted = false,
    reservation = null,
    terminal = false;
  try {
    await locks.run("nginx:" + row.host, async guard => {
      task.assertLease();
      guard.assert();
      const user = await require("../models/User").findById(row.actor).lean();
      allowed(user, actions[row.action]);
      await target(user, row.host);
      if (row.sourceSha !== sha() || row.expiresAt <= new Date()) throw conflict();
      await task.update({ stage: "nginx_reserving" });
      reservation = { id: row.hostOperation, owner: crypto.randomBytes(16).toString("hex") };
      await bridge.run(row.host, "capacity-reserve", {
        ...reservation,
        purpose: "nginx",
        diskBytes: ["install", "upgrade"].includes(row.action) ? 536870912 : 0,
        memoryBytes: ["install", "upgrade"].includes(row.action) ? 268435456 : 0,
        ttlSeconds: 1260
      });
      admitted = true;
      await call(user, row.host, "execute", {
        id: row.hostOperation,
        actor: String(row.actor),
        release: row.sourceSha,
        capacity: reservation
      });
      const until = Date.now() + 1190000;
      let stage;
      while (Date.now() < until) {
        guard.assert();
        task.assertLease();
        const result = await sync(row, user);
        notify();
        if (!["queued", "running"].includes(result.status)) {
          terminal = result.status !== "unknown";
          if (result.status === "success") await task.success("completed");
          else {
            const reason = /^https_[a-z_]{3,50}$/.test(result.operationError || "")
              ? result.operationError
              : result.status;
            await task.fail(new Error("nginx_manager." + reason));
          }
          return;
        }
        const observedStage =
          result.status === "queued"
            ? "nginx_queued"
            : ["install", "upgrade"].includes(row.action) && Number(result.progress) >= 30
              ? "nginx_packages"
              : "nginx_apply";
        if (stage !== observedStage) {
          await task.update({ stage: observedStage });
          stage = observedStage;
        }
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
      throw new Error("receipt_deadline");
    });
  } catch (error) {
    await Run.updateOne(
      { _id: row._id, status: { $in: ["queued", "running"] } },
      { $set: { status: admitted ? "unknown" : "failed", error: admitted ? "receipt_unknown" : "admission_blocked" } }
    ).catch(() => {});
    await task.fail(new Error(admitted ? "nginx_manager.unknown" : "nginx_manager.blocked")).catch(() => {});
  } finally {
    if (reservation && (!admitted || terminal))
      await bridge.run(row.host, "capacity-release", reservation).catch(() => {});
    notify();
  }
}
async function recoverExpired() {
  const rows = await Run.find({
    status: { $in: ["queued", "running"] },
    updatedAt: { $lt: new Date(Date.now() - 120000) }
  })
    .limit(20)
    .lean();
  for (const row of rows) {
    const task = row.taskId ? await require("../models/SystemTask").findById(row.taskId).lean() : null;
    if (task?.status === "running" && task.leaseUntil > new Date()) continue;
    await Run.updateOne(
      { _id: row._id, status: row.status, updatedAt: row.updatedAt },
      { $set: { status: "unknown", error: "worker_interrupted" } }
    );
  }
}
module.exports = {
  hosts,
  target,
  snapshot,
  config,
  packageInfo,
  httpsStatus,
  httpsInput,
  validate,
  sources,
  logs,
  exported,
  drafts,
  saveDraft,
  preview,
  execute,
  detail,
  history,
  recoverExpired,
  siteInput,
  configInput,
  logInput,
  actions,
  call,
  allowed,
  serialize,
  digest: value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex")
};
