const CronJob = require("../models/CronJob");
const backup = require("./backup");
const backupVerification = require("./backupVerification");
const backupOffsite = require("./backupOffsite");
const config = require("./config");
const logger = require("./logger");
const systemTasks = require("./systemTasks");
const audit = require("./audit");
const eventBus = require("./eventBus");
const AppError = require("./appError");
const { safeBackupId } = require("./backupFormat");

function bounded(value, fallback, min, max) {
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : fallback;
}

function targets() {
  return {
    rpoHours: bounded(config.get("dr_rpo_hours", process.env.DR_RPO_HOURS || 24), 24, 1, 168),
    rtoMinutes: bounded(config.get("dr_rto_minutes", process.env.DR_RTO_MINUTES || 120), 120, 15, 1440)
  };
}

function ageHours(value) {
  const time = new Date(value || 0).getTime();
  return Number.isFinite(time) && time > 0 ? Math.max(0, (Date.now() - time) / 3600000) : null;
}

async function status() {
  const policy = targets();
  const items = await backup.list();
  const latest = items[0] ? await backup.inspect(items[0].id) : null;
  const offsite = backupOffsite.settings();
  const drillJob = await CronJob.findOne({ task: "disaster_recovery_drill" }).lean();
  const latestAge = latest ? ageHours(latest.createdAt) : null;
  const lastDrill = config.get("dr_last_drill", null);
  const lastOffsite = config.get("backup_offsite_last_success", null);

  return {
    checkedAt: new Date().toISOString(),
    targets: policy,
    local: {
      count: items.length,
      latest: latest
        ? {
            id: latest.id,
            createdAt: latest.createdAt,
            ageHours: latestAge,
            restorable: latest.restorable,
            recoveryReady: latest.recoveryReady,
            filesRestorable: latest.filesRestorable,
            sourceRestorable: latest.sourceRestorable,
            application: latest.recovery?.application || null
          }
        : null,
      rpoMet: latestAge !== null && latestAge <= policy.rpoHours && latest?.recoveryReady === true
    },
    offsite: {
      enabled: offsite.enabled,
      configured: Boolean(offsite.bucket && offsite.hasCredentials),
      retentionCount: offsite.retentionCount,
      lastSuccess: lastOffsite,
      ageHours: ageHours(lastOffsite),
      rpoMet: !offsite.enabled || (ageHours(lastOffsite) !== null && ageHours(lastOffsite) <= policy.rpoHours)
    },
    drill: {
      last: lastDrill,
      scheduled: drillJob
        ? {
            enabled: drillJob.enabled,
            nextRunAt: drillJob.nextRunAt,
            lastRunAt: drillJob.lastRunAt,
            lastStatus: drillJob.lastStatus,
            lastMessage: drillJob.lastMessage
          }
        : null
    }
  };
}

async function chooseBackup(source, requestedId) {
  if (source === "offsite") {
    const remote = await backupOffsite.list();
    const item = requestedId ? remote.find(entry => entry.id === requestedId) : remote[0];
    if (!item) throw new AppError(404, "admin.backup_not_found");
    return item.id;
  }

  const items = await backup.list();
  const item = requestedId ? items.find(entry => entry.id === requestedId) : items[0];
  if (!item) throw new AppError(404, "admin.backup_not_found");
  return item.id;
}

async function drill({ source = "local", backupId = "", actor = null, request = null, scheduled = false } = {}) {
  const normalizedSource = source === "offsite" ? "offsite" : "local";
  if (backupId && !safeBackupId(backupId)) throw new AppError(400, "errors.validation");
  const policy = targets();

  return systemTasks.run(
    {
      kind: "disaster_recovery_drill",
      title: "Disaster recovery restore drill",
      actor,
      metadata: { source: normalizedSource, backupId: backupId || "latest", scheduled }
    },
    async task => {
      const started = Date.now();
      let selectedId = backupId;
      try {
        await task.update(10, "Selecting recovery point");
        selectedId = await chooseBackup(normalizedSource, backupId);

        await task.update(25, "Validating manifests and encrypted backup");
        const verification =
          normalizedSource === "offsite"
            ? await backupOffsite.verify(selectedId)
            : await backupVerification.verify(selectedId, { source: "local" });

        await task.update(90, "Checking recovery objectives");
        const durationMs = Date.now() - started;
        const result = {
          status: "success",
          source: normalizedSource,
          backupId: selectedId,
          checkedAt: new Date().toISOString(),
          durationMs,
          rtoMinutes: durationMs / 60000,
          rtoMet: durationMs <= policy.rtoMinutes * 60000,
          targets: policy,
          recoveryReady: verification.recoveryReady === true,
          collections: verification.collections,
          documents: verification.documents,
          sourceArchive: verification.sourceArchive,
          runtimeArchive: verification.runtimeArchive
        };

        if (!result.recoveryReady)
          throw Object.assign(new Error("Backup completed restore verification but is not DR-ready"), {
            code: "DR_BACKUP_NOT_READY"
          });

        await config.set("dr_last_drill", result, "object", "Last disaster recovery drill");
        await audit.record(request, {
          action: "disaster_recovery.drill",
          resource: "backup",
          target: selectedId,
          metadata: {
            status: "success",
            source: normalizedSource,
            durationMs,
            rtoMet: result.rtoMet,
            scheduled
          }
        });
        await eventBus
          .emit(
            "disaster_recovery.drill.completed",
            { backupId: selectedId, source: normalizedSource, durationMs, rtoMet: result.rtoMet },
            {
              source: "disaster-recovery",
              actor,
              resource: { type: "backup", id: selectedId },
              webhooks: false
            }
          )
          .catch(() => {});
        logger.info("disaster_recovery.drill_completed", {
          backupId: selectedId,
          source: normalizedSource,
          durationMs,
          rtoMet: result.rtoMet
        });
        return result;
      } catch (error) {
        const failed = {
          status: "failed",
          source: normalizedSource,
          backupId: selectedId || backupId || "latest",
          checkedAt: new Date().toISOString(),
          durationMs: Date.now() - started,
          targets: policy,
          error: String(error?.message || error || "failed").slice(0, 500)
        };
        await config.set("dr_last_drill", failed, "object", "Last disaster recovery drill").catch(() => {});
        await audit
          .record(request, {
            action: "disaster_recovery.drill",
            resource: "backup",
            target: failed.backupId,
            metadata: { status: "failed", source: normalizedSource, scheduled, error: failed.error }
          })
          .catch(() => {});
        await eventBus
          .emit(
            "disaster_recovery.drill.failed",
            { backupId: failed.backupId, source: normalizedSource, error: failed.error },
            {
              source: "disaster-recovery",
              actor,
              resource: { type: "backup", id: failed.backupId },
              webhooks: false
            }
          )
          .catch(() => {});
        logger.error("disaster_recovery.drill_failed", {
          alert: true,
          backupId: failed.backupId,
          source: normalizedSource,
          error
        });
        throw error;
      }
    }
  );
}

module.exports = { targets, status, drill, chooseBackup, ageHours };
