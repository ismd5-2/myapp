"use strict";
const crypto = require("crypto");
const os = require("os");
const Incident = require("../models/Incident");
const Event = require("../models/IncidentEvent");
const Attempt = require("../models/IncidentAttempt");
const Policy = require("../models/IncidentPolicy");
const AppError = require("./appError");
const permissions = require("./adminPermissions");
const incidents = require("./incidents");
const { incidentSummary } = require("./incidentSummary");
const OBSERVE_MS = 30000;
const live = new Map();
const DEFINITIONS = Object.freeze([
  { id: "redis_reconnect", module: "cache", tool: "cache_reconnect", grant: "repair.write", auto: true, risk: "low" },
  { id: "config_rebuild", module: "config", tool: "cache_rebuild", grant: "repair.write", auto: true, risk: "low" },
  {
    id: "permissions_rebuild",
    module: "permissions",
    tool: "cache_rebuild",
    grant: "repair.write",
    auto: true,
    risk: "low"
  },
  { id: "email_drain", module: "email", grant: "email.write", auto: false, risk: "medium" },
  { id: "worker_leases", module: "jobs", grant: "jobs.write", auto: false, risk: "medium" },
  { id: "nginx_temp", module: "nginx", grant: "capacity.write", auto: false, risk: "medium" },
  { id: "disk_cleanup", module: "disk", grant: "capacity.write", auto: false, risk: "medium" }
]);
function allowed(req, grant) {
  if (!permissions.can(req?.user, grant)) throw new AppError(403, "errors.forbidden");
}
function definition(id) {
  const d = DEFINITIONS.find(x => x.id === id);
  if (!d) throw new AppError(400, "errors.validation");
  return d;
}
function classify(item) {
  const text = JSON.stringify(item.sample || {}).toLowerCase();
  const code = String(item.code || item.sample?.error?.code || "");
  const component = item.module || item.sample?.module || item.sample?.path;
  if (["cache", "config", "permissions"].includes(component)) return component;
  if (["redis_unavailable", "ECONNREFUSED"].includes(code) && /redis/.test(text)) return "cache";
  if (/nginx/.test(text) && /permission denied|eacces|proxy_temp/.test(text)) return "nginx";
  if (code === "ENOSPC" || /disk_full|disk_low|inode/.test(text)) return "disk";
  if (/smtp|email\.outbox|email_service/.test(text)) return "email";
  if (/worker_lease_expired|job_queue|job\.failed/.test(text)) return "jobs";
  if (/token|credential|github_ci_unavailable/.test(text)) return "credentials";
  if (/fleet|release_readiness|primarysha/.test(text)) return "fleet";
  if (/mongo|database|migration/.test(text)) return "database";
  return "unknown";
}
function safe(value) {
  const cleaned = require("./logger").clean(JSON.parse(JSON.stringify(value)));
  return JSON.stringify(cleaned).length <= 16000 ? cleaned : { truncated: true };
}
async function load(id) {
  require("./validation").objectId(id);
  const item = await Incident.findOne({ _id: id, _trash: { $exists: false } }).lean();
  if (!item) throw new AppError(404, "errors.not_found");
  return item;
}
async function policies() {
  const item = await Policy.findById("global").lean();
  return {
    paused: item?.paused === true,
    revision: item?.revision || 0,
    rules: item?.rules || {},
    definitions: DEFINITIONS
  };
}
async function automaticAllowed(moduleId) {
  const p = await policies();
  const d = DEFINITIONS.find(x => x.auto && x.module === moduleId);
  return Boolean(d && !p.paused && p.rules[d.id] !== false);
}
async function updatePolicies(req, input) {
  allowed(req, "incidents.write");
  allowed(req, "repair.write");
  if (typeof input.paused !== "boolean" || !Number.isInteger(input.revision))
    throw new AppError(400, "errors.validation");
  const rules = {};
  for (const [id, enabled] of Object.entries(input.rules || {})) {
    if (!definition(id).auto || typeof enabled !== "boolean") throw new AppError(400, "errors.validation");
    rules[id] = enabled;
  }
  const audited = await require("./audit").record(req, {
    action: "incident.policy",
    resource: "incident",
    metadata: { paused: input.paused, rules, expectedRevision: input.revision }
  });
  if (!audited) throw new AppError(503, "repair_center.audit_unavailable");
  await Policy.updateOne(
    { _id: "global" },
    { $setOnInsert: { revision: 0, paused: false, rules: {} } },
    { upsert: true }
  );
  const changed = await Policy.findOneAndUpdate(
    { _id: "global", revision: input.revision },
    {
      $set: { paused: input.paused, rules, updatedBy: req.user._id },
      $inc: { revision: 1 }
    },
    { returnDocument: "after" }
  );
  if (!changed) throw new AppError(409, "incidents_v2.conflict");
  incidents.publish({ type: "policy" });
  return policies();
}
async function inspect(item, d) {
  if (item.host && item.host !== os.hostname()) throw new AppError(409, "incidents_v2.wrong_host");
  if (d.tool) {
    require("./moduleRegistry").clear();
    return safe(await require("./moduleRegistry").check(d.module));
  }
  if (d.id === "email_drain") {
    const smtp = require("./email").smtpSettings();
    const Outbox = require("../models/EmailOutbox");
    const configured = Boolean(smtp.host && smtp.fromEmail);
    const smtpReachable =
      configured &&
      (await require("./email")
        .verify()
        .then(
          () => true,
          () => false
        ));
    return {
      configured,
      smtpReachable,
      outstanding: await Outbox.countDocuments({
        status: { $in: ["pending", "batch_pending", "running", "batch_running", "batch_preparing"] },
        expiresAt: { $gt: new Date() }
      }),
      failed: await Outbox.countDocuments({
        status: { $in: ["failed", "batch_failed"] },
        updatedAt: { $gte: item.firstSeenAt }
      }),
      due: await Outbox.countDocuments({
        status: { $in: ["pending", "batch_pending"] },
        nextAttemptAt: { $lte: new Date() },
        expiresAt: { $gt: new Date() }
      }),
      expiredLeases: await Outbox.countDocuments({
        status: { $in: ["running", "batch_running"] },
        leaseUntil: { $lte: new Date() }
      })
    };
  }
  if (d.id === "worker_leases")
    return {
      ...(await require("./managementNodes").queueHealth()),
      expiredLeases: await require("../models/CoreJob").countDocuments({
        status: "running",
        leaseUntil: { $lte: new Date() }
      })
    };
  if (item.host && item.host !== os.hostname()) throw new AppError(409, "incidents_v2.wrong_host");
  return safe(
    await require("./adminHostBridge").run("primary", d.id === "nginx_temp" ? "incident-nginx-check" : "snapshot", {})
  );
}
async function detail(req, id, query = {}) {
  await recoverInterrupted();
  allowed(req, "incidents.read");
  const item = await load(id);
  const filter = { incident: id };
  if (query.before) {
    try {
      const [stamp, key] = JSON.parse(Buffer.from(String(query.before).slice(0, 512), "base64url").toString());
      const before = new Date(stamp);
      if (!Number.isFinite(before.getTime()) || typeof key !== "string" || key.length > 200) throw new Error("cursor");
      filter.$or = [{ createdAt: { $lt: before } }, { createdAt: before, _id: { $lt: key } }];
    } catch {
      throw new AppError(400, "errors.validation");
    }
  }
  const requestId =
    typeof item.sample?.requestId === "string" && item.sample.requestId.length <= 160 ? item.sample.requestId : "";
  const candidate = item.reopenedAt || item.lastSeenAt;
  const time = new Date(candidate).getTime();
  const near = { $gte: new Date(time - 15 * 60000), $lte: new Date(time + 5 * 60000) };
  const bestEffort = query =>
    query
      .maxTimeMS(1000)
      .limit(5)
      .lean()
      .catch(() => []);
  const [events, attempts, totals, assignee, logs, auditEvents, configChanges] = await Promise.all([
    Event.find(filter).populate("actor", "name username").sort({ createdAt: -1, _id: -1 }).limit(51).lean(),
    Attempt.find({ incident: id })
      .populate("actor", "name username")
      .sort({ createdAt: -1 })
      .limit(30)
      .select("-plan")
      .lean(),
    Attempt.aggregate([{ $match: { incident: item._id } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
    item.assignee ? require("../models/User").findById(item.assignee).select("name username").lean() : null,
    requestId && permissions.can(req.user, "system.read")
      ? bestEffort(require("../models/SystemLog").find({ requestId }).select("time level message").sort({ time: -1 }))
      : [],
    requestId && permissions.can(req.user, "audit.read")
      ? bestEffort(
          require("../models/AuditLog").find({ requestId }).select("action resource createdAt").sort({ createdAt: -1 })
        )
      : [],
    !query.before && Number.isFinite(time) && item.releaseSha && permissions.can(req.user, "settings.read")
      ? bestEffort(
          require("../models/ConfigChange")
            .find({ releaseSha: item.releaseSha, createdAt: near })
            .select("keys createdAt")
            .sort({ createdAt: -1 })
        )
      : []
  ]);
  const component = classify(item);
  return {
    item: { ...item, sample: safe(item.sample || {}), summaryText: incidentSummary(item.title, item.sample, req.t) },
    assignee,
    related: { logs, auditEvents, configChanges },
    releaseContext:
      permissions.can(req.user, "updates.read") && item.releaseSha
        ? (require("./adminOperations").snapshot(req.user).sections.release?.data?.deployments?.items || [])
            .filter(
              row =>
                row.target === item.releaseSha &&
                row.completedAt &&
                new Date(row.completedAt) <= new Date(item.lastSeenAt)
            )
            .slice(0, 3)
        : [],
    component,
    hypothesis: "incidents_v2.diagnosis_" + component,
    confirmed: false,
    events: events.slice(0, 50),
    nextBefore:
      events.length > 50
        ? Buffer.from(JSON.stringify([events[49].createdAt.toISOString(), events[49]._id])).toString("base64url")
        : null,
    attempts,
    metrics: totals,
    runbooks: DEFINITIONS.filter(d => d.module === component).map(d => ({
      ...d,
      allowed: permissions.can(req.user, "incidents.write") && permissions.can(req.user, d.grant)
    })),
    links: {
      logs: "/admin?tab=logs",
      health: "/admin?tab=health",
      jobs: "/admin?tab=tasks&taskTab=queue",
      email: "/admin?tab=emails",
      fleet: "/admin?tab=core&coreTab=loadbalancer"
    }
  };
}
async function diagnose(req, id) {
  allowed(req, "incidents.read");
  const item = await load(id),
    component = classify(item),
    d = DEFINITIONS.find(x => x.module === component);
  let evidence = { state: "not_supported" };
  if (d) {
    if (!permissions.can(req.user, d.grant)) throw new AppError(403, "errors.forbidden");
    try {
      evidence = await inspect(item, d);
    } catch (error) {
      evidence = { state: "unavailable", error: String(error.i18nKey || "diagnostic_failed") };
    }
  }
  await incidents.event(item, "diagnosis", req.user._id, { component, evidence });
  return { component, evidence, checkedAt: new Date(), diagnosis: "incidents_v2.diagnosis_" + component };
}
async function preview(req, id, runbook) {
  allowed(req, "incidents.write");
  const d = definition(runbook);
  allowed(req, d.grant);
  const item = await load(id);
  if (classify(item) !== d.module || ["resolved", "ignored"].includes(item.status))
    throw new AppError(409, "incidents_v2.conflict");
  const before = await inspect(item, d),
    blockers = [];
  if (await require("./operationLock").active()) blockers.push("operation_busy");
  if (d.tool && before.status === "healthy") blockers.push("already_healthy");
  if (d.id === "email_drain" && !before.configured) blockers.push("smtp_not_configured");
  if (d.id === "nginx_temp" && !before.supported) blockers.push("host_not_supported");
  let hostPlan = null;
  if (d.id === "disk_cleanup")
    hostPlan = await require("./adminHostBridge").run("primary", "cleanup-preview", { owner: String(req.user._id) });
  const attempt = await Attempt.create({
    incident: id,
    episode: item.episode || 1,
    actor: req.user._id,
    runbook,
    expiresAt: new Date(Date.now() + 90000),
    before,
    plan: {
      blockers,
      hostPlan,
      hostRevision: before.revision || null,
      sourceRevision: require("./releaseIdentity").current().releaseSha,
      risk: d.risk,
      steps: ["revalidate", "execute", "verify", "observe"],
      observeSeconds: OBSERVE_MS / 1000
    }
  });
  await incidents.event(item, "preview", req.user._id, { attempt: String(attempt._id), runbook, blockers });
  return { id: String(attempt._id), runbook, before, plan: attempt.plan, expiresAt: attempt.expiresAt };
}
function healthy(d, state) {
  if (d.tool) return state?.status === "healthy";
  if (d.id === "nginx_temp") return state?.supported === true && state?.healthy === true;
  if (d.id === "disk_cleanup") {
    const disk = state?.mounts?.[0]?.data;
    return Boolean(disk && disk.usedPercent < 90 && disk.inodeUsedPercent < 90);
  }
  if (d.id === "worker_leases") return state?.state === "up" && state.expiredLeases === 0;
  return (
    state?.configured === true &&
    state.smtpReachable === true &&
    state.outstanding === 0 &&
    state.failed === 0 &&
    state.due === 0 &&
    state.expiredLeases === 0
  );
}
async function repair(d, item, attempt, task, assert) {
  if (d.tool) {
    const tools = require("./repairTools");
    return tools.run(d.tool, {
      assert,
      progress: (_percent, stage) => {
        assert();
        return task.update(tools.taskProgress(stage));
      }
    });
  }
  if (d.id === "email_drain") {
    await require("./emailOutbox").tick();
    return { drained: true };
  }
  if (d.id === "worker_leases") {
    await require("./jobQueue").recoverExpired();
    return { recoveredExpiredLeases: true };
  }
  if (d.id === "nginx_temp")
    return require("./adminHostBridge").run("primary", "incident-nginx-apply", { revision: attempt.plan.hostRevision });
  const p = attempt.plan.hostPlan;
  if (!p) throw new AppError(409, "incidents_v2.conflict");
  return require("./adminHostBridge").run("primary", "cleanup-execute", {
    id: p.id,
    owner: String(attempt.actor),
    objects: p.items.filter(x => !x.protected).map(x => x.id)
  });
}
async function execute(req, id, attemptId) {
  allowed(req, "incidents.write");
  require("./validation").objectId(id);
  require("./validation").objectId(attemptId);
  const existing = await Attempt.findOne({ _id: attemptId, incident: id, actor: req.user._id }).lean();
  if (!existing) throw new AppError(404, "errors.not_found");
  const d = definition(existing.runbook);
  allowed(req, d.grant);
  if (existing.status !== "preview") return { id: String(existing._id), status: existing.status };
  const item = await load(id);
  if (
    existing.plan.sourceRevision !== require("./releaseIdentity").current().releaseSha ||
    (item.episode || 1) !== existing.episode ||
    existing.expiresAt <= new Date() ||
    existing.plan.blockers.length ||
    ["resolved", "ignored"].includes(item.status)
  )
    throw new AppError(409, "incidents_v2.conflict");
  const recent = await Attempt.find({
    runbook: d.id,
    status: { $in: ["running", "observing", "failed", "succeeded", "unknown"] },
    startedAt: { $gte: new Date(Date.now() - 30 * 60000) }
  })
    .sort({ startedAt: -1 })
    .limit(3)
    .lean();
  if (
    recent.some(x => ["running", "observing", "unknown"].includes(x.status)) ||
    recent.filter(x => x.status === "failed").length >= 3 ||
    (recent[0]?.startedAt && Date.now() - new Date(recent[0].startedAt).getTime() < 5 * 60000)
  )
    throw new AppError(409, "incidents_v2.cooldown");
  const audited = await require("./audit").record(req, {
    action: "incident.execute_requested",
    resource: "incident",
    target: id,
    metadata: { attempt: attemptId, runbook: d.id }
  });
  if (!audited) throw new AppError(503, "repair_center.audit_unavailable");
  const claimed = await Attempt.findOneAndUpdate(
    { _id: attemptId, status: "preview", expiresAt: { $gt: new Date() } },
    { $set: { status: "running", startedAt: new Date(), lastHeartbeatAt: new Date() } },
    { returnDocument: "after" }
  );
  if (!claimed) throw new AppError(409, "incidents_v2.conflict");
  const work = runAttempt(item, claimed, d)
    .catch(() => {})
    .finally(() => live.delete(attemptId));
  live.set(attemptId, work);
  return { id: attemptId, status: "running" };
}
async function runAttempt(item, attempt, d) {
  let heartbeatPending;
  const heartbeat = setInterval(() => {
    if (heartbeatPending) return;
    heartbeatPending = Attempt.updateOne(
      { _id: attempt._id, status: { $in: ["running", "observing"] } },
      { $set: { lastHeartbeatAt: new Date() } }
    )
      .catch(() => {})
      .finally(() => {
        heartbeatPending = null;
      });
  }, 10000);
  heartbeat.unref();
  try {
    await require("./operationLock").run(
      "incident:" + d.id,
      async guard => {
        if (await require("./operationLock").active()) throw new AppError(409, "incidents_v2.conflict");
        await require("./systemTasks").run(
          {
            kind: "incident_repair",
            title: "Incident: " + d.id,
            actor: attempt.actor,
            metadata: { incident: String(item._id), attempt: String(attempt._id), runbook: d.id }
          },
          async task => {
            await Attempt.updateOne({ _id: attempt._id }, { $set: { task: task.id } });
            await task.update({ stage: "repair_revalidate" });
            const current = await load(String(item._id));
            if (
              (current.episode || 1) !== (item.episode || 1) ||
              current.lastSeenAt < item.lastSeenAt ||
              ["resolved", "ignored"].includes(current.status)
            )
              throw new AppError(409, "incidents_v2.conflict");
            const before = await inspect(current, d);
            if (d.id === "nginx_temp" && before.revision !== attempt.plan.hostRevision)
              throw new AppError(409, "incidents_v2.conflict");
            guard.assert();
            task.assertLease();
            await incidents.setStatus(item._id, "mitigating", attempt.actor);
            await incidents.event(item, "repair_started", attempt.actor, {
              attempt: String(attempt._id),
              runbook: d.id
            });
            await task.update({ stage: "repair_execute" });
            const result = await require("./operationLock").run("incident:" + d.id, mutationGuard =>
              repair(d, item, attempt, task, () => {
                guard.assert();
                mutationGuard.assert();
                task.assertLease();
              })
            );
            guard.assert();
            task.assertLease();
            await incidents.setStatus(item._id, "monitoring", attempt.actor);
            await Attempt.updateOne(
              { _id: attempt._id },
              { $set: { status: "observing", lastHeartbeatAt: new Date() } }
            );
            await task.update({ stage: "repair_observing" });
            for (let step = 0; step < 3; step++) {
              await new Promise(resolve => setTimeout(resolve, OBSERVE_MS / 3));
              guard.assert();
              task.assertLease();
              await Attempt.updateOne({ _id: attempt._id }, { $set: { lastHeartbeatAt: new Date() } });
              if (await require("./operationLock").active()) throw new AppError(409, "incidents_v2.conflict");
              const state = await inspect(item, d);
              if (!healthy(d, state)) throw new AppError(409, "incidents_v2.still_degraded");
            }
            const after = await inspect(item, d),
              latest = await load(String(item._id));
            await Attempt.updateOne({ _id: attempt._id }, { $set: { after: safe(after) } });
            guard.assert();
            task.assertLease();
            if (!healthy(d, after)) throw new AppError(409, "incidents_v2.still_degraded");
            if (latest.count !== current.count || (latest.episode || 1) !== (item.episode || 1))
              throw new AppError(409, "incidents_v2.recurred");
            // A recurrence racing this CAS cannot be silently closed.
            const closed = await Incident.findOneAndUpdate(
              { _id: item._id, count: latest.count, episode: item.episode || 1, status: "monitoring" },
              { $set: { status: "resolved", resolvedAt: new Date(), resolvedBy: attempt.actor } },
              { returnDocument: "after" }
            );
            if (!closed) throw new AppError(409, "incidents_v2.conflict");
            await Attempt.updateOne(
              { _id: attempt._id },
              { $set: { status: "succeeded", after: safe(after), finishedAt: new Date() } }
            );
            await incidents.event(item, "repair_succeeded", attempt.actor, {
              attempt: String(attempt._id),
              runbook: d.id,
              result: safe(result),
              after: safe(after)
            });
            await require("./audit").record(null, {
              action: "incident.repair_succeeded",
              resource: "incident",
              target: String(item._id),
              metadata: { attempt: String(attempt._id), runbook: d.id }
            });
            return { verified: true };
          }
        );
      },
      { key: d.tool ? "incident:runtime-cache" : "incident:" + d.module }
    );
  } catch (error) {
    const message = String(error.i18nKey || require("./logger").clean(error.message) || "repair_failed").slice(0, 1000);
    await Attempt.updateOne(
      { _id: attempt._id },
      {
        $set: {
          status: [503, 504].includes(error.statusCode) && !d.tool ? "unknown" : "failed",
          error: message,
          finishedAt: new Date()
        }
      }
    );
    await Incident.updateOne(
      { _id: item._id, status: { $in: ["mitigating", "monitoring"] } },
      { $set: { status: "open" } }
    );
    await incidents.event(item, "repair_failed", attempt.actor, {
      attempt: String(attempt._id),
      runbook: d.id,
      error: message
    });
    await require("./audit").record(null, {
      action: "incident.repair_failed",
      resource: "incident",
      target: String(item._id),
      metadata: { attempt: String(attempt._id), runbook: d.id }
    });
  } finally {
    clearInterval(heartbeat);
    await heartbeatPending;
  }
}
async function recoverInterrupted() {
  const cutoff = new Date(Date.now() - 180000);
  const attempts = await Attempt.find({
    status: { $in: ["running", "observing"] },
    $or: [{ lastHeartbeatAt: { $lt: cutoff } }, { lastHeartbeatAt: null, startedAt: { $lt: cutoff } }]
  })
    .limit(50)
    .lean();
  for (const a of attempts) {
    const changed = await Attempt.updateOne(
      { _id: a._id, status: a.status, lastHeartbeatAt: a.lastHeartbeatAt ?? null },
      { $set: { status: "unknown", error: "incidents_v2.interrupted_execution", finishedAt: new Date() } }
    );
    if (changed.modifiedCount) {
      const item = await Incident.findById(a.incident).lean();
      if (item) {
        await Incident.updateOne(
          { _id: item._id, status: { $in: ["mitigating", "monitoring"] } },
          { $set: { status: "investigating" } }
        );
        await incidents.event(item, "repair_unknown", null, { attempt: String(a._id) });
      }
    }
  }
}
async function autoStarted(item, policy) {
  const d = DEFINITIONS.find(x => x.auto && x.module === policy.moduleId);
  if (!d) return null;
  const startedAt = new Date();
  const attempt = await Attempt.create({
    incident: item._id,
    episode: item.episode || 1,
    runbook: d.id,
    automatic: true,
    status: "running",
    startedAt,
    lastHeartbeatAt: startedAt,
    expiresAt: new Date(startedAt.getTime() + 180000)
  });
  await incidents.event(item, "auto_started", null, { attempt: String(attempt._id), runbook: d.id });
  return attempt;
}
async function autoFinished(item, attempt, success, after) {
  if (!attempt) return;
  const changed = await Attempt.updateOne(
    { _id: attempt._id, status: { $in: ["running", "observing"] } },
    { $set: { status: success ? "succeeded" : "failed", after: safe(after), finishedAt: new Date() } }
  );
  if (!changed.modifiedCount) return;
  await incidents.event(item, success ? "auto_succeeded" : "auto_failed", null, {
    attempt: String(attempt._id),
    after: safe(after)
  });
}
async function stats(req) {
  allowed(req, "incidents.read");
  const since = new Date(Date.now() - 30 * 86400000);
  const [outcomes, types] = await Promise.all([
    Attempt.aggregate([
      { $match: { createdAt: { $gte: since }, status: { $ne: "preview" } } },
      {
        $group: {
          _id: { runbook: "$runbook", status: "$status", automatic: "$automatic" },
          count: { $sum: 1 },
          averageMs: { $avg: { $subtract: ["$finishedAt", "$startedAt"] } }
        }
      }
    ]),
    Incident.aggregate([
      { $match: { _trash: { $exists: false }, lastSeenAt: { $gte: since } } },
      { $group: { _id: "$module", groups: { $sum: 1 }, occurrences: { $sum: "$count" } } }
    ])
  ]);
  return { since, outcomes, types };
}
module.exports = {
  DEFINITIONS,
  OBSERVE_MS,
  classify,
  healthy,
  policies,
  automaticAllowed,
  updatePolicies,
  detail,
  diagnose,
  preview,
  execute,
  recoverInterrupted,
  autoStarted,
  autoFinished,
  stats
};
