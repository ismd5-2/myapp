const crypto = require("node:crypto");
const os = require("node:os");
const Run = require("../models/RepairRun");
const AppError = require("./appError");
const tools = require("./repairTools");
const locks = require("./operationLock");
const tasks = require("./systemTasks");
const audit = require("./audit");
const permissions = require("./adminPermissions");
const live = new Map();
const sha = () => require("./releaseIdentity").current().releaseSha;
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const running = ["queued", "running"];
function allowed(req, grant) {
  if (!permissions.can(req?.user, grant)) throw new AppError(403, "errors.forbidden");
}
function conflict() {
  return new AppError(409, "repair_center.stale");
}
function safe(value) {
  const result = require("./logger").clean(value);
  return JSON.stringify(result).length > 262144 ? { truncated: true } : result;
}
function notify(id) {
  require("./realtime").emitLocalPermission("repair.read", "repair:changed", { id: String(id) });
}
function serialize(row) {
  const item = row.toObject ? row.toObject() : row;
  const { plan, digest: approval, sourceSha, purgeAt, ...out } = item;
  return { ...out, id: String(item._id), sourceSha, host: plan?.host, blockers: plan?.blockers || [] };
}
function fingerprint(id, state) {
  return digest(id === "cache_rebuild" ? state.modules : state);
}
function summary(row) {
  const { before, after, result, events, ...item } = serialize(row);
  return item;
}
function complete(state) {
  return !(state.models || []).some(model => model.error);
}
function outcome(id, state) {
  if (id === "orphan_media_cleanup") return "storage";
  if (!complete(state)) return "unavailable";
  if (id === "cache_rebuild") return state.modules?.some(x => x.status !== "healthy") ? "attention" : "healthy";
  if (id === "cache_reconnect")
    return state.redis === "disabled" ? "manual" : state.candidateCount ? "attention" : "healthy";
  if (id === "config_repair" && !state.unsafePublic?.length && state.invalid?.length) return "manual";
  if (id === "missing_indexes" && !state.candidateCount && state.conflictCount) return "manual";
  return state.candidateCount ? "attention" : "healthy";
}
async function inspect(id) {
  if (id === "orphan_media_cleanup") return { requiresManifest: true, graceMinutes: 1440 };
  const value = await tools.preview(id);
  if (id === "cache_rebuild") {
    value.modules = [];
    for (const moduleId of ["config", "permissions"]) {
      const state = await require("./moduleRegistry").check(moduleId);
      value.modules.push({ id: moduleId, status: state.status, reason: state.reason || "" });
    }
  }
  return value;
}
async function catalog(req) {
  allowed(req, "repair.read");
  const items = [];
  for (const definition of tools.TOOLS) {
    try {
      const before = await inspect(definition.id);
      items.push({
        ...definition,
        before: safe(before),
        diagnosis: JSON.stringify(before).length > 262144 ? "unavailable" : outcome(definition.id, before)
      });
    } catch {
      items.push({ ...definition, diagnosis: "unavailable", before: {}, error: "repair_center.scan_failed" });
    }
  }
  return { items, checkedAt: new Date(), host: os.hostname(), sourceSha: sha() };
}
async function snapshot(req) {
  allowed(req, "repair.read");
  const [active, recent, automatic, policy] = await Promise.all([
    Run.find({ status: { $in: running } })
      .sort({ _id: -1 })
      .limit(20)
      .lean(),
    Run.find({ status: { $ne: "preview" } })
      .sort({ _id: -1 })
      .limit(5)
      .lean(),
    permissions.can(req.user, "modules.read") ? require("./moduleAutoRecovery").status() : null,
    permissions.can(req.user, "incidents.read") ? require("./incidentCenter").policies() : null
  ]);
  return { active: active.map(summary), recent: recent.map(summary), automatic, policy };
}
async function preview(req, id) {
  allowed(req, "repair.write");
  const definition = tools.tool(id);
  if (id === "orphan_media_cleanup") throw new AppError(409, "storage.manifest_required");
  if ((await Run.countDocuments({ actor: req.user._id, status: "preview", expiresAt: { $gt: new Date() } })) >= 20)
    throw new AppError(429, "errors.too_many_requests");
  const before = await inspect(id);
  const plan = { host: os.hostname(), blockers: [] };
  if (id === "config_repair") plan.keys = before.unsafePublic;
  if (id === "missing_indexes") plan.indexes = before.models;
  if (!sha()) plan.blockers.push("release_unknown");
  if (JSON.stringify(before).length > 262144) plan.blockers.push("evidence_too_large");
  if (await locks.active()) plan.blockers.push("operation_busy");
  if (!complete(before)) plan.blockers.push("scan_failed");
  if (id === "cache_reconnect" && before.redis === "disabled") plan.blockers.push("redis_disabled");
  if (id === "expired_auth_cleanup") {
    plan.cutoff = new Date().toISOString();
    plan.records = {};
    let count = 0;
    for (const [name, Model] of tools.expiredModels()) {
      const rows = await Model.find({ expiresAt: { $lte: new Date(plan.cutoff) } })
        .select("_id")
        .sort({ _id: 1 })
        .limit(Math.max(1, 10001 - count))
        .maxTimeMS(5000)
        .lean();
      plan.records[name] = rows.map(row => String(row._id));
      count += rows.length;
      if (count > 10000) {
        plan.blockers.push("too_many_candidates");
        break;
      }
    }
    before.candidateCount = count;
    before.details = Object.fromEntries(Object.entries(plan.records).map(([key, values]) => [key, values.length]));
  }
  const row = await Run.create({
    tool: id,
    actor: req.user._id,
    actorName: String(req.user.name || "").slice(0, 160),
    sourceSha: sha(),
    digest: fingerprint(id, before),
    before: safe(before),
    plan,
    expiresAt: new Date(Date.now() + 300000)
  });
  return { ...serialize(row), risk: definition.risk, destructive: definition.destructive };
}
async function find(req, id, write = false) {
  allowed(req, write ? "repair.write" : "repair.read");
  require("./validation").objectId(id);
  const row = await Run.findOne({ _id: id, ...(write ? { actor: req.user._id } : {}) }).lean();
  if (!row) throw new AppError(404, "errors.not_found");
  return row;
}
async function detail(req, id) {
  return serialize(await find(req, id));
}
async function history(req, query = {}) {
  allowed(req, "repair.read");
  const filter = { status: { $ne: "preview" } };
  if (query.cursor) {
    require("./validation").objectId(query.cursor);
    filter._id = { $lt: query.cursor };
  }
  if (query.tool) filter.tool = tools.tool(query.tool).id;
  if (query.status) {
    if (![...running, "success", "partial", "failed", "unknown"].includes(query.status))
      throw new AppError(400, "errors.validation");
    filter.status = query.status;
  }
  const tablePresentation = require("./tablePresentation");
  const match = tablePresentation.pattern(query.q);
  if (match) filter.$or = ["tool", "status", "actorName"].map(field => ({ [field]: match }));
  const { limit } = require("./apiPagination").parse(query, { defaultLimit: 10 });
  return tablePresentation.mongoPage(Run, filter, query, { limit, serialize: summary });
}
async function execute(req, id, body) {
  const row = await find(req, id, true);
  if (body?.confirmed !== true || Object.keys(body).some(key => key !== "confirmed"))
    throw new AppError(400, "errors.validation");
  if (row.status !== "preview") return serialize(row);
  if (
    row.expiresAt <= new Date() ||
    row.sourceSha !== sha() ||
    row.plan.host !== os.hostname() ||
    row.plan.blockers.length
  )
    throw conflict();
  const logged = await audit.record(req, {
    action: "repair.run_requested",
    resource: "repair",
    target: row.tool,
    metadata: { runId: id, sourceSha: row.sourceSha }
  });
  if (!logged) throw new AppError(503, "repair_center.audit_unavailable");
  const claimed = await Run.findOneAndUpdate(
    { _id: id, status: "preview", expiresAt: { $gt: new Date() } },
    { $set: { status: "queued", stage: "queued", startedAt: new Date() } },
    { returnDocument: "after" }
  );
  if (!claimed) return serialize(await find(req, id));
  let task;
  try {
    task = await tasks.start({
      kind: "repair",
      title: "Repair: " + row.tool,
      actor: req.user._id,
      metadata: { tool: row.tool, runId: id }
    });
    await Run.updateOne({ _id: id, status: "queued" }, { $set: { taskId: task.id } });
  } catch (error) {
    await task?.fail(error).catch(() => {});
    await Run.updateOne(
      { _id: id, status: "queued" },
      { $set: { status: "failed", error: "repair_center.task_start_failed", finishedAt: new Date() } }
    );
    throw error;
  }
  const work = perform(row, task).finally(() => live.delete(id));
  live.set(id, work);
  notify(id);
  return { id, taskId: task.id, status: "queued" };
}
async function perform(row, task) {
  let changed = false;
  const id = String(row._id);
  const update = async (progress, stage) => {
    task.assertLease();
    const result = await Run.updateOne(
      { _id: id, status: { $in: running } },
      {
        $set: { status: "running", progress, stage },
        $push: { events: { $each: [{ at: new Date(), stage, progress }], $slice: -100 } }
      }
    );
    if (result.matchedCount !== 1) throw conflict();
    await task.update(tools.taskProgress(stage));
    notify(id);
  };
  const work = async outer =>
    locks.run("repair:" + row.tool, async guard => {
      const assert = () => {
        outer?.assert();
        guard.assert();
        task.assertLease();
      };
      assert();
      if (row.sourceSha !== sha() || row.expiresAt <= new Date()) throw conflict();
      const actor = await require("../models/User").findById(row.actor).lean();
      if (
        !actor ||
        ["disabled", "banned"].includes(actor.status) ||
        actor.active === false ||
        !permissions.can(actor, "repair.write")
      )
        throw new AppError(403, "errors.forbidden");
      await update(5, "revalidate");
      const before = await inspect(row.tool);
      if (!complete(before)) throw conflict();
      if (row.tool !== "expired_auth_cleanup" && fingerprint(row.tool, before) !== row.digest) throw conflict();
      assert();
      await update(10, "execute");
      changed = true;
      const result = await tools.run(row.tool, {
        assert,
        plan: row.plan,
        progress: (percent, stage) => {
          assert();
          return update(10 + Math.round(percent * 0.65), stage);
        }
      });
      assert();
      await Run.updateOne({ _id: id, status: "running" }, { $set: { result: safe(result) } });
      await update(80, "verify");
      let after;
      if (row.tool === "expired_auth_cleanup") {
        let remaining = 0;
        for (const [name, Model] of tools.expiredModels()) {
          assert();
          remaining += await Model.countDocuments({
            _id: { $in: row.plan.records[name] || [] },
            expiresAt: { $lte: new Date(row.plan.cutoff) }
          });
        }
        after = { candidateCount: remaining };
      } else {
        require("./moduleRegistry").clear();
        after = await inspect(row.tool);
      }
      const state = outcome(row.tool, after);
      const verified = state === "healthy";
      const status = verified ? "success" : "partial";
      assert();
      const logged = await audit.record(null, {
        action: "repair.run",
        resource: "repair",
        target: row.tool,
        metadata: { runId: id, status, actor: String(row.actor) }
      });
      if (!logged) throw new Error("repair_center.audit_unavailable");
      assert();
      await Run.updateOne(
        { _id: id, status: "running" },
        { $set: { status, after: safe(after), progress: 100, stage: "completed", finishedAt: new Date() } }
      );
      if (verified) await task.success("completed");
      else await task.fail(new Error("repair_center.remaining"));
    });
  try {
    if (["cache_rebuild", "cache_reconnect"].includes(row.tool))
      await locks.run("repair:runtime-cache", work, { key: "incident:runtime-cache" });
    else await work();
  } catch (error) {
    const code = String(error.i18nKey || "repair_center.execution_failed");
    await Run.updateOne(
      { _id: id, status: { $in: running } },
      {
        $set: {
          status: changed ? "unknown" : "failed",
          error: code,
          stage: changed ? "verify_required" : "blocked",
          finishedAt: new Date()
        }
      }
    ).catch(() => {});
    await task.fail(error).catch(() => {});
  } finally {
    notify(id);
  }
}
async function recoverExpired() {
  const rows = await Run.find({ status: { $in: running }, updatedAt: { $lt: new Date(Date.now() - 120000) } })
    .limit(50)
    .lean();
  for (const row of rows) {
    const task = row.taskId ? await require("../models/SystemTask").findById(row.taskId).lean() : null;
    if (task?.status === "running" && task.leaseUntil > new Date()) continue;
    const result = await Run.updateOne(
      { _id: row._id, status: row.status, updatedAt: row.updatedAt },
      {
        $set: {
          status: "unknown",
          error: "repair_center.interrupted",
          stage: "verify_required",
          finishedAt: new Date()
        }
      }
    );
    if (result.modifiedCount) notify(row._id);
  }
}
async function close() {
  await Promise.allSettled([...live.values()]);
}
module.exports = { catalog, snapshot, preview, execute, detail, history, recoverExpired, close, outcome, digest };
