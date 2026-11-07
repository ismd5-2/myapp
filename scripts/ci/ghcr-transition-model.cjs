"use strict";

// Stage E3B4B/2C: pure, fail-closed release-mode transition model.
//
// NO filesystem, GitHub API, Docker, shell, registry token or Fleet access.
// A later privileged controller must hold the exclusive deploy lock and
// atomically persist a root-owned marker from this model's outputs.
const crypto = require("node:crypto");

const SHA = /^[0-9a-f]{40}$/;
const ID = /^sha256:[0-9a-f]{64}$/;
const RUN = /^[1-9][0-9]{0,18}$/;
const WITNESSES = Object.freeze([
  "exact_main_certified",
  "read_only_plan_passed",
  "capacity_lease_held",
  "fleet_release_started",
  "image_provenance_verified",
  "candidate_image_id_verified",
  "addon_permissions_completed",
  "app_health_ready",
  "worker_health_ready",
  "mongodb_healthy",
  "redis_healthy",
  "provider_smoke_passed",
  "migration_history_compatible",
  "old_image_id_retained",
  "runtime_source_aligned",
  "persistent_compose_installed"
]);
const RECOVERY = Object.freeze([
  "old_schema_checksum_compatible",
  "old_app_image_restored",
  "old_worker_image_restored",
  "old_app_ready",
  "old_worker_ready",
  "mongodb_healthy",
  "redis_healthy",
  "fleet_release_recovered",
  "persistent_source_compose_restored"
]);

function block(code) {
  throw new Error("GHCR_TRANSITION_BLOCKED:" + code);
}
function exact(v, re, code) {
  if (typeof v !== "string" || !re.test(v)) block(code);
  return v;
}
function pinnedProof(proof) {
  if (!proof || typeof proof !== "object" || Array.isArray(proof)) block("proof_missing");
  for (const k of ["build_run_id", "consumer_run_id", "certificate_run_id", "admission_run_id"]) {
    if (!RUN.test(String(proof[k] ?? ""))) block("proof_id_invalid");
  }
  if (proof.admitted !== true || proof.activation_authorized !== false || proof.production_activated !== false) {
    block("proof_semantics_invalid");
  }
  return Object.fromEntries(
    ["build_run_id", "consumer_run_id", "certificate_run_id", "admission_run_id"].map(k => [k, String(proof[k])])
  );
}
function begin({ sha, digest, old_app_id, old_worker_id, proof, nonce }) {
  exact(sha, SHA, "sha_invalid");
  exact(digest, ID, "digest_invalid");
  exact(old_app_id, ID, "old_app_missing");
  exact(old_worker_id, ID, "old_worker_missing");
  exact(nonce, /^[0-9a-f]{32}$/, "nonce_invalid");
  const ids = pinnedProof(proof);
  return Object.freeze({
    schema_version: 1,
    mode: "ghcr_transitioning",
    phase: "staged",
    sha,
    digest,
    old_app_id,
    old_worker_id,
    proof: ids,
    nonce,
    activation_complete: false
  });
}
function validJournal(x, phases = ["staged", "candidate_ready", "recovery_required"]) {
  if (
    !x ||
    typeof x !== "object" ||
    Array.isArray(x) ||
    x.schema_version !== 1 ||
    x.mode !== "ghcr_transitioning" ||
    !phases.includes(x.phase) ||
    x.activation_complete !== false
  )
    block("journal_invalid");
  exact(x.sha, SHA, "journal_sha_invalid");
  exact(x.digest, ID, "journal_digest_invalid");
  exact(x.old_app_id, ID, "journal_old_app_invalid");
  exact(x.old_worker_id, ID, "journal_old_worker_invalid");
  exact(x.nonce, /^[0-9a-f]{32}$/, "journal_nonce_invalid");
  pinnedProof({ ...x.proof, admitted: true, activation_authorized: false, production_activated: false });
  return x;
}
function requireAll(facts, names, code) {
  if (!facts || typeof facts !== "object" || Array.isArray(facts) || names.some(name => facts[name] !== true))
    block(code);
}
function ready(journal, witnesses) {
  const x = validJournal(journal, ["staged"]);
  requireAll(witnesses, WITNESSES, "release_witness_missing");
  return Object.freeze({ ...x, phase: "candidate_ready" });
}
function commit(journal, witnesses) {
  const x = validJournal(journal, ["candidate_ready"]);
  // Reassert every witness from trusted runtime, not the caller's previous state.
  requireAll(witnesses, WITNESSES, "commit_witness_missing");
  return Object.freeze({
    schema_version: 1,
    mode: "ghcr",
    sha: x.sha,
    digest: x.digest,
    activation_complete: true
  });
}
function markRecoveryRequired(journal) {
  const x = validJournal(journal, ["staged", "candidate_ready", "recovery_required"]);
  return Object.freeze({ ...x, phase: "recovery_required" });
}
function releaseToSource(journal, witnesses) {
  validJournal(journal);
  requireAll(witnesses, RECOVERY, "recovery_witness_missing");
  // null signals an atomic marker deletion only AFTER all runtime checks.
  // Caller must hold the SAME exclusive lock from before transition.
  return null;
}
function nonce() {
  return crypto.randomBytes(16).toString("hex");
}
module.exports = {
  WITNESSES,
  RECOVERY,
  begin,
  ready,
  commit,
  markRecoveryRequired,
  releaseToSource,
  nonce
};
