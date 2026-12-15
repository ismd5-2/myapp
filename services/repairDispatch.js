"use strict";
const crypto = require("node:crypto"),
  os = require("node:os");
const Dispatch = require("../models/RepairDispatch"),
  Node = require("../models/VpsNode"),
  User = require("../models/User");
const AppError = require("./appError"),
  permissions = require("./adminPermissions"),
  audit = require("./audit");
let timer,
  pending,
  stopping = false;
const localId = () => process.env.VPS_NODE_ID || "primary:" + os.hostname();
const sha = () => require("./releaseIdentity").current().releaseSha;
function can(req, write = false) {
  if (!permissions.can(req.user, write ? "repair.write" : "repair.read")) throw new AppError(403, "errors.forbidden");
}
function view(row) {
  return {
    id: String(row._id),
    target: row.target,
    host: row.host,
    sourceSha: row.sourceSha,
    action: row.action,
    status: row.status,
    result: row.result || null,
    error: row.error || "",
    createdAt: row.createdAt
  };
}
function fresh(node) {
  const age = Date.now() - new Date(node.lastSeenAt || 0).getTime();
  return (
    node.activeRegistration &&
    node.state === "active" &&
    node.role === "app" &&
    !node.maintenance &&
    age >= -5000 &&
    age <= 90000
  );
}
async function targets(req) {
  can(req);
  const rows = await Node.find({ activeRegistration: true, state: "active", role: "app" })
    .select("label revision observed lastSeenAt maintenance role activeRegistration state")
    .limit(64)
    .lean();
  return {
    items: [
      {
        id: localId(),
        label: os.hostname(),
        host: os.hostname(),
        sourceSha: sha(),
        revision: rows.find(row => String(row._id) === localId())?.revision,
        available: true,
        observedAt: new Date().toISOString(),
        local: true
      },
      ...rows
        .filter(x => String(x._id) !== localId())
        .map(x => ({
          id: String(x._id),
          label: x.label,
          sourceSha: x.observed?.release?.sha || x.observed?.releaseSha || "",
          revision: x.revision,
          available: fresh(x),
          observedAt: x.lastSeenAt || null,
          local: false
        }))
    ]
  };
}
async function enqueue(req, input) {
  can(req, input.action !== "catalog");
  if (!["catalog", "preview", "execute"].includes(input.action) || typeof input.target !== "string")
    throw new AppError(400, "errors.validation");
  const target = (await targets(req)).items.find(x => x.id === input.target);
  if (!target || target.available === false || !/^[a-f0-9]{40}$/.test(target.sourceSha || ""))
    throw new AppError(409, "nc.repair_target_unavailable");
  if (input.sourceSha !== target.sourceSha) throw new AppError(409, "repair_center.stale");
  if (input.action === "preview") require("./repairTools").tool(input.tool);
  if (input.action === "execute") {
    if (input.confirmed !== true) throw new AppError(400, "errors.validation");
    require("./validation").objectId(input.runId);
    const run = await require("../models/RepairRun").findOne({ _id: input.runId, actor: req.user._id }).lean();
    if (
      !run ||
      run.sourceSha !== target.sourceSha ||
      run.plan?.nodeTarget !== target.id ||
      (run.plan?.nodeRevision ?? null) !== (target.revision ?? null)
    )
      throw new AppError(409, "repair_center.stale");
  }
  if ((await Dispatch.countDocuments({ actor: req.user._id, status: { $in: ["queued", "running"] } })) >= 5)
    throw new AppError(429, "errors.too_many_requests");
  return audit.transaction(
    req,
    {
      action: "repair.dispatch",
      resource: "repair",
      target: target.id,
      metadata: { action: input.action, sourceSha: target.sourceSha }
    },
    async ({ session, afterCommit }) => {
      const [row] = await Dispatch.create(
        [
          {
            target: target.id,
            host: target.host || "",
            nodeRevision: target.revision,
            sourceSha: target.sourceSha,
            actor: req.user._id,
            action: input.action,
            tool: input.tool,
            runId: input.runId,
            expiresAt: new Date(Date.now() + 300000),
            purgeAt: new Date(Date.now() + 86400000)
          }
        ],
        { session }
      );
      afterCommit(() => changed(row));
      return view(row);
    }
  );
}
async function detail(req, id) {
  can(req);
  require("./validation").objectId(id);
  const row = await Dispatch.findOne({ _id: id, actor: req.user._id }).lean();
  if (!row) throw new AppError(404, "errors.not_found");
  return view(row);
}
function changed(row) {
  require("./realtime").emitLocalUser(String(row.actor), "repair:dispatch", { id: String(row._id) });
}
async function work() {
  if (stopping || Dispatch.db.readyState !== 1 || (await require("./recoveryDispatch").held())) return;
  const target = localId(),
    now = new Date();
  await Dispatch.updateMany(
    { target, status: "queued", expiresAt: { $lte: now } },
    { $set: { status: "failed", error: "dispatch_expired" } }
  );
  await Dispatch.updateMany(
    { target, status: "running", leaseUntil: { $lte: now } },
    { $set: { status: "unknown", error: "dispatch_worker_lost" } }
  );
  const owner = crypto.randomUUID(),
    row = await Dispatch.findOneAndUpdate(
      { target, status: "queued", expiresAt: { $gt: now } },
      { $set: { status: "running", owner, leaseUntil: new Date(Date.now() + 180000) } },
      { sort: { _id: 1 }, returnDocument: "after" }
    ).lean();
  if (!row) return;
  changed(row);
  try {
    if (row.sourceSha !== sha() || (row.host && row.host !== os.hostname()))
      throw new AppError(409, "repair_center.stale");
    if (!target.startsWith("primary:")) {
      const node = await Node.findById(target).lean();
      if (!node || !fresh(node) || (row.nodeRevision && row.nodeRevision !== node.revision))
        throw new AppError(409, "repair_center.stale");
    }
    const user = await User.findById(row.actor).lean();
    if (!user || ["disabled", "banned"].includes(user.status) || user.active === false)
      throw new AppError(403, "errors.forbidden");
    const req = { user, get: () => "", ip: "internal-dispatch", requestId: "repair-dispatch-" + row._id };
    can(req, row.action !== "catalog");
    let result;
    if (row.action === "catalog") result = await require("./repairCenter").catalog(req);
    else if (row.action === "preview") {
      result = await require("./repairCenter").preview(req, row.tool);
      await require("../models/RepairRun").updateOne(
        { _id: result.id, status: "preview" },
        { $set: { "plan.nodeTarget": target, "plan.nodeRevision": row.nodeRevision ?? null } }
      );
      result.nodeTarget = target;
    } else result = await require("./repairCenter").execute(req, row.runId, { confirmed: true });
    await Dispatch.updateOne(
      { _id: row._id, owner, status: "running" },
      { $set: { status: "completed", result }, $unset: { owner: 1, leaseUntil: 1 } }
    );
  } catch (error) {
    await Dispatch.updateOne(
      { _id: row._id, owner, status: "running" },
      { $set: { status: "failed", error: error.i18nKey || "dispatch_failed" }, $unset: { owner: 1, leaseUntil: 1 } }
    );
  } finally {
    changed(row);
  }
}
function tick() {
  if (!pending)
    pending = work()
      .catch(e => require("./logger").warn("repair.dispatch_failed", { error: e }))
      .finally(() => (pending = null));
  return pending;
}
function start() {
  if (timer) return;
  stopping = false;
  timer = setInterval(tick, 3000);
  timer.unref();
}
async function stop() {
  stopping = true;
  clearInterval(timer);
  timer = null;
  await pending;
}
module.exports = { targets, enqueue, detail, start, stop, tick, localId };
