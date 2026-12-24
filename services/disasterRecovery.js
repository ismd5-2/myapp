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
const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const evidence = require("./recoveryEvidence");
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
  return Number.isFinite(time) && time > 0 ? (Date.now() - time) / 3600000 : null;
}

function fresh(value, hours) {
  const age = ageHours(value);
  return age !== null && age >= 0 && age <= hours;
}

function matchesDrill(point, drill, source, digest) {
  return Boolean(
    point?.recoveryReady &&
    drill?.evidenceVersion === 2 &&
    drill.status === "success" &&
    drill.source === source &&
    drill.backupId === point.id &&
    drill.recoveryDigest === digest &&
    drill.scope === "isolated-data-files-credentials" &&
    drill.rtoMet === true &&
    fresh(drill.checkedAt, 168)
  );
}

async function resources(
  sizeBytes = 0,
  { info, verification, scope = "full", components = null, snapshot = null, snapshotAlreadyFrozen = false } = {}
) {
  const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
  if (!nonnegative(sizeBytes)) throw new Error("backup_capacity_unknown");
  const selected =
    scope === "full"
      ? new Set(["code", "database", "runtime-files"])
      : scope === "custom"
        ? new Set(components || [])
        : new Set([scope]);
  if (!selected.size || [...selected].some(value => !["code", "database", "runtime-files"].includes(value)))
    throw new Error("backup_capacity_scope_invalid");
  const stat = await fs.statfs(backup.BACKUP_ROOT);
  const freeBytes = Number(stat.bavail) * Number(stat.bsize);
  const policy = require("./backupUploadPolicy").policy();
  const reservedBytes = await require("./backupTransfer").reservedBytes();
  if (![freeBytes, reservedBytes].every(nonnegative)) throw new Error("backup_capacity_unknown");
  let requiredBytes = Math.max(512 * 1024 * 1024, sizeBytes * 10);
  let basis = "legacy_compressed_estimate",
    phases = null;
  const sourceBytes = verification?.sourceArchive?.expandedTarBytes;
  const runtimeBytes = verification?.runtimeArchive?.expandedTarBytes;
  const databaseInputBytes = snapshot
    ? snapshot.databaseBytes
    : Array.isArray(info?.collections) && info.collections.every(row => nonnegative(row.bytes))
      ? info.collections.reduce((sum, row) => sum + row.bytes, 0)
      : null;
  if (
    info &&
    nonnegative(databaseInputBytes) &&
    (!selected.has("code") || nonnegative(sourceBytes)) &&
    (!selected.has("runtime-files") || nonnegative(runtimeBytes))
  ) {
    const current = await backup.recoveryFootprint();
    phases = {
      // These private copies may share the backup filesystem. Count them here
      // conservatively; the app cannot inspect the host's independent filesystem.
      snapshotBytes: snapshotAlreadyFrozen ? 0 : sizeBytes,
      checkpointBytes: current.checkpointBytes,
      checkpointSnapshotBytes: current.checkpointBytes,
      // A pruned image may need source extraction, a Git archive and build context.
      sourceStageBytes: selected.has("code") ? sourceBytes * 3 : 0,
      runtimeStageAndCopyBytes: selected.has("runtime-files") ? runtimeBytes * 2 : 0,
      // Isolated verification imports the database even for code/files-only.
      databaseBytes: databaseInputBytes * 2
    };
    if (!Object.values(phases).every(nonnegative)) throw new Error("backup_capacity_unknown");
    requiredBytes = Object.values(phases).reduce((n, bytes) => n + bytes, 0);
    basis = "measured_archives_estimated_checkpoint";
  }
  if (!nonnegative(requiredBytes)) throw new Error("backup_capacity_unknown");
  const availableBytes = Math.max(0, freeBytes - policy.reserveBytes - reservedBytes);
  const freeMemoryBytes = os.freemem();
  return {
    freeBytes,
    availableBytes,
    reservedBytes,
    reserveBytes: policy.reserveBytes,
    requiredBytes,
    basis,
    phases,
    // Snapshot, Docker build, runtime and database paths may be on different
    // mounts. A preview cannot establish their actual host capacity.
    hostCapacity: "unverified",
    freeMemoryBytes,
    sufficient: availableBytes >= requiredBytes && freeMemoryBytes >= 128 * 1024 * 1024
  };
}

function validRemoteDrill(drill) {
  return !!(
    drill?.success &&
    drill.evidenceVersion === 2 &&
    drill.status === "success" &&
    drill.source === "offsite" &&
    drill.recoveryReady &&
    drill.scope === "isolated-data-files-credentials" &&
    fresh(drill.checkedAt, 168)
  );
}
async function status({ readOnly = false } = {}) {
  const policy = targets();
  const { items, total } = await backup.page({ limit: 1, offset: 0, readOnly });
  const latest = items[0] ? await backup.inspect(items[0].id) : null;
  const offsite = backupOffsite.settings();
  const jobs = await CronJob.find({ task: { $in: ["backup", "backup_cleanup", "disaster_recovery_drill"] } })
    .select("name task enabled schedule cleanup nextRunAt lastRunAt lastStatus lastMessage")
    .lean();
  const drillJob = jobs.find(job => job.task === "disaster_recovery_drill");
  const lastDrill = config.get("dr_last_drill", null);
  const localDrill = config.get("dr_last_local_drill", null);
  const offsiteDrill = config.get("dr_last_offsite_drill", null);
  const digest = latest?.recoveryReady
    ? await backup.checksumFile(path.join(backup.BACKUP_ROOT, latest.id, "recovery.json"))
    : null;
  const localVerified = matchesDrill(latest, localDrill, "local", digest);
  let remoteInventory = null,
    remoteError = null;
  if (offsite.enabled && offsite.bucket && offsite.hasCredentials) {
    try {
      remoteInventory = await backupOffsite.list();
    } catch {
      remoteError = "inventory_unavailable";
    }
  }
  const remote = remoteInventory?.[0];
  const remoteVerified = validRemoteDrill(offsiteDrill) && evidence.matchesObject(remote, offsiteDrill, offsite);
  const acceptance = await evidence.current(remoteVerified ? offsiteDrill : null, policy);
  const latestRemote = remote ? { id: remote.id, bytes: remote.bytes, at: remote.at } : null;
  const offsiteRpoMet = remoteVerified && fresh(offsiteDrill.recoveryCreatedAt, policy.rpoHours);
  const capacity = await resources(items[0]?.sizeBytes).catch(() => ({ sufficient: false, error: "unknown" }));
  const localRpoMet = latest?.recoveryReady === true && fresh(latest.createdAt, policy.rpoHours);
  const blockers = [];
  if (!localRpoMet) blockers.push("local_recovery_point_missing_or_stale");
  if (!localVerified) blockers.push("latest_local_point_not_drilled");
  if (!offsite.enabled || !offsite.bucket || !offsite.hasCredentials) blockers.push("offsite_not_configured");
  else if (!offsiteRpoMet) blockers.push("offsite_recovery_point_not_verified_or_stale");
  if (!capacity.sufficient) blockers.push("insufficient_capacity");
  if (!acceptance) blockers.push("external_key_escrow_unverified", "full_service_rto_not_measured");
  else {
    if (!acceptance.rpoMet) blockers.push("incident_rpo_exceeded");
    if (!acceptance.rtoMet) blockers.push("full_service_rto_exceeded");
    if (acceptance.environment !== "production") blockers.push("lab_evidence_only");
  }
  return {
    checkedAt: new Date().toISOString(),
    targets: policy,
    local: {
      count: total,
      latest: latest
        ? {
            id: latest.id,
            createdAt: latest.createdAt,
            ageHours: ageHours(latest.createdAt),
            restorable: latest.restorable,
            recoveryReady: latest.recoveryReady,
            filesRestorable: latest.filesRestorable,
            sourceRestorable: latest.sourceRestorable,
            application: latest.recovery?.application || null,
            runtimePaths: latest.recovery?.runtimePaths || []
          }
        : null,
      rpoMet: localRpoMet,
      verified: localVerified,
      verifiedRpoMet: localRpoMet && localVerified,
      evidence: localDrill
    },
    offsite: {
      enabled: offsite.enabled,
      configured: Boolean(offsite.bucket && offsite.hasCredentials),
      retentionCount: offsite.retentionCount,
      lastSuccess: config.get("backup_offsite_last_success", null),
      latest: latestRemote,
      count: remoteInventory?.length ?? null,
      error: remoteError,
      state:
        !offsite.enabled || !offsite.bucket || !offsite.hasCredentials
          ? "blocked"
          : remoteVerified
            ? "verified"
            : "unknown",
      ageHours: remoteVerified ? ageHours(offsiteDrill.recoveryCreatedAt) : null,
      rpoMet: offsiteRpoMet,
      evidence: offsiteDrill
    },
    escrow: {
      state: acceptance?.environment === "production" ? "verified" : acceptance ? "lab" : "unknown",
      externallyVerified: acceptance?.environment === "production",
      requiredKeys: ["JWT_SECRET", "TOTP_ENCRYPTION_KEY", "BACKUP_ENCRYPTION_KEY (if separate)"],
      note: "Local key availability/decryptability does not prove external escrow."
    },
    operations: {
      state: blockers.length ? "blocked" : "ready",
      blockers,
      acceptance,
      schedules: jobs,
      retentionCount: Number(process.env.BACKUP_RETENTION_COUNT || 14),
      resources: capacity,
      serviceRto: acceptance
        ? {
            state: acceptance.environment === "production" ? "measured" : "lab",
            minutes: acceptance.fullServiceRtoMs / 60000,
            met: acceptance.rtoMet
          }
        : { state: "unknown", minutes: null },
      scheduledDrillEligible: localRpoMet && capacity.sufficient
    },
    drill: {
      last: lastDrill,
      scheduled: drillJob || null,
      rtoScope: "isolated verification; excludes VPS provisioning, build, startup and login"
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

// Read the current inventory on every retry. Never label the remote object as
// verified from a local restore (or vice versa), even if both IDs match.
async function automaticDrill(assertLease) {
  const report = await status();
  assertLease();
  const sources = report.offsite.enabled ? ["offsite", "local"] : ["local"];
  const results = {};
  let failure;
  for (const source of sources) {
    assertLease();
    const point = report[source];
    if (source === "local" ? point.verifiedRpoMet : point.rpoMet) {
      results[source] = { status: "already_verified", backupId: point.latest.id };
      continue;
    }
    try {
      const result = await drill({ source, scheduled: true, assertLease, report });
      results[source] = { status: result.status, backupId: result.backupId, checkedAt: result.checkedAt };
    } catch (error) {
      assertLease();
      failure ??= error;
    }
  }
  if (failure) throw failure;
  return results;
}

async function drill({
  source = "local",
  backupId = "",
  actor = null,
  request = null,
  scheduled = false,
  assertLease = () => {},
  report = null
} = {}) {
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
      const guard = () => {
        assertLease();
        task.assertLease();
      };
      let selectedId = backupId;
      try {
        await task.update(10, "Selecting recovery point");
        guard();
        if (scheduled) {
          const current = report || (await status());
          if (!current.operations.scheduledDrillEligible)
            throw new Error("Scheduled recovery drill blocked: recovery point or resource budget");
          if (normalizedSource === "offsite" && (!current.offsite.enabled || !current.offsite.configured))
            throw new Error("Scheduled recovery drill blocked: offsite configuration");
          selectedId = current[normalizedSource].latest?.id;
          if (!selectedId || (backupId && backupId !== selectedId)) throw new AppError(404, "admin.backup_not_found");
        } else selectedId = await chooseBackup(normalizedSource, backupId);

        await task.update(25, "Validating manifests and encrypted backup");
        guard();
        const verification =
          normalizedSource === "offsite"
            ? await backupOffsite.verify(selectedId, { assertLease: guard })
            : await backupVerification.verify(selectedId, { source: "local", assertLease: guard });

        guard();
        await task.update(90, "Checking recovery objectives");
        const durationMs = Date.now() - started;
        const result = {
          ...verification,
          evidenceVersion: 2,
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

        if (scheduled && !fresh(result.recoveryCreatedAt, policy.rpoHours))
          throw new Error("Scheduled recovery point outside RPO");
        if (scheduled && normalizedSource === "offsite" && !(await backupOffsite.currentVerification(verification)))
          throw new Error("Offsite recovery evidence unavailable");
        guard();
        await config.setMany([
          { key: "dr_last_drill", value: result, type: "object", description: "Last disaster recovery drill" },
          {
            key: "dr_last_" + normalizedSource + "_drill",
            value: result,
            type: "object",
            description: "Verified recovery point"
          }
        ]);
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
        require("./realtime").emitLocalPermission("backups.read", "backup:changed", {});
        logger.info("disaster_recovery.drill_completed", {
          backupId: selectedId,
          source: normalizedSource,
          durationMs,
          rtoMet: result.rtoMet
        });
        return result;
      } catch (error) {
        // A replaced worker must not invalidate the successor's evidence.
        guard();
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
        await config
          .set("dr_last_" + normalizedSource + "_drill", failed, "object", "Failed recovery point")
          .catch(() => {});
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

module.exports = {
  automaticDrill,
  targets,
  status,
  validRemoteDrill,
  drill,
  chooseBackup,
  ageHours,
  fresh,
  matchesDrill,
  resources
};
