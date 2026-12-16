"use strict";

const Audit = require("../models/AuditLog");
const Task = require("../models/SystemTask");
const access = require("./tasks/access");

const actionTypes = Object.freeze({
  "backup.recovery_requested": "restore",
  "backup.recovery_requested.result": "restore",
  "backup.recovery_journal_relinked": "restore",
  "system.deploy_confirmed": "deploy",
  "system.deploy_requested": "deploy",
  "system.rollback_confirmed": "rollback",
  "system.rollback_requested": "rollback"
});
const active = ["scheduled", "queued", "running", "waiting", "retrying", "rolling_back", "blocked"];
const sha = value => (/^[a-f0-9]{40}$/.test(value || "") ? value : "");
const code = value => (/^[a-z0-9_:.\-]{1,120}$/i.test(value || "") ? value : "");

function canRead(user, type) {
  return access.canReadCategory(user, type === "restore" ? "backup" : "update");
}

function taskQuery(entry, type) {
  const metadata = entry.metadata || {};
  if (type === "restore" && /^[a-f0-9]{32}$/.test(metadata.jobId || ""))
    return { sourceNamespace: "backup-host", sourceId: metadata.jobId, resourceId: entry.target };
  if (type === "rollback" && /^[a-z0-9]+-[a-f0-9]{8}$/.test(metadata.jobId || ""))
    return { sourceNamespace: "updates", sourceId: "rollback:" + metadata.jobId, "metadata.sha": entry.target };
  if (type === "deploy" && /^[a-f0-9]{24}$/.test(metadata.correlationId || "") && sha(entry.target)) {
    return {
      sourceNamespace: "updates",
      correlationId: metadata.correlationId,
      kind: "update.deploy.manual",
      "metadata.dispatchSource": "admin",
      "metadata.sha": entry.target,
      ...(Number.isSafeInteger(metadata.repositoryId) ? { "metadata.repositoryId": metadata.repositoryId } : {}),
      ...(Number.isSafeInteger(metadata.runAttempt) ? { "metadata.runAttempt": metadata.runAttempt } : {}),
      ...(/^[0-9]{1,15}$/.test(metadata.jobId || "") ? { "metadata.runId": Number(metadata.jobId) } : {})
    };
  }
  return null;
}

async function linkedEntry(entry) {
  if (!["backup.recovery_requested", "system.deploy_confirmed", "system.rollback_confirmed"].includes(entry.action))
    return entry;
  const action =
    entry.action === "backup.recovery_requested"
      ? entry.action + ".result"
      : entry.action.replace("_confirmed", "_requested");
  return (
    (await Audit.findOne({ action, "metadata.admissionId": String(entry._id) })
      .sort({ _id: -1 })
      .lean()) || entry
  );
}

function present(task, type, entry, user) {
  const metadata = task.metadata || {};
  const targetSha = sha(metadata.sha);
  const runtimeSha = sha(metadata.observedSha);
  const requiresVerification =
    type === "restore"
      ? task.status === "success" && task.stage !== "complete" && metadata.verified !== true
      : task.status === "success" && (!targetSha || runtimeSha !== targetSha);
  const detailsAllowed = access.canReadLogs(user, task);
  const receipt =
    type === "deploy" && detailsAllowed && metadata.activation
      ? {
          activation:
            ["verified", "restored", "unchanged"].includes(metadata.activation) &&
            runtimeSha &&
            runtimeSha === (metadata.activation === "verified" ? targetSha : sha(metadata.baselineSha))
              ? metadata.activation
              : "unverified",
          coordinator: task.nativeStatus === "recovery_coordinator_pending",
          workflowConclusion: code(metadata.workflowConclusion),
          observedAt: Number.isFinite(Date.parse(metadata.observedAt)) ? metadata.observedAt : null
        }
      : null;
  return {
    ...(receipt ? { receipt } : {}),
    taskId: String(task._id),
    status:
      requiresVerification || ["success_unverified", "post_verification_pending"].includes(task.nativeStatus)
        ? "unverified"
        : task.status,
    targetSha,
    runtimeSha,
    baselineSha: sha(metadata.baselineSha || entry.metadata?.baselineSha),
    nodeId: require("./logger").clean(task.nodeId || ""),
    startedAt: task.startedAt || task.queuedAt,
    finishedAt: requiresVerification ? null : task.finishedAt,
    stage: detailsAllowed ? code(task.stage) : "",
    errorCode: detailsAllowed ? code(task.errorCode || task.blockedReason) : "",
    attempt: task.attempt
  };
}

async function resolve(entry, user) {
  const type = actionTypes[entry.action];
  if (!type || !canRead(user, type)) return null;
  const linked = await linkedEntry(entry);
  const query = taskQuery(linked, type);
  const candidates = query
    ? await Task.find({ ...query, _trash: { $exists: false } })
        .sort({ attempt: -1, sourceVersion: -1, _id: -1 })
        .limit(2)
        .lean()
    : [];
  const candidate = candidates[0];
  if (
    candidate &&
    (candidates.length === 1 || (type !== "deploy" && candidate.resourceId === candidates[1].resourceId)) &&
    access.canReadTask(user, candidate)
  )
    return present(candidate, type, linked, user);
  return {
    status: linked.metadata?.outcome === "failed_or_unknown" ? "unknown" : "unverified",
    targetSha: type !== "restore" ? sha(entry.target) : "",
    baselineSha: sha(linked.metadata?.baselineSha || entry.metadata?.baselineSha),
    startedAt: entry.createdAt
  };
}

async function overdue(user, now = new Date()) {
  const since = new Date(+now - 7 * 86400000);
  const due = new Date(+now - 30 * 60000);
  const actions = Object.keys(actionTypes).filter(
    action =>
      (/confirmed$/.test(action) || action === "backup.recovery_requested") && canRead(user, actionTypes[action])
  );
  if (!actions.length) return [];
  const candidates = await Audit.find({ action: { $in: actions }, createdAt: { $gte: since, $lte: due } })
    .sort({ createdAt: -1 })
    .limit(20)
    .lean();
  const result = await Promise.all(
    candidates.map(async entry => {
      const operation = await resolve(entry, user);
      if (!operation || (operation.taskId && active.includes(operation.status))) return null;
      if (!["unverified", "unknown"].includes(operation.status)) return null;
      return { id: String(entry._id), action: entry.action, createdAt: entry.createdAt, taskId: operation.taskId };
    })
  );
  return result.filter(Boolean);
}

async function relinkRestore(task, observation, assert) {
  const jobId = observation.sourceId;
  if (
    !observation.isTerminal ||
    !/^[a-f0-9]{32}$/.test(jobId || "") ||
    !(new Date(observation.occurredAt) >= new Date(Date.now() - 7 * 86400000))
  )
    return;
  const ref = "backup-host:" + jobId;
  if (
    await Audit.exists({
      $or: [{ externalRef: ref }, { action: "backup.recovery_requested.result", "metadata.jobId": jobId }]
    })
  )
    return;
  let input;
  try {
    input = await require("./backupControl").readRequest(jobId, { verifyDigest: false });
  } catch {
    return;
  }
  if (
    input.backupId !== observation.resource?.id ||
    input.scope !== observation.metadata?.scope ||
    !/^[a-f0-9]{24}$/.test(String(input.actor || ""))
  )
    return;
  await Audit.init();
  assert();
  await Audit.updateOne(
    { externalRef: ref },
    {
      $setOnInsert: {
        actor: input.actor,
        actorSnapshot: { id: String(input.actor) },
        action: "backup.recovery_journal_relinked",
        resource: "backup",
        target: input.backupId,
        metadata: { jobId, taskId: String(task._id), scope: input.scope },
        createdAt: new Date(observation.occurredAt),
        updatedAt: new Date(observation.occurredAt)
      }
    },
    { upsert: true, timestamps: false }
  ).catch(error => {
    if (error.code !== 11000) throw error;
  });
}

module.exports = { resolve, overdue, present, relinkRestore };
