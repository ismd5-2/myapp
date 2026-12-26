"use strict";

const mongoose = require("mongoose");
const { TASK_CENTER_RESTORE_NOTICE_ID: id } = require("./backupFormat");
const AppError = require("./appError");
const policy = "review-before-dispatch-v1";

// The marker belongs to the preserved Task Center collection. It survives an
// interrupted import, a checkpoint rollback and process/worker restarts.
// Never cache a negative read across a restore boundary.
function isHeld(marker) {
  return Boolean(marker?.dispatchPolicy && marker.dispatchState !== "released");
}
async function held(db = mongoose.connection.readyState === 1 ? mongoose.connection.db : null) {
  // Mongoose can retain its last db handle during shutdown. Never dispatch
  // against that stale handle or interpret a disconnect as an empty marker.
  if (!db) return true;
  const value = await db
    .collection("taskcentersettings")
    .findOne(
      { _id: id },
      { projection: { dispatchPolicy: 1, dispatchState: 1 }, readPreference: "primary", maxTimeMS: 3000 }
    );
  return isHeld(value);
}
async function assertReleased() {
  if (await held()) throw new AppError(409, "recovery_center.dispatch_held");
}
async function backlog() {
  const Outbox = require("../models/EmailOutbox");
  const [batches, jobs, mail, hooks, cron] = await Promise.all([
    Outbox.aggregate([
      {
        $match: {
          status: { $in: ["batch", "batch_preparing"] },
          "batch.prepared": false,
          "batch.cancelled": false,
          expiresAt: { $gt: new Date() }
        }
      },
      // Already materialized children (including sent/skipped ones) must not
      // appear in the estimate of recipients still to be prepared.
      {
        $lookup: {
          from: Outbox.collection.name,
          localField: "_id",
          foreignField: "batchParent",
          pipeline: [{ $count: "count" }],
          as: "children"
        }
      },
      {
        $group: {
          _id: null,
          mailBatches: { $sum: 1 },
          mailRecipients: {
            $sum: { $max: [0, { $subtract: ["$batch.total", { $ifNull: [{ $first: "$children.count" }, 0] }] }] }
          }
        }
      }
    ]),
    require("../models/CoreJob").countDocuments({ status: { $in: ["running", "queued", "retry"] } }),
    Outbox.countDocuments({
      status: {
        $in: ["pending", "running", "unknown", "batch_pending", "batch_running", "batch_unknown"]
      }
    }),
    require("../models/WebhookDelivery").countDocuments({ status: { $in: ["queued", "running", "retry", "pending"] } }),
    require("../models/CronJob").countDocuments({ enabled: true, archivedAt: null, _trash: { $exists: false } })
  ]);
  return {
    jobs,
    mail,
    hooks,
    cron,
    mailBatches: batches[0]?.mailBatches || 0,
    mailRecipients: batches[0]?.mailRecipients || 0
  };
}
function canRelease(user) {
  const permissions = require("./adminPermissions");
  return ["system.read", "system.write", "backups.restore"].every(key => permissions.can(user, key));
}
async function summary(marker, user) {
  if (!isHeld(marker)) return null;
  if (!require("./adminPermissions").can(user, "system.read")) return { held: true };
  const review = require("./tasks/restoreReview");
  const eligible = canRelease(user) && marker.dispatchPolicy === policy && !review.pending(marker);
  return {
    held: true,
    since: marker.lastAttemptAt,
    canRelease: eligible,
    ...(eligible && { boundary: marker.dispatchId, counts: await backlog() })
  };
}
async function resume(req) {
  if (!canRelease(req.user)) throw new AppError(403, "errors.forbidden");
  const { boundary, confirmed, reviewedExternal } = req.body || {};
  if (
    typeof boundary !== "string" ||
    !/^[a-f0-9]{32}$/.test(boundary) ||
    confirmed !== true ||
    reviewedExternal !== true
  )
    throw new AppError(400, "errors.validation");
  return require("./backgroundWrites").run(async guard => {
    const review = require("./tasks/restoreReview");
    const marker = await review.notice();
    const deny = () => {
      throw new AppError(409, "recovery_center.review_changed");
    };
    if (
      !isHeld(marker) ||
      marker.dispatchId !== boundary ||
      marker.dispatchPolicy !== policy ||
      !marker.lastAttemptAt ||
      review.pending(marker)
    )
      deny();
    // Both scans must still be available and newer than this restore.
    const checks = review.checklist({ ...marker, reviewedFor: null }, await review.evidence(), req.user);
    if (!checks?.canAcknowledge) deny();
    const operations = await require("./backupControl").jobs();
    if (
      operations.some(job =>
        ["queued", "running", "applying", "preflight", "rolling_back", "recovery_required"].includes(job.status)
      )
    )
      deny();
    const counts = await backlog();
    if (!req.body.counts || Object.keys(counts).some(key => counts[key] !== req.body.counts[key])) deny();
    guard.assertLease();
    const recorded = await require("./audit").record(
      req,
      {
        action: "backup.dispatch_release",
        resource: "backup",
        target: boundary,
        metadata: { counts, reviewedExternal: true, reviewedFor: marker.lastAttemptAt }
      },
      { strict: true }
    );
    if (!recorded) throw new AppError(503, "errors.service_unavailable");
    guard.assertLease();
    const changed = await mongoose.connection.db.collection("taskcentersettings").updateOne(
      {
        _id: id,
        dispatchId: boundary,
        dispatchPolicy: policy,
        dispatchState: "held",
        lastAttemptAt: marker.lastAttemptAt,
        reviewedFor: marker.lastAttemptAt
      },
      {
        $set: {
          dispatchState: "released",
          releasedAt: new Date(),
          releasedBy: String(req.user._id),
          releaseAuditId: String(recorded._id)
        }
      }
    );
    if (changed.matchedCount !== 1) deny();
    await require("./tasks").notifyAll("restore_dispatch_released");
    require("./realtime").emitLocalPermission("backups.read", "backup:changed", {});
    return { released: true };
  });
}
module.exports = { held, isHeld, summary, resume, assertReleased, policy, backlog };
