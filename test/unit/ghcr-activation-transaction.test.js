"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const tx = require("../../scripts/ci/ghcr-activation-transaction.cjs");

const sha = "a".repeat(40);
const digest = "sha256:" + "b".repeat(64);
const oldId = "sha256:" + "1".repeat(64);
const newId = "sha256:" + "2".repeat(64);
const release = { sha, digest, repository: "isbase64/myapp" };
const validProof = {
  sha,
  digest,
  build_run_id: "111",
  consumer_run_id: "222",
  certificate_run_id: "333",
  admission_run_id: "444",
  admitted: true,
  activation_authorized: false,
  production_activated: false
};
const GiB = 1024 ** 3;

function harness(opts = {}) {
  const events = [];
  const state = { marker: null, lease: false, locked: false, appImage: oldId, workerImage: oldId };
  function step(name, result) {
    return async (...args) => {
      events.push(name);
      if (opts.powerLossAt === name) {
        const err = new Error("power-loss-fixture");
        err.code = "SIMULATED_POWER_LOSS";
        throw err;
      }
      if (opts.rejectAt === name) throw Error("injected_" + name);
      if (opts.falseAt === name) return false;
      return typeof result === "function" ? result(...args) : result;
    };
  }
  const adapter = {
    withExclusiveLock: async callback => {
      if (state.locked) throw Error("concurrent_exclusive_lock");
      state.locked = true;
      events.push("lock");
      try {
        return await callback();
      } finally {
        state.locked = false;
        events.push("unlock");
      }
    },
    verifyExactChain: step("verifyExactChain", () => opts.proof || validProof),
    inspectOldServices: step("inspectOldServices", {
      appId: oldId,
      workerId: oldId,
      appReady: true,
      workerReady: true
    }),
    readOnlyPreflight: step("readOnlyPreflight", {
      freeBytes: opts.freeBefore ?? 14 * GiB,
      freeInodes: 25000,
      planPassed: true,
      fleetAllowed: true,
      sourceAligned: true,
      oldImagesRetained: true
    }),
    reserveCapacity: step("reserveCapacity", input => {
      assert.equal(input.bytes, 2 * GiB);
      state.lease = true;
      return { id: "c".repeat(32), bytes: 2 * GiB, held: true };
    }),
    writeTransitionMarker: step("writeTransitionMarker", j => {
      state.marker = j;
      return true;
    }),
    fleetReleaseBegin: step("fleetReleaseBegin", true),
    pullVerifiedDigest: step("pullVerifiedDigest", {
      id: newId,
      revision: sha,
      source: "https://github.com/isbase64/myapp",
      platform: "linux/amd64"
    }),
    measureDockerCapacity: step("measureDockerCapacity", {
      freeBytes: opts.freeAfter ?? 9 * GiB,
      freeInodes: 10000
    }),
    renderAndAuditCandidateCompose: step("renderAndAuditCandidateCompose", true),
    completeAddonPermissions: step("completeAddonPermissions", true),
    recreateAppAndWorker: step("recreateAppAndWorker", () => {
      state.appImage = newId;
      state.workerImage = newId;
      return true;
    }),
    verifyCandidateReady: step("verifyCandidateReady", {
      app: true,
      worker: true,
      mongodb: true,
      redis: true,
      appId: newId,
      workerId: newId
    }),
    providerSmoke: step("providerSmoke", true),
    auditCandidateMigration: step("auditCandidateMigration", true),
    verifyOldImagesRetained: step("verifyOldImagesRetained", true),
    verifyRuntimeSource: step("verifyRuntimeSource", true),
    fleetReleaseEnd: step("fleetReleaseEnd", true),
    persistCandidateCompose: step("persistCandidateCompose", true),
    writeCandidateJournal: step("writeCandidateJournal", true),
    commitActiveMarker: step("commitActiveMarker", marker => {
      state.marker = marker;
      return true;
    }),
    writeRecoveryMarker: step("writeRecoveryMarker", marker => {
      state.marker = marker;
      return true;
    }),
    stopCandidateWorker: step("stopCandidateWorker", true),
    auditOldMigration: step("auditOldMigration", true),
    restoreOldImagesNoBuild: step("restoreOldImagesNoBuild", () => {
      state.appImage = oldId;
      state.workerImage = oldId;
      return { app: true, worker: true };
    }),
    verifyOldReady: step("verifyOldReady", {
      app: true,
      worker: true,
      mongodb: true,
      redis: true,
      appId: oldId,
      workerId: oldId
    }),
    recoverFleetRelease: step("recoverFleetRelease", true),
    restoreSourceCompose: step("restoreSourceCompose", true),
    clearRecoveredMarker: step("clearRecoveredMarker", () => {
      state.marker = null;
      return true;
    }),
    releaseCapacity: step("releaseCapacity", () => {
      state.lease = false;
      return true;
    })
  };
  return { adapter, events, state };
}

const index = (events, item) => {
  const x = events.indexOf(item);
  assert.ok(x >= 0, "missing required event " + item);
  return x;
};

test("verified release: lease and marker precede pull, health/Fleet precede active marker", async () => {
  const f = harness();
  const outcome = await tx.run(release, f.adapter);
  assert.deepEqual(outcome, { state: "ghcr", sha, digest, production_activated: true });
  assert.equal(f.state.marker.mode, "ghcr");
  assert.equal(f.state.marker.activation_complete, true);
  assert.equal(f.state.lease, false);
  assert.equal(f.state.appImage, newId);
  assert.ok(index(f.events, "lock") < index(f.events, "verifyExactChain"));
  assert.ok(index(f.events, "reserveCapacity") < index(f.events, "writeTransitionMarker"));
  assert.ok(index(f.events, "writeTransitionMarker") < index(f.events, "fleetReleaseBegin"));
  assert.ok(index(f.events, "writeTransitionMarker") < index(f.events, "pullVerifiedDigest"));
  assert.ok(index(f.events, "fleetReleaseEnd") < index(f.events, "commitActiveMarker"));
  assert.ok(index(f.events, "persistCandidateCompose") < index(f.events, "commitActiveMarker"));
  assert.ok(index(f.events, "commitActiveMarker") < index(f.events, "releaseCapacity"));
  assert.equal(f.events.at(-1), "unlock");
});

test("wrong proof, insufficient 12-GiB pre-pull or missing adapter fail before marker", async () => {
  for (const variant of [
    { proof: { ...validProof, sha: "f".repeat(40) } },
    { proof: { ...validProof, activation_authorized: true } },
    { freeBefore: 8 * GiB },
    { freeBefore: 11 * GiB }
  ]) {
    const f = harness(variant);
    await assert.rejects(tx.run(release, f.adapter));
    assert.equal(f.state.marker, null);
    assert.equal(f.state.lease, false);
    assert.equal(f.events.includes("pullVerifiedDigest"), false);
  }
  const missing = harness();
  delete missing.adapter.withExclusiveLock;
  await assert.rejects(tx.run(release, missing.adapter), /GHCR_TX_BLOCKED:adapter_incomplete_withExclusiveLock/);
});

test("post-pull capacity below 8 GiB blocks, schema-safe recovery restores old images", async () => {
  const f = harness({ freeAfter: 7 * GiB });
  await assert.rejects(tx.run(release, f.adapter), /GHCR_TX_BLOCKED:recovered_old_release/);
  assert.equal(f.state.marker, null);
  assert.equal(f.state.lease, false);
  assert.equal(f.state.appImage, oldId);
  assert.ok(index(f.events, "measureDockerCapacity") < index(f.events, "auditOldMigration"));
  assert.equal(f.events.includes("recreateAppAndWorker"), false);
});

test("broken candidate VPS Manager triggers worker stop, old checksum audit and no-build restore", async () => {
  const f = harness({ falseAt: "verifyCandidateReady" });
  await assert.rejects(tx.run(release, f.adapter), /GHCR_TX_BLOCKED:recovered_old_release/);
  assert.equal(f.state.marker, null);
  assert.equal(f.state.appImage, oldId);
  assert.equal(f.state.workerImage, oldId);
  assert.ok(index(f.events, "stopCandidateWorker") < index(f.events, "auditOldMigration"));
  assert.ok(index(f.events, "auditOldMigration") < index(f.events, "restoreOldImagesNoBuild"));
  assert.ok(index(f.events, "verifyOldReady") < index(f.events, "clearRecoveredMarker"));
  assert.ok(index(f.events, "clearRecoveredMarker") < index(f.events, "releaseCapacity"));
});

test("incompatible old schema retains recovery_required marker AND lease; no auto downgrade", async () => {
  const f = harness({ falseAt: "auditOldMigration", freeAfter: 7 * GiB });
  await assert.rejects(tx.run(release, f.adapter), /GHCR_TX_BLOCKED:manual_recovery_required/);
  assert.equal(f.state.marker.mode, "ghcr_transitioning");
  assert.equal(f.state.marker.phase, "recovery_required");
  assert.equal(f.state.lease, true);
  assert.equal(f.events.includes("restoreOldImagesNoBuild"), false);
  assert.equal(f.events.includes("clearRecoveredMarker"), false);
  assert.equal(f.events.includes("releaseCapacity"), false);
});

test("failed Fleet recovery and failed old-App readiness never remove marker", async () => {
  for (const step of ["recoverFleetRelease", "verifyOldReady", "restoreSourceCompose"]) {
    const f = harness({ falseAt: step, rejectAt: undefined, freeAfter: 7 * GiB });
    await assert.rejects(tx.run(release, f.adapter), /GHCR_TX_BLOCKED:manual_recovery_required/);
    assert.equal(f.state.marker.phase, "recovery_required", step);
    assert.equal(f.state.lease, true, step);
    assert.equal(f.events.includes("clearRecoveredMarker"), false, step);
  }
});

test("simulated power loss after marker write leaves marker staged and lease held", async () => {
  const f = harness({ powerLossAt: "fleetReleaseBegin" });
  await assert.rejects(tx.run(release, f.adapter), /power-loss-fixture/);
  assert.equal(f.state.marker.phase, "staged");
  assert.equal(f.state.lease, true);
  assert.equal(f.events.includes("clearRecoveredMarker"), false);
  assert.equal(f.events.at(-1), "unlock");
});

test("transaction module has no privileged host adapter, CLI, secrets or Docker side effects", () => {
  const s = fs.readFileSync(path.join(__dirname, "../../scripts/ci/ghcr-activation-transaction.cjs"), "utf8");
  assert.doesNotMatch(
    s,
    /child_process|process\.env|execSync|spawnSync|readFileSync|writeFileSync|docker (?:pull|build|compose)|ssh |SERVER_SSH_KEY|gh auth/
  );
  assert.equal(tx.DISK_BEFORE_BYTES, 12 * GiB);
  assert.equal(tx.DISK_AFTER_PULL_BYTES, 8 * GiB);
  assert.equal(tx.LEASE_BYTES, 2 * GiB);
  assert.ok(tx.METHODS.includes("withExclusiveLock"));
  assert.ok(tx.METHODS.includes("auditOldMigration"));
  assert.ok(tx.METHODS.includes("verifyExactChain"));
});

test("lease denial, Fleet gate and forged registry image fail closed without activating", async () => {
  for (const options of [{ falseAt: "reserveCapacity" }, { falseAt: "readOnlyPreflight" }]) {
    const f = harness(options);
    await assert.rejects(tx.run(release, f.adapter));
    assert.equal(f.state.marker, null);
    assert.equal(f.events.includes("pullVerifiedDigest"), false);
  }
  const badImage = harness({ falseAt: "pullVerifiedDigest" });
  await assert.rejects(tx.run(release, badImage.adapter), /GHCR_TX_BLOCKED:recovered_old_release/);
  assert.equal(badImage.state.marker, null);
  assert.equal(badImage.state.lease, false);
});

test("transaction helper is CI-only; cannot be invoked by current production GitHub deploy", () => {
  const workflow = fs.readFileSync(path.join(__dirname, "../../.github/workflows/deploy.yml"), "utf8");
  const production = fs.readFileSync(path.join(__dirname, "../../deploy.sh"), "utf8");
  assert.doesNotMatch(
    workflow,
    /bash scripts\/ci\/ghcr-activation-transaction\.cjs|node scripts\/ci\/ghcr-activation-transaction\.cjs/
  );
  assert.doesNotMatch(production, /ghcr-activation-transaction\.cjs/);
  const classifier = workflow.match(/grep -Ev '([^']+)' \|\| true/);
  assert.ok(classifier);
  const pattern = new RegExp(classifier[1]);
  assert.equal(pattern.test("scripts/ci/ghcr-activation-transaction.cjs"), true);
  assert.equal(pattern.test("deploy.sh"), false);
});
