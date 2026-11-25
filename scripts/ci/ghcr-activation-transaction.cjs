"use strict";

// E3B4B/2D: tested transaction sequencing, NOT a privileged host adapter.
// This module exposes no CLI, no Docker, no SSH and no production I/O.
// All side effects require a separately reviewed, locked, root-owned adapter.
const M = require("./ghcr-transition-model.cjs");

const GiB = 1024 ** 3;
const DISK_BEFORE_BYTES = 12 * GiB; // 8-GiB floor + pull/lease/rollback buffer
const DISK_AFTER_PULL_BYTES = 8 * GiB;
const LEASE_BYTES = 2 * GiB;
const MIN_INODES = 1000;
const SHA = /^[a-f0-9]{40}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;

const METHODS = Object.freeze([
  "withExclusiveLock",
  "verifyExactChain",
  "inspectOldServices",
  "readOnlyPreflight",
  "reserveCapacity",
  "writeTransitionMarker",
  "fleetReleaseBegin",
  "pullVerifiedDigest",
  "measureDockerCapacity",
  "renderAndAuditCandidateCompose",
  "completeAddonPermissions",
  "recreateAppAndWorker",
  "verifyCandidateReady",
  "providerSmoke",
  "auditCandidateMigration",
  "verifyOldImagesRetained",
  "verifyRuntimeSource",
  "fleetReleaseEnd",
  "persistCandidateCompose",
  "writeCandidateJournal",
  "commitActiveMarker",
  "writeRecoveryMarker",
  "stopCandidateWorker",
  "auditOldMigration",
  "restoreOldImagesNoBuild",
  "verifyOldReady",
  "recoverFleetRelease",
  "restoreSourceCompose",
  "clearRecoveredMarker",
  "releaseCapacity"
]);

function block(code) {
  throw new Error("GHCR_TX_BLOCKED:" + code);
}
function strictTrue(x, code) {
  if (x !== true) block(code);
}
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/;
function matches(candidate) {
  if (
    !candidate ||
    typeof candidate.sha !== "string" ||
    !SHA.test(candidate.sha) ||
    typeof candidate.digest !== "string" ||
    !DIGEST.test(candidate.digest)
  )
    block("identity");
  // The image source label is bound to the active repository, supplied by the
  // trusted host adapter so owner transfers do not require code changes.
  const repository = candidate.repository || "";
  if (!REPO.test(repository)) block("repository");
  candidate.repository = repository;
}
function capacity(x, min, code) {
  if (
    !x ||
    !Number.isSafeInteger(x.freeBytes) ||
    !Number.isSafeInteger(x.freeInodes) ||
    x.freeBytes < min ||
    x.freeInodes < MIN_INODES
  )
    block(code);
}
function methods(a) {
  if (!a || typeof a !== "object") block("adapter_missing");
  for (const name of METHODS) if (typeof a[name] !== "function") block("adapter_incomplete_" + name);
}

// A trusted adapter must itself enforce the same exclusive host flock,
// exact GitHub proof and runtime identity; unit fixtures are NOT evidence.
// No caller-provided flags may bypass a missing host witness.
async function run(candidate, a) {
  matches(candidate);
  methods(a);
  return a.withExclusiveLock(async () => {
    let journal,
      old,
      lease,
      markerMayExist = false,
      releaseLease = false;
    const facts = {};
    try {
      const proof = await a.verifyExactChain(candidate);
      if (proof?.sha !== candidate.sha || proof?.digest !== candidate.digest) block("wrong_chain");
      const previous = await a.inspectOldServices();
      old = {
        appId: previous?.appId,
        workerId: previous?.workerId
      };
      strictTrue(previous?.appReady, "old_app_unready");
      strictTrue(previous?.workerReady, "old_worker_unready");
      const readOnly = await a.readOnlyPreflight(candidate, old);
      capacity(readOnly, DISK_BEFORE_BYTES, "insufficient_prepull_capacity");
      strictTrue(readOnly?.planPassed, "data_plane_changed");
      strictTrue(readOnly?.fleetAllowed, "fleet_gate");
      strictTrue(readOnly?.sourceAligned, "source_not_current");
      strictTrue(readOnly?.oldImagesRetained, "old_images_missing");

      journal = M.begin({
        sha: candidate.sha,
        digest: candidate.digest,
        old_app_id: old.appId,
        old_worker_id: old.workerId,
        proof,
        nonce: M.nonce()
      });
      facts.exact_main_certified = true;
      facts.read_only_plan_passed = true;
      facts.old_image_id_retained = true;
      facts.runtime_source_aligned = true;

      lease = await a.reserveCapacity({
        bytes: LEASE_BYTES,
        ttlSeconds: 3600,
        purpose: "deploy"
      });
      if (!lease || !/^[a-f0-9]{32}$/.test(lease.id || "") || lease.held !== true || lease.bytes < LEASE_BYTES)
        block("lease_not_held");
      facts.capacity_lease_held = true;

      // Marker MUST precede the first Fleet mutation or Docker pull.
      // If the atomic write partially succeeded, fail closed and recover.
      markerMayExist = true;
      strictTrue(await a.writeTransitionMarker(journal), "journal_write_failed");

      strictTrue(await a.fleetReleaseBegin(), "fleet_begin_failed");
      facts.fleet_release_started = true;
      const image = await a.pullVerifiedDigest(candidate);
      if (
        !image ||
        !DIGEST.test(image.id || "") ||
        image.revision !== candidate.sha ||
        image.source !== "https://github.com/" + candidate.repository ||
        image.platform !== "linux/amd64"
      )
        block("image_provenance");
      facts.image_provenance_verified = true;
      facts.candidate_image_id_verified = true;
      capacity(await a.measureDockerCapacity(), DISK_AFTER_PULL_BYTES, "postpull_capacity");
      strictTrue(await a.renderAndAuditCandidateCompose(candidate, image.id), "unsafe_compose");
      strictTrue(await a.completeAddonPermissions(), "addon_failed");
      facts.addon_permissions_completed = true;
      strictTrue(await a.recreateAppAndWorker({ imageId: image.id }), "start_failed");
      const ready = await a.verifyCandidateReady();
      for (const key of ["app", "worker", "mongodb", "redis"]) {
        strictTrue(ready?.[key], key + "_unready");
      }
      if (ready.appId !== image.id || ready.workerId !== image.id) block("mixed_image_ids");
      facts.app_health_ready = true;
      facts.worker_health_ready = true;
      facts.mongodb_healthy = true;
      facts.redis_healthy = true;
      strictTrue(await a.providerSmoke(candidate), "provider_smoke_failed");
      facts.provider_smoke_passed = true;
      strictTrue(await a.auditCandidateMigration(), "migration_mismatch");
      facts.migration_history_compatible = true;
      strictTrue(await a.verifyOldImagesRetained(old), "rollback_image_evicted");
      strictTrue(await a.verifyRuntimeSource(candidate), "running_revision_mismatch");
      strictTrue(await a.fleetReleaseEnd(), "fleet_end_failed");
      strictTrue(await a.persistCandidateCompose(), "persistent_compose_failed");
      facts.persistent_compose_installed = true;

      const readyJournal = M.ready(journal, facts);
      strictTrue(await a.writeCandidateJournal(readyJournal), "ready_journal_failed");
      const activeMarker = M.commit(readyJournal, facts);
      strictTrue(await a.commitActiveMarker(activeMarker), "active_marker_failed");
      releaseLease = true;
      return { state: "ghcr", sha: candidate.sha, digest: candidate.digest, production_activated: true };
    } catch (error) {
      // Test-only crash simulation. In actual sudden loss, there is no JS
      // unwind; persisted "transitioning" marker must block source deploy.
      if (error?.code === "SIMULATED_POWER_LOSS") throw error;
      if (markerMayExist) {
        try {
          const recovery = M.markRecoveryRequired(journal);
          strictTrue(await a.writeRecoveryMarker(recovery), "recovery_marker_failed");
          strictTrue(await a.stopCandidateWorker(), "worker_stop_failed");
          // Never restore older app/worker across an incompatible DB schema.
          strictTrue(await a.auditOldMigration(), "old_schema_incompatible");
          const recovered = await a.restoreOldImagesNoBuild(old);
          strictTrue(recovered?.app, "old_app_not_restored");
          strictTrue(recovered?.worker, "old_worker_not_restored");
          const healthy = await a.verifyOldReady(old);
          for (const key of ["app", "worker", "mongodb", "redis"]) {
            strictTrue(healthy?.[key], "restored_" + key + "_unready");
          }
          if (healthy.appId !== old.appId || healthy.workerId !== old.workerId) {
            block("restored_image_id_mismatch");
          }
          strictTrue(await a.recoverFleetRelease(), "fleet_recovery_failed");
          strictTrue(await a.restoreSourceCompose(), "source_compose_not_restored");
          const recoveredFacts = {
            old_schema_checksum_compatible: true,
            old_app_image_restored: true,
            old_worker_image_restored: true,
            old_app_ready: true,
            old_worker_ready: true,
            mongodb_healthy: true,
            redis_healthy: true,
            fleet_release_recovered: true,
            persistent_source_compose_restored: true
          };
          M.releaseToSource(recovery, recoveredFacts);
          strictTrue(await a.clearRecoveredMarker(), "marker_clear_failed");
          releaseLease = true;
        } catch (recoveryError) {
          // Keep root marker AND lease on failed recovery. No source rebuild.
          block("manual_recovery_required");
        }
        block("recovered_old_release");
      }
      releaseLease = Boolean(lease?.held);
      throw error;
    } finally {
      if (releaseLease && lease?.held) {
        strictTrue(await a.releaseCapacity(lease), "lease_release_failed");
      }
    }
  });
}

module.exports = {
  run,
  METHODS,
  DISK_BEFORE_BYTES,
  DISK_AFTER_PULL_BYTES,
  LEASE_BYTES
};
