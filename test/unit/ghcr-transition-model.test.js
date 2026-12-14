"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const M = require("../../scripts/ci/ghcr-transition-model.cjs");

const sha = "a".repeat(40);
const digest = "sha256:" + "b".repeat(64);
const oldApp = "sha256:" + "1".repeat(64);
const oldWorker = "sha256:" + "2".repeat(64);
const proof = {
  build_run_id: "11",
  consumer_run_id: "22",
  certificate_run_id: "33",
  admission_run_id: "44",
  admitted: true,
  activation_authorized: false,
  production_activated: false
};
const all = names => Object.fromEntries(names.map(key => [key, true]));
const begin = overrides =>
  M.begin({
    sha,
    digest,
    old_app_id: oldApp,
    old_worker_id: oldWorker,
    nonce: "d".repeat(32),
    proof,
    ...overrides
  });
const blocked = fn => assert.throws(fn, /GHCR_TRANSITION_BLOCKED:/);

test("transition begins blocked to source mode, with retained prior local IDs and exact proof chain", () => {
  const j = begin();
  assert.equal(j.schema_version, 1);
  assert.equal(j.mode, "ghcr_transitioning");
  assert.equal(j.phase, "staged");
  assert.equal(j.activation_complete, false);
  assert.equal(j.old_app_id, oldApp);
  assert.equal(j.old_worker_id, oldWorker);
  assert.equal(j.proof.certificate_run_id, "33");
  assert.equal(j.proof.admission_run_id, "44");
  assert.deepEqual(Object.keys(j.proof).sort(), [
    "admission_run_id",
    "build_run_id",
    "certificate_run_id",
    "consumer_run_id"
  ]);
  blocked(() => M.commit(j, all(M.WITNESSES)));
});

test("wrong exact release, old-image ID, missing or forged admission are always rejected", () => {
  for (const values of [
    { sha: "bad" },
    { digest: "ghcr.io/example-dev/widget:latest" },
    { old_app_id: "quangitpro-app" },
    { old_worker_id: "sha256:bad" },
    { nonce: "not-hex" },
    { proof: { ...proof, activation_authorized: true } },
    { proof: { ...proof, admitted: false } },
    { proof: { ...proof, production_activated: true } },
    { proof: { ...proof, build_run_id: "0" } },
    { proof: { ...proof, consumer_run_id: null } },
    { proof: { ...proof, admission_run_id: undefined } }
  ])
    blocked(() => begin(values));
});

test("candidate cannot become verified until every explicit release witness is true", () => {
  const j = begin();
  const facts = all(M.WITNESSES);
  for (const key of M.WITNESSES) {
    const missing = { ...facts, [key]: false };
    blocked(() => M.ready(j, missing));
    const spoofed = { ...facts, [key]: "true" };
    blocked(() => M.ready(j, spoofed));
  }
  const pending = M.ready(j, facts);
  assert.equal(pending.phase, "candidate_ready");
  blocked(() => M.commit(pending, { ...facts, provider_smoke_passed: false }));
  const marker = M.commit(pending, facts);
  assert.deepEqual(marker, {
    schema_version: 1,
    mode: "ghcr",
    sha,
    digest,
    activation_complete: true
  });
  assert.equal("old_app_id" in marker, false);
  assert.equal("proof" in marker, false);
});

test("failed or partial activation cannot remove mode marker until compatible recovery proved", () => {
  const j = begin();
  const pending = M.markRecoveryRequired(j);
  assert.equal(pending.phase, "recovery_required");
  blocked(() => M.ready(pending, all(M.WITNESSES)));
  for (const key of M.RECOVERY) {
    const fake = { ...all(M.RECOVERY), [key]: false };
    blocked(() => M.releaseToSource(pending, fake));
  }
  assert.equal(M.releaseToSource(pending, all(M.RECOVERY)), null);
});

test("marker persistence fixture blocks source while transitioning, interrupted or recovery_required", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-ghcr-transition-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const marker = path.join(dir, "ghcr-production-mode.json");
  const original = fs.readFileSync(path.join(__dirname, "../../scripts/ci/ghcr-production-mode-guard.sh"), "utf8");
  const script = path.join(dir, "guard.sh");
  fs.writeFileSync(
    script,
    original.replace('state="/www/server/app-update/ghcr-production-mode.json"', 'state="' + marker + '"'),
    { mode: 0o700 }
  );
  const cmd = () => spawnSync("bash", [script, "--source"], { encoding: "utf8" });
  assert.equal(cmd().status, 0);
  for (const content of [
    JSON.stringify(begin()),
    '{"schema_version":1,"mode":"ghcr_transitioning",',
    JSON.stringify(M.markRecoveryRequired(begin())),
    JSON.stringify(M.commit(M.ready(begin(), all(M.WITNESSES)), all(M.WITNESSES)))
  ]) {
    const stage = path.join(dir, "stage.next");
    fs.writeFileSync(stage, content, { mode: 0o600 });
    fs.renameSync(stage, marker);
    assert.notEqual(cmd().status, 0);
  }
  // Deleting marker alone MUST NOT be done by a controller. First validate
  // every old-source rollback and readiness witness under the same lock.
  assert.equal(M.releaseToSource(M.markRecoveryRequired(begin()), all(M.RECOVERY)), null);
  fs.unlinkSync(marker);
  assert.equal(cmd().status, 0);
});

test("model is pure; cannot reach production Docker, credentials, SSH or filesystem", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../scripts/ci/ghcr-transition-model.cjs"), "utf8");
  assert.doesNotMatch(
    src,
    /child_process|process\.env|execSync|spawnSync|docker (?:build|pull|compose)|ssh |fetch\(|readFileSync|writeFileSync|unlinkSync/
  );
  assert.ok(M.WITNESSES.includes("capacity_lease_held"));
  assert.ok(M.WITNESSES.includes("runtime_source_aligned"));
  assert.ok(M.WITNESSES.includes("persistent_compose_installed"));
  assert.ok(M.RECOVERY.includes("old_schema_checksum_compatible"));
  assert.ok(M.RECOVERY.includes("fleet_release_recovered"));
});
