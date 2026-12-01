"use strict";
const User = require("../../models/User");
const Receipt = require("../../models/TaskNotificationReceipt");
const AuditLog = require("../../models/AuditLog");
const backup = require("../backupControl");
const preferences = require("../notificationPreferences");
const access = require("./access");

const objectId = /^[a-f0-9]{24}$/;
const results = new Set(["success", "failed", "rolled_back", "blocked"]);

function preview() {
  return {
    previewOnly: true,
    sent: false,
    deliveryAvailable: false,
    providerConfigured: true,
    eventType: "task.failed",
    kind: "backup.restore.database",
    status: "failed"
  };
}

async function backupActor(observation) {
  try {
    const request = await backup.readRequest(observation.sourceId, { verifyDigest: false });
    if (request.backupId === observation.resource.id && request.scope === observation.metadata.scope)
      return request.actor;
  } catch (error) {
    if (error.code !== "ENOENT" && error.message !== "invalid_recovery_signature" && !(error instanceof SyntaxError))
      throw error;
  }
}

async function deploymentActor(observation) {
  if (observation.metadata.dispatchSource !== "admin" || !objectId.test(observation.correlationId)) return null;
  const matches = await AuditLog.find({
    action: "system.deploy_requested",
    target: observation.metadata.sha,
    "metadata.correlationId": observation.correlationId,
    "metadata.started": true
  })
    .select("actor")
    .limit(2)
    .lean();
  return matches.length === 1 ? matches[0].actor : null;
}

async function deliver(adapter, task, observation, policy, assert) {
  const scope = adapter === "backup-host" ? "backup" : adapter === "updates" ? "update" : null;
  const status = observation.status;
  if (
    !scope ||
    !policy?.notificationsEnabled ||
    !results.has(status) ||
    task.category !== scope ||
    task.status !== status ||
    Number(task.sourceVersion) !== observation.sourceVersion ||
    !(new Date(observation.occurredAt) >= policy.notificationsEnabledAt) ||
    (status === "blocked" && observation.nativeStatus !== "recovery_required") ||
    (scope === "update" && observation.kind !== "update.deploy.manual")
  )
    return;
  const actor = scope === "backup" ? await backupActor(observation) : await deploymentActor(observation);
  if (!objectId.test(String(actor || ""))) return;
  const dedupeKey = `task:${adapter}:${observation.sourceId}:${status}`;
  const receiptKey = `${actor}:${dedupeKey}`;
  if (await Receipt.exists({ dedupeKey: receiptKey })) return;
  const user = await User.findById(actor)
    .select("role active status permissions settings.notification settings.notificationPreferences")
    .lean();
  if (
    !user ||
    user.active === false ||
    user.status !== "active" ||
    user.permissions?.login === false ||
    !access.canReadTask(user, task) ||
    !preferences.enabled(user, "system", "inApp")
  )
    return;
  assert();
  const notice = await require("../notification").create({
    userId: actor,
    type: status === "success" ? "success" : "warning",
    category: "system",
    titleKey: `notifications.task_${scope}_${status}`,
    messageKey: "notifications.task_result_message",
    data: { url: "/admin?tab=tasks&task=" + String(task._id) },
    dedupeKey,
    taskScope: scope,
    skipEmail: true,
    skipPush: true
  });
  if (!notice) return;
  assert();
  await Receipt.updateOne(
    { dedupeKey: receiptKey },
    { $setOnInsert: { taskId: task._id, eventType: "task." + status, channel: "in-app", recipientRef: String(actor) } },
    { upsert: true }
  ).catch(error => {
    if (error.code !== 11000) throw error;
  });
}

module.exports = { deliver, preview };
