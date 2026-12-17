"use strict";

const { randomUUID } = require("node:crypto");
const AppError = require("../appError");
const permissions = require("../adminPermissions");
const state = require("./stateMachine");
const access = require("./access");
const objectId = value => /^[a-f0-9]{24}$/i.test(String(value || ""));
const uuid = value => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(String(value || ""));
const conflict = () => new AppError(409, "frontend.task_center_v2.native_state_changed");

const mika = {
  grant: "mika.cancel",
  id: t => (objectId(t.sourceId) ? t.sourceId : null),
  cancel: ["queued", "running", "waiting", "unknown"],
  retry: [],
  eligible: (t, op, user) =>
    op === "cancel" && t.capabilities?.cancel === true && require("../mika/policy").permit(user, "cancel"),
  async run(req, id) {
    return (await require("../mika/jobs").operate(req, id, "cancel")).status;
  }
};

const coreJob = {
  kind: "core.job",
  grant: "jobs.write",
  id: task => (objectId(task.sourceId) ? task.sourceId : null),
  cancel: ["queued", "retrying", "running"],
  retry: ["failed", "cancelled"],
  eligible(task, action, user) {
    return (
      action !== "cancel" ||
      task.status !== "running" ||
      (task.metadata?.nativeJobName === "storage.copy" && permissions.can(user, "storage.write"))
    );
  },
  async run(req, id, action, task) {
    const queue = require("../jobQueue");
    if (action === "cancel" && task.status === "running") {
      const provider = await require("../../models/CoreJob").exists({
        _id: id,
        name: "storage.copy",
        status: "running"
      });
      const child =
        provider &&
        (await require("../../models/SystemTask")
          .findOne({
            kind: "storage.copy",
            sourceNamespace: "system-task",
            "metadata.coreJobId": id,
            status: "running",
            deletedAt: null,
            leaseUntil: { $gt: new Date() }
          })
          .lean());
      if (!child || !access.canReadTask(req.user, child) || !permissions.can(req.user, "storage.write"))
        throw conflict();
      return require("../systemTasks").requestCancellation(String(child._id), "storage.copy");
    }
    return (await (action === "cancel" ? queue.cancel(id) : queue.retry(id))).status;
  }
};

const email = {
  kind: "email.batch.send",
  grant: "email.write",
  id: coreJob.id,
  cancel: ["queued", "running"],
  retry: ["failed"],
  eligible(task) {
    return task.nativeStatus !== "stopping";
  },
  async run(_req, id, action) {
    const row = await require("../../models/EmailOutbox").findOne({ _id: id, kind: "admin-batch" }).lean();
    if (!row?.batch || row.batch.cancelled || row.expiresAt <= new Date()) throw conflict();
    const batches = require("../emailBatches");
    const [current] = await batches.summaries([row]);
    if (!(action === "cancel" ? ["pending", "running"] : ["failed"]).includes(current.status)) throw conflict();
    const result = await batches.act(id, action);
    return action === "cancel" && result.batch.counts.running ? "requested" : result.status;
  }
};

const android = {
  kind: "android.automation.batch",
  grant: "android.write",
  id: task => (uuid(task.sourceId) ? task.sourceId : null),
  cancel: ["queued", "running", "waiting"],
  retry: ["failed", "partial_success", "cancelled", "success"],
  async run(req, id, action, _task, admitRetry) {
    const manager = require("../androidAutomationBatchManager");
    const row = await require("../../models/AndroidAutomationBatch")
      .findOne({ _id: id, createdBy: req.user._id })
      .lean();
    if (!row) throw conflict();
    const { status } = manager.state(row);
    if (action === "cancel") {
      if (!["queued", "running"].includes(status)) throw conflict();
      return (await manager.cancel(req, id, row.revision)).status;
    }
    if (!["failed", "completed", "cancelled"].includes(status)) throw conflict();
    await admitRetry();
    return (
      await manager.create(req, {
        requestId: randomUUID(),
        scriptId: row.scriptId,
        revision: row.scriptRevision,
        devices: row.jobs.map(job => String(job.deviceId)),
        maxParallel: row.maxParallel,
        continuous: row.continuous,
        offlinePolicy: row.offlinePolicy,
        startWhen: row.startWhen
      })
    ).status;
  }
};

const upload = {
  grant: "backups.upload",
  id: task => (/^[0-9a-f]{32}$/.test(task.sourceId || "") ? task.sourceId : null),
  cancel: ["waiting"],
  retry: [],
  async run(req, id) {
    await require("../backupTransfer").remove(id, req.user._id, { unfinishedOnly: true });
    return "cancelled";
  }
};

const backupVerify = {
  grant: "backups.verify",
  id: task => {
    const raw = task.metadata?.backupId || /^Verify backup ([0-9T.Z-]{10,64})$/.exec(task.title || "")?.[1];
    return require("../backupFormat").safeBackupId(raw);
  },
  cancel: [],
  retry: ["success", "failed", "cancelled"],
  async run(req, id, _action, _task, admitRetry) {
    await admitRetry();
    await require("../systemTasks").run(
      { kind: "backup_verify", title: "Verify backup " + id, actor: req.user._id, metadata: { backupId: id } },
      async task => {
        await task.update({ stage: "backup_verifying" });
        await require("../backupVerification").verify(id);
      }
    );
    return "success";
  }
};

const storageCopy = {
  grant: "storage.write",
  id: task => String(task._id || task.id || ""),
  cancel: ["running"],
  retry: ["success", "failed", "cancelled"],
  eligible(task, action) {
    if (action === "cancel")
      return (
        task.capabilities?.cooperativeCancel === true &&
        !task.cancelRequestedAt &&
        new Date(task.leaseUntil) > new Date()
      );
    return typeof task.metadata?.storageVersion === "string" && Boolean(task.metadata.storageVersion);
  },
  async run(req, id, action, task, admitRetry) {
    if (action === "cancel") return require("../systemTasks").requestCancellation(id, "storage.copy");
    await admitRetry();
    const result = await require("../storageManagement").enqueue(req, { version: task.metadata.storageVersion });
    return result.status;
  }
};

const cron = {
  grant: "cron.write",
  id: task => {
    const id = task.metadata?.jobId || task.resourceId;
    return objectId(id) ? String(id) : null;
  },
  cancel: [],
  retry: ["success", "failed", "interrupted", "cancelled"],
  async run(req, id, _action, task, admitRetry) {
    const runId = task.metadata?.runId || task.sourceId;
    if (!uuid(runId)) throw conflict();
    const old = await require("../../models/CronRun")
      .findOne({ job: id, runId, status: { $ne: "running" } })
      .lean();
    const job =
      old &&
      (await require("../../models/CronJob").findOne({
        _id: id,
        task: old.task,
        archivedAt: null,
        _trash: { $exists: false }
      }));
    if (!job) throw conflict();
    await admitRetry();
    return (await require("../cron").enqueue(job, { request: req })).status;
  }
};

const analyticsBackfill = {
  grant: "system.write",
  id: task => String(task._id || task.id || ""),
  cancel: ["running"],
  retry: ["failed", "cancelled", "interrupted", "success"],
  eligible(task, action, user) {
    return (
      permissions.can(user, "analytics.read") &&
      (action === "retry" ||
        (!task.cancelRequestedAt && task.capabilities?.cooperativeCancel && new Date(task.leaseUntil) > new Date()))
    );
  },
  async run(req, id, action, task, admitRetry) {
    if (action === "cancel") return require("../systemTasks").requestCancellation(id, task.kind);
    await admitRetry();
    await require("../analyticsJobs").generate(req.user, "analytics.backfill");
    return "running";
  }
};
function adapter(task) {
  if (task.kind === "analytics.backfill" && task.sourceNamespace === "system-task") return analyticsBackfill;
  if (task.kind === "cron" && (!task.sourceNamespace || task.sourceNamespace === "system-task")) return cron;
  if (task.kind === "cron.run" && task.sourceNamespace === "cron-run") return cron;
  if (task.sourceNamespace === "core-job" && task.kind === coreJob.kind) return coreJob;
  if (task.sourceNamespace === "email" && task.kind === email.kind) return email;
  if (task.sourceNamespace === "mika" && task.kind === "android.mika.run") return mika;
  if (task.sourceNamespace === "android-batch" && task.kind === android.kind) return android;
  if (task.sourceNamespace === "backup-upload" && task.kind === "backup.upload.transfer") return upload;
  if (task.kind === "backup_verify" && (!task.sourceNamespace || task.sourceNamespace === "system-task"))
    return backupVerify;
  if (task.kind === "storage.copy" && task.sourceNamespace === "system-task") return storageCopy;
  return null;
}

function control(task, user) {
  const spec = adapter(task);
  const mayAct = Boolean(spec && access.canAct(user) && permissions.can(user, spec.grant));
  const id = mayAct ? spec.id(task) : null;
  const enabled = Boolean(id && !task._trash && !task.archivedAt && !task.deletedAt);
  const reason = action => {
    if (!spec) return "native_no_adapter";
    if (!mayAct) return "native_source_permission";
    if (!id) return "native_missing_identity";
    if (task._trash || task.archivedAt || task.deletedAt) return "native_hidden_record";
    if (action === "retry" && task.nativeRetryAdmittedAt) return "native_retry_admitted";
    if (!spec[action].length) return "native_no_adapter";
    if (!spec[action].includes(task.status)) return "native_wrong_state";
    return "native_source_guard";
  };
  return {
    cancel:
      enabled &&
      spec.cancel.includes(task.status) &&
      !state.isTerminal(task.status, task.isTerminal) &&
      (!spec.eligible || spec.eligible(task, "cancel", user)),
    retry:
      enabled &&
      !task.nativeRetryAdmittedAt &&
      spec.retry.includes(task.status) &&
      (!spec.eligible || spec.eligible(task, "retry", user)),
    supported: Boolean(spec),
    reasons: { cancel: reason("cancel"), retry: reason("retry") }
  };
}

async function execute(req, task, action, writer, beforeRetry) {
  const spec = adapter(task);
  if (!spec || !access.canAct(req.user) || !permissions.can(req.user, spec.grant))
    throw new AppError(403, "errors.forbidden");
  if (!control(task, req.user)[action]) throw conflict();
  const id = spec.id(task);
  return require("../operationLock").run(
    "task-native-action",
    async guard => {
      const current = await require("../../models/SystemTask")
        .findById(task._id || task.id)
        .select("+_trash")
        .lean();
      if (!access.canReadTask(req.user, current)) throw new AppError(404, "errors.not_found");
      if (adapter(current) !== spec || spec.id(current) !== id || !control(current, req.user)[action]) throw conflict();
      return require("../audit").operation(
        req,
        {
          action: "task_center.native_" + action,
          resource: "system-task",
          target: String(current._id),
          metadata: { provider: current.sourceNamespace || current.kind }
        },
        async () => {
          writer.assertLease();
          guard.assert();
          // Providers that create a new execution keep the original row terminal.
          // Persist admission before dispatch, including when its outcome may be lost.
          const admitRetry = async () => {
            if (beforeRetry) {
              await beforeRetry(current);
              writer.assertLease();
              guard.assert();
            }
            const admitted = await require("../../models/SystemTask").updateOne(
              {
                _id: current._id,
                status: current.status,
                version: current.version ?? null,
                nativeRetryAdmittedAt: null,
                deletedAt: null,
                archivedAt: null,
                _trash: { $exists: false }
              },
              { $set: { nativeRetryAdmittedAt: new Date() } }
            );
            if (!admitted.modifiedCount) throw conflict();
            writer.assertLease();
            guard.assert();
          };
          const status = await spec.run(req, id, action, current, admitRetry);
          return { action, status, nativeAction: true };
        }
      );
    },
    {
      key: "task-native-action:" + (task.sourceNamespace || task.kind) + ":" + id,
      busyMessage: "frontend.task_center_v2.native_state_changed"
    }
  );
}

module.exports = { adapter, control, execute };
