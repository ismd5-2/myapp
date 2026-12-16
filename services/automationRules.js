const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const Policy = require("../models/AutomationPolicy");
const Run = require("../models/AutomationRun");
const Node = require("../models/ManagementNode");
const identity = require("./runtimeIdentity");
const permissions = require("./adminPermissions");
const AppError = require("./appError");
const DEFINITIONS = Object.freeze([
  {
    id: "backup_overdue",
    version: 1,
    grant: "backups.create",
    grants: ["backups.create", "backups.verify"],
    effect: "backup"
  },
  { id: "redis_unavailable", version: 1, grant: "repair.write", effect: "cache_reconnect" },
  { id: "fleet_release_drift", version: 1, grant: "vps.inspect", effect: "diagnose" }
]);
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
let timer,
  pending,
  stopping = true;
function definition(id) {
  const value = DEFINITIONS.find(x => x.id === id);
  if (!value) throw new AppError(400, "errors.validation");
  return value;
}
function can(req, grant = "modules.read") {
  if (!permissions.can(req.user, grant)) throw new AppError(403, "errors.forbidden");
}
function policyId(ruleId, targetNode) {
  return digest(JSON.stringify([ruleId, targetNode]));
}
async function list(req, query = {}) {
  can(req);
  return {
    definitions: DEFINITIONS,
    items: await Policy.find(query.targetNode ? { targetNode: String(query.targetNode).slice(0, 160) } : {})
      .sort({ _id: 1 })
      .limit(200)
      .lean()
  };
}
const scopeKey = (req, input) => [
  String(req.user._id),
  String(req.authSessionId || ""),
  input.ruleId,
  input.targetNode,
  input.revision,
  input.enabled,
  input.paused,
  input.intervalMinutes
];
function scopeSignature(body) {
  if (!process.env.JWT_SECRET) throw new AppError(503, "errors.audit_unavailable");
  return crypto
    .createHmac("sha256", process.env.JWT_SECRET)
    .update("management-scope-v1:" + body)
    .digest("base64url");
}
async function previewScope(req, input) {
  can(req, "system.write");
  const rule = definition(input.ruleId);
  for (const grant of rule.grants || [rule.grant]) can(req, grant);
  if (
    typeof input.targetNode !== "string" ||
    input.targetNode.length > 160 ||
    !Number.isSafeInteger(input.revision) ||
    typeof input.enabled !== "boolean" ||
    typeof input.paused !== "boolean" ||
    !Number.isInteger(input.intervalMinutes)
  )
    throw new AppError(400, "errors.validation");
  const policy = await Policy.findById(policyId(rule.id, input.targetNode)).lean();
  if (!policy || policy.revision !== input.revision || policy.paused === input.paused)
    throw new AppError(409, "management.stale");
  const counts = await require("../models/CoreJob")
    .aggregate([
      {
        $match: { name: "management.run", "payload.rule.policyId": policy._id, status: { $in: ["queued", "running"] } }
      },
      { $group: { _id: "$status", count: { $sum: 1 } } }
    ])
    .option({ maxTimeMS: 1500 });
  const node = await target(policy);
  const expiresAt = Date.now() + 180000;
  const body = Buffer.from(JSON.stringify({ key: scopeKey(req, input), expiresAt })).toString("base64url");
  return {
    receipt: body + "." + scopeSignature(body),
    expiresAt,
    ruleId: policy.ruleId,
    targetNode: policy.targetNode,
    current: { enabled: policy.enabled, paused: policy.paused, intervalMinutes: policy.intervalMinutes },
    proposed: { enabled: input.enabled, paused: input.paused, intervalMinutes: input.intervalMinutes },
    online: Boolean(node),
    jobs: Object.fromEntries(counts.map(row => [row._id, row.count]))
  };
}
function scopeReason(req, input) {
  try {
    if (
      typeof input.scopeReceipt !== "string" ||
      input.scopeReceipt.length > 1500 ||
      typeof input.reason !== "string" ||
      !input.reason.trim() ||
      input.reason.trim().length > 300
    )
      throw Error();
    const [body, signature, extra] = input.scopeReceipt.split(".");
    const expected = scopeSignature(body);
    if (
      extra ||
      !signature ||
      signature.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
    )
      throw Error();
    const signed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (signed.expiresAt <= Date.now() || JSON.stringify(signed.key) !== JSON.stringify(scopeKey(req, input)))
      throw Error();
    return require("./logger").clean(input.reason.trim());
  } catch {
    throw new AppError(409, "admin_roadmap.pause_review_required");
  }
}
async function save(req, input) {
  can(req, "system.write");
  const d = definition(input.ruleId);
  for (const grant of d.grants || [d.grant]) can(req, grant);
  if (
    typeof input.targetNode !== "string" ||
    !input.targetNode ||
    input.targetNode.length > 160 ||
    !Number.isInteger(input.revision) ||
    !Number.isInteger(input.intervalMinutes) ||
    input.intervalMinutes < 1 ||
    input.intervalMinutes > 43200 ||
    typeof input.enabled !== "boolean" ||
    typeof input.paused !== "boolean"
  )
    throw new AppError(400, "errors.validation");
  if (!(await Node.exists({ nodeId: input.targetNode }))) throw new AppError(409, "management.target_unavailable");
  const id = policyId(d.id, input.targetNode);
  const existing = await Policy.findById(id).select("paused revision").lean();
  if (existing && existing.revision !== input.revision) throw new AppError(409, "management.stale");
  const reason = existing && Boolean(existing.paused) !== input.paused ? scopeReason(req, input) : "";
  return require("./audit").transaction(
    req,
    {
      action: "automation.policy",
      resource: "module",
      target: id,
      metadata: {
        node: input.targetNode,
        rule: d.id,
        paused: input.paused,
        revision: input.revision,
        ...(reason ? { reason } : {})
      }
    },
    async ({ session }) => {
      let row;
      const data = {
        ruleId: d.id,
        version: d.version,
        targetNode: input.targetNode,
        enabled: input.enabled,
        paused: input.paused,
        intervalMinutes: input.intervalMinutes,
        actor: req.user._id,
        updatedBy: req.user._id
      };
      if (input.revision === 0) {
        try {
          [row] = await Policy.create([{ _id: id, ...data }], { session });
        } catch (e) {
          if (e.code === 11000) throw new AppError(409, "management.stale");
          throw e;
        }
      } else
        row = await Policy.findOneAndUpdate(
          { _id: id, revision: input.revision },
          { $set: data, $inc: { revision: 1 } },
          { returnDocument: "after", session }
        );
      if (!row) throw new AppError(409, "management.stale");
      return row.toObject();
    }
  );
}
async function target(policy) {
  const rows = await Node.find({
    nodeId: policy.targetNode,
    sourceSha: require("./releaseIdentity").current().releaseSha
  })
    .sort({ lastSeenAt: -1 })
    .limit(20)
    .lean();
  return (
    rows.find(
      row => require("./managementNodes").fresh(row) && (policy.ruleId !== "backup_overdue" || row.backupOwner)
    ) || null
  );
}
async function inspect(rule, node) {
  const conditions = {
    targetOnline: Boolean(node && require("./managementNodes").fresh(node)),
    identityKnown: /^[a-f0-9]{40}$/.test(node?.sourceSha || "")
  };
  let evidence = {};
  if (rule.ruleId === "backup_overdue" && node?._id === identity.instanceId) {
    const backup = require("./backup");
    const items = await backup.list({ readOnly: true });
    const latest = items.find(x => x.createdAt);
    const footprint = await backup.recoveryFootprint({ readOnly: true });
    const disk = await fs
      .statfs(backup.BACKUP_ROOT)
      .catch(() => fs.statfs(require("node:path").resolve(__dirname, "..")));
    evidence = { latestAt: latest?.createdAt || null, freeBytes: Number(disk.bavail) * Number(disk.bsize), footprint };
    conditions.backupOwner = Boolean(node.backupOwner);
    conditions.singleNode = Number(process.env.CLUSTER_EXPECTED_NODES || 1) === 1;
    conditions.overdue = !latest || Date.now() - Date.parse(latest.createdAt) > rule.intervalMinutes * 60000;
    conditions.diskAvailable =
      evidence.freeBytes > Math.max(256 * 1024 ** 2, Number(footprint.checkpointBytes || 0) * 1.2);
    conditions.operationFree = !(await require("./operationLock").active());
  } else if (rule.ruleId === "redis_unavailable") {
    evidence = node?.cache || {};
    conditions.redisUnavailable = Boolean(evidence.configured && !evidence.connected);
  } else if (rule.ruleId === "fleet_release_drift") {
    const fleet = /^[a-f0-9]{24}$/i.test(rule.targetNode)
      ? await require("../models/VpsNode").findById(rule.targetNode).lean()
      : null;
    const controller =
      !fleet && rule.targetNode.startsWith("primary:") ? (await require("./loadBalancer").snapshot()).controller : null;
    evidence = {
      expected: fleet?.desiredRelease?.sha || controller?.primarySha || "",
      observed: node?.sourceSha || "",
      revision: fleet?.revision ?? null,
      readiness: fleet?.observed?.readiness || controller?.readiness || controller?.reason || null
    };
    conditions.releaseDrift = Boolean(evidence.expected && evidence.expected !== evidence.observed);
  } else conditions.localInspectionRequired = false;
  return { conditions, ready: Object.values(conditions).every(Boolean), evidence };
}
async function dryRun(req, input) {
  can(req);
  const d = definition(input.ruleId);
  const p = { ...input, ruleId: d.id, intervalMinutes: Number(input.intervalMinutes) || 1440 };
  return { rule: d, target: p.targetNode, ...(await inspect(p, await target(p))) };
}
async function ownsRedis() {
  return Boolean(
    await Policy.exists({ ruleId: "redis_unavailable", targetNode: identity.nodeId(), enabled: true, paused: false })
  );
}
async function emitWindow(
  policy,
  node,
  window = Math.floor(Date.now() / (policy.ruleId === "backup_overdue" ? policy.intervalMinutes * 60000 : 60000))
) {
  const eventId = digest(JSON.stringify([policy._id, policy.version, policy.revision, node._id, window])).slice(0, 24);
  const rule = {
    ...definition(policy.ruleId),
    ruleId: policy.ruleId,
    policyId: policy._id,
    targetNode: policy.targetNode,
    targetInstance: policy.ruleId === "redis_unavailable" ? node._id : "",
    nodeRevision: node.revision,
    actor: String(policy.actor),
    intervalMinutes: policy.intervalMinutes,
    revision: policy.revision,
    operationKey: "automation:" + digest(JSON.stringify([policy._id, policy.revision, window]))
  };
  const deliveries = require("./eventDeliveries").snapshots([
    {
      jobName: "management.run",
      ruleId: rule.ruleId,
      version: rule.version,
      target: node.nodeId,
      instance: rule.targetInstance,
      sourceSha: node.sourceSha,
      rule
    }
  ]);
  try {
    await require("../models/CoreEvent").create({
      _id: eventId,
      name: "management.rule.triggered",
      source: "automation",
      payload: { ruleId: rule.ruleId },
      jobDeliveries: deliveries
    });
  } catch (e) {
    if (e.code !== 11000) throw e;
  }
  return eventId;
}
async function schedule() {
  if (await require("./recoveryDispatch").held()) return;
  const policies = await Policy.find({ enabled: true, paused: false }).limit(200).lean();
  for (const policy of policies) {
    const node = await target(policy);
    if (policy.ruleId === "redis_unavailable") {
      const instances = await Node.find({
        nodeId: policy.targetNode,
        sourceSha: require("./releaseIdentity").current().releaseSha
      })
        .limit(100)
        .lean();
      for (const instance of instances.filter(require("./managementNodes").fresh)) await emitWindow(policy, instance);
    } else if (node) await emitWindow(policy, node);
  }
}
async function execute(payload, ctx) {
  const rule = payload.rule;
  if (
    !rule ||
    definition(rule.ruleId).version !== rule.version ||
    rule.targetNode !== identity.nodeId() ||
    (rule.targetInstance && rule.targetInstance !== identity.instanceId)
  )
    throw new Error("automation_target_mismatch");
  const existing = await Run.findById(ctx.id).lean();
  if (existing) {
    if (existing.status === "running") {
      // A lost acknowledgement never authorizes another external effect.
      let found;
      if (rule.ruleId === "backup_overdue")
        found = (await require("./backup").list()).find(x => x.reason === rule.operationKey);
      if (found) {
        const verified = await require("./backupVerification").verify(found.id);
        await Run.updateOne(
          { _id: ctx.id, status: "running" },
          {
            $set: {
              status: verified.success ? "succeeded" : "failed",
              result: { backupId: found.id, verification: verified },
              finishedAt: new Date()
            }
          }
        );
      } else
        await Run.updateOne(
          { _id: ctx.id, status: "running" },
          { $set: { status: "unknown", error: "effect_requires_reconciliation", finishedAt: new Date() } }
        );
    }
    return Run.findById(ctx.id).lean();
  }
  const p = await Policy.findById(rule.policyId).lean();
  const user = await require("../models/User").findById(rule.actor).lean();
  if (
    !p?.enabled ||
    p.paused ||
    !user ||
    user.active === false ||
    user.status === "disabled" ||
    !permissions.can(user, "system.write") ||
    !(definition(rule.ruleId).grants || [definition(rule.ruleId).grant]).every(grant => permissions.can(user, grant))
  )
    throw new Error("automation_not_authorized");
  const node = await Node.findById(identity.instanceId).lean();
  if (
    !node ||
    !require("./managementNodes").fresh(node) ||
    node.revision !== rule.nodeRevision ||
    node.sourceSha !== require("./releaseIdentity").current().releaseSha ||
    require("./nodeLifecycle").isDraining()
  )
    throw new Error("automation_target_stale");
  if (/^[a-f0-9]{24}$/i.test(identity.nodeId())) {
    const fleet = await require("../models/VpsNode").findById(identity.nodeId()).lean();
    if (
      !fleet ||
      fleet.revision !== rule.nodeRevision ||
      fleet.maintenance ||
      !fleet.activeRegistration ||
      fleet.state !== "active"
    )
      throw new Error("automation_fleet_stale");
    if (
      rule.ruleId !== "fleet_release_drift" &&
      fleet.desiredRelease?.sha &&
      fleet.desiredRelease.sha !== node.sourceSha
    )
      throw new Error("automation_release_mismatch");
  }
  require("./accountControl").assertAccess(user);
  const before = await inspect(rule, node);
  ctx.assertLease();
  const audit = await require("./audit").record(null, {
    action: "automation.started",
    resource: "module",
    target: rule.targetNode,
    metadata: { operationKey: ctx.id, ruleId: rule.ruleId, version: rule.version }
  });
  if (!audit) throw new Error("automation_audit_unavailable");
  try {
    await Run.create({
      _id: ctx.id,
      ruleId: rule.ruleId,
      rule,
      eventId: payload.eventId,
      jobId: ctx.id,
      targetNode: rule.targetNode,
      targetInstance: identity.instanceId,
      before
    });
  } catch (e) {
    if (e.code === 11000) return { status: "contended" };
    throw e;
  }
  let status = "blocked",
    result = { reason: "conditions_not_met" },
    incidentId;
  try {
    if (before.ready) {
      ctx.assertLease();
      if (rule.ruleId === "backup_overdue") {
        const backup = await require("./backup").create({
          reason: rule.operationKey,
          queueJob: ctx.runToken ? { id: ctx.id, runToken: ctx.runToken } : null,
          dedupeReason: true,
          pruneAfter: false
        });
        await Run.updateOne({ _id: ctx.id }, { $set: { result: { backupId: backup.id } } });
        const verified = await require("./backupVerification").verify(backup.id);
        result = { backupId: backup.id, verification: verified };
        if (!verified.success) throw new Error("backup_verification_failed");
      } else if (rule.ruleId === "redis_unavailable") {
        const recovery = require("./moduleAutoRecovery");
        result = await recovery.evaluate(recovery.policyFor("cache", "redis_unavailable"), { delegated: true });
        incidentId = result.state?.incidentId;
        if (result.status !== "recovered") status = "blocked";
      } else {
        const incident = await require("./incidents").capture({
          level: "warn",
          message: "automation.fleet_release_drift",
          path: rule.targetNode,
          module: "fleet",
          error: { code: "fleet_release_drift", message: JSON.stringify(before.evidence) }
        });
        incidentId = String(incident._id);
        result = { diagnosticOnly: true, ...before.evidence };
      }
      if (rule.ruleId !== "redis_unavailable" || result.status === "recovered") status = "succeeded";
    }
    ctx.assertLease();
    await Run.updateOne(
      { _id: ctx.id, status: "running" },
      {
        $set: {
          status,
          result,
          incidentId,
          after: await inspect(rule, await Node.findById(identity.instanceId).lean()),
          finishedAt: new Date()
        }
      }
    );
    await require("./audit").record(null, {
      action: "automation.finished",
      resource: "module",
      target: rule.targetNode,
      metadata: { operationKey: ctx.id, status }
    });
  } catch (error) {
    await Run.updateOne(
      { _id: ctx.id, status: "running" },
      {
        $set: {
          status: "unknown",
          result,
          error: String(require("./logger").clean(error.message)).slice(0, 500),
          finishedAt: new Date()
        }
      }
    );
    await require("./incidents").capture({
      level: "error",
      message: "automation.rule_failed",
      path: rule.targetNode,
      error: { code: rule.ruleId, message: String(error.message) }
    });
  }
  return Run.findById(ctx.id).lean();
}
async function history(req, query = {}) {
  can(req);
  const filter = {};
  if (query.q) {
    const q = String(query.q)
      .slice(0, 160)
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [{ targetNode: { $regex: q, $options: "i" } }, { ruleId: { $regex: q, $options: "i" } }];
  }
  if (query.cursor) {
    require("./validation").objectId(query.cursor);
    filter._id = { $lt: query.cursor };
  }
  if (query.targetNode) filter.targetNode = String(query.targetNode).slice(0, 160);
  const { limit } = require("./apiPagination").parse(query, { defaultLimit: 20 });
  return require("./tablePresentation").mongoPage(Run, filter, query, { limit });
}
function register() {
  require("./jobQueue").register("management.run", execute);
}
function start() {
  register();
  if (timer || identity.role() === "web") return;
  stopping = false;
  timer = setInterval(() => {
    if (!pending && !stopping)
      pending = schedule()
        .catch(e => require("./logger").warn("automation.schedule_failed", { error: e }))
        .finally(() => {
          pending = null;
        });
  }, 15000);
  timer.unref();
}
async function stop() {
  stopping = true;
  clearInterval(timer);
  timer = null;
  await pending;
}
module.exports = {
  DEFINITIONS,
  definition,
  policyId,
  list,
  save,
  dryRun,
  previewScope,
  inspect,
  target,
  ownsRedis,
  emitWindow,
  schedule,
  execute,
  history,
  register,
  start,
  stop
};
