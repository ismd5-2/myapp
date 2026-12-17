"use strict";

const TaskCenterSettings = require("../../models/TaskCenterSettings");
const Checkpoint = require("../../models/TaskReconcileCheckpoint");
const { TASK_CENTER_RESTORE_NOTICE_ID: id } = require("../backupFormat");
const AppError = require("../appError");
const permissions = require("../adminPermissions");
const required = ["core-job", "cron-run"];

async function notice() {
  return TaskCenterSettings.collection.findOne(
    { _id: id },
    {
      projection: {
        lastAttemptAt: 1,
        reviewedFor: 1,
        reviewedAt: 1,
        dispatchPolicy: 1,
        dispatchState: 1,
        dispatchId: 1
      }
    }
  );
}

function pending(marker) {
  return !!marker && (!marker.reviewedFor || +new Date(marker.reviewedFor) !== +new Date(marker.lastAttemptAt));
}

function checklist(marker, checkpoints, user) {
  if (!pending(marker) || !permissions.can(user, "system.read")) return null;
  const boundary = +new Date(marker.lastAttemptAt);
  const sources = required.map(source => {
    const item = checkpoints.find(value => value._id === source);
    const checked =
      boundary > 0 &&
      item?.availability === "available" &&
      +new Date(item.activeCompletedAt) > boundary &&
      +new Date(item.recentCompletedAt) > boundary;
    return { source, checked: !!checked, lastErrorCode: item?.lastErrorCode || "" };
  });
  return {
    boundary: boundary > 0 ? new Date(boundary).toISOString() : null,
    sources,
    canAcknowledge: sources.every(item => item.checked) && permissions.can(user, "system.write")
  };
}

async function evidence() {
  return Checkpoint.find({ _id: { $in: required } }).lean();
}

async function acknowledge(req) {
  if (!permissions.can(req.user, "system.write") || !permissions.can(req.user, "system.read"))
    throw new AppError(403, "errors.forbidden");
  return require("../backgroundWrites").run(async guard => {
    const marker = await notice();
    const review = checklist(marker, await evidence(), req.user);
    if (
      !review?.canAcknowledge ||
      !review.boundary ||
      req.body?.boundary !== review.boundary ||
      req.body?.reviewed !== true
    )
      throw new AppError(409, "errors.validation");
    guard.assertLease();
    const recorded = await require("../audit").record(req, {
      action: "task_center.restore_review",
      resource: "task-center",
      metadata: { boundary: review.boundary, sources: required }
    });
    if (!recorded) throw new AppError(503, "errors.service_unavailable");
    guard.assertLease();
    const update = await TaskCenterSettings.collection.updateOne(
      {
        _id: id,
        ...(marker.dispatchId && { dispatchId: marker.dispatchId }),
        lastAttemptAt: marker.lastAttemptAt,
        reviewedFor: { $ne: marker.lastAttemptAt }
      },
      { $set: { reviewedAt: new Date(), reviewedFor: marker.lastAttemptAt, reviewedBy: String(req.user._id) } }
    );
    if (update.matchedCount !== 1) throw new AppError(409, "errors.validation");
    await require("./index").notifyAll("restore_reviewed");
    return { acknowledged: true };
  });
}

module.exports = { notice, pending, checklist, evidence, acknowledge };
