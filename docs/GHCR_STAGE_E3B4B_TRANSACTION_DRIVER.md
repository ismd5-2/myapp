# GHCR Stage E3B4B/2D — Fail-Closed Activation Transaction Contract (Adapter Only)

Tracking [Issue #337](https://github.com/ismd5/myapp/issues/337).

## Current protected baseline (7 Nov 2026)

PR #353 auto-merged as main `babb78f14e85f6ac185fdbb72c3f6bf3951926ca`, after successful Fast CI and VPS3 Full Lab. Post-merge exact-main CI and Lab were subsequently also observed **SUCCESS**; new exact-main Builder was **in progress** at this writing, so do **not** claim new Consumer/Certificate/Admission artifacts have completed. No GHCR production activation.

VPS1 `interdata.1701093923` still has healthy App, VPS Manager, MongoDB and Redis, Fleet `allowed:true`, and HTTP/2 200. The root-owned installed `/www/server/app-update/deploy.sh` was verified to contain the in-lock mode marker gate. Source-built deployment was restored on the recent main commit. Actual Docker filesystem space fell to about **6.44 GiB free**, **below** the E3A mandatory 8-GiB floor. Production GHCR marker is absent. This PR never modifies the host.

## Driver design

New `scripts/ci/ghcr-activation-transaction.cjs` implements a deliberately **dependency-injected**, awaitable transaction sequence with **no command-line entrypoint and no host/Docker/GitHub/SSH access**. It is not a production-capable activator: it requires a future, separately reviewed trusted root-owned adapter implementing 30 explicit operations under the **same** `/tmp/quangit-deploy.lock`. A stub, mock or caller-provided proof is NOT release authorization.

The driver requires:

- Exact SHA/digest plus **live verified** Builder/Consumer/Certificate/Admission identities. The adapter must independently validate GitHub API/certificate provenance, not accept an arbitrary downloaded admission JSON.
- Exclusive production deploy lock before all host checks or mutations, real old App and VPS Manager image IDs, live Fleet allowed gate, source/runtime ancestry/alignment and strict three-way Compose data-plane plan.
- **Conservative pre-pull disk budget of 12 GiB free** plus at least 1,000 inodes, then a held **2-GiB host capacity lease** before writing a root-owned `ghcr_transitioning` marker. The 12-GiB requirement includes the old 8-GiB E3A floor plus a candidate-image/lease buffer; a successful 8-GiB E3A read-only check alone is not an activation permit. After pulling an exact immutable, source-revision/architecture-verified image, require **at least 8 GiB still free** before candidate mutation. These are intentionally stricter transaction gates, and can be revisited only with measured image size and preserved safety equivalent.
- Marker/journal persisted **before** Fleet release begin, private registry pull or container mutation. Then verified image ID, no-build Compose, addon-permission completion, App + VPS Manager readiness and their actual image IDs, MongoDB/Redis, provider smoke, migration compatibility, exact runtime source alignment, Fleet end and persistent Compose **before** promoting the marker to `ghcr; activation_complete:true`.
- On failure after marker establishment: persist `recovery_required` first, stop candidate worker, **validate old migration checksums before any old image restart**, restore old App and worker **without building** and verify their real image IDs/readiness, Mongo/Redis, Fleet and source Compose. Only then clear the marker. A missing witness or incompatible schema leaves marker present and preserves the lease for operator recovery. The driver never auto-downgrades MongoDB.
- Simulated sudden power loss intentionally leaves the transition marker and lease in place; the separately required root recovery daemon will have to reconcile them on boot.

**No usable production adapter or activation workflow is included.** The existing protected `deploy.sh` and `docker-compose.yml` are unchanged. The new transaction module is classified CI-only to avoid unnecessary source rebuilds.

## Lab evidence

On `quangpro`, **21/21** combined transaction/transition-model/marker and actual Docker Compose tests PASS. The new eight adapter fault-injection cases cover ordering, wrong proof, low disk before/after pull, missing lease or API adapter, bad VPS Manager health, old-schema incompatibility, failed Fleet/source Compose recovery and simulated process crash. The resulting state retains the marker and lease on incomplete recovery. Bash/Node syntax and Prettier PASS.

An additional **real PHP host capacity-agent test** was performed on `quangpro` using the existing `scripts/admin-operations-agent.php`, with both `AO_STATE_DIR` and `AO_CONFIG_FILE` redirected to an isolated private temporary directory. It reserved **2,147,483,648 bytes (2 GiB)** with purpose `deploy`, verified same-owner/idempotent reservation and cross-owner rejection, then released it successfully. Output `E3B4B_REAL_PHP_2GIB_LEASE_LAB_PASS`. The temporary state was removed, and no real host capacity lease or production state changed.

The previous PR #353 already passed an actual **isolated real Docker** App+VPS Manager different-digest cutover, incompatible schema injection, broken worker and no-build local image-ID restoration with private MongoDB/Redis and crash-safe lab marker, exit code 0. PR #354 extends **transaction sequencing tests** but does not falsely claim to have executed new production adapter code against production.

## Remaining before enabling automatic GHCR on VPS1

1. Wait for this PR's exact-head Fast CI and Full VPS3 Lab before automated merge. After merge, independently reverify the **new** main's GHCR Builder, Consumer, Certificate and Admission, never inherit previous SHA's proofs.
2. Implement and separately review the **root-owned host adapter** matching all 30 methods and exact GitHub-run evidence, with secure short-lived read-scoped GHCR credentials supplied over a permitted authenticated channel. Keep secrets out of argv, logs and persistent Docker auth. The adapter must hold the **same exclusive lock** across marker write, capacity/Fleet/registry/Compose and rollback.
3. Implement durable private journal + systemd boot reconciliation with crash, SIGKILL, reboot, expired capacity lease and Fleet recovery tests; avoid automatically clearing the marker or releasing a lease when database schema compatibility is unknown.
4. Test all real adapter operations on isolated `quangpro`, including candidate permission job, code-editor baseline, Fleet begin/end, provider smoke, image provenance, auth refusal, disk and migration failure. Validate actual Docker image-ID rollback, source/deploy-mode interlock and persisted Compose across reboot.
5. Restore **sustained** safe free disk on VPS1 (prefer provider block-volume expansion to around 50 GiB or migrate production). Current <8 GiB fails E3A; even exactly 8 GiB would fail this transaction's **12-GiB** stronger pre-pull capacity gate. Do not delete current or rollback images or backups just to pass. Only after full credentials, capacity, runtime and recovery gates may the production GHCR activator be connected to automated delivery.

**No production GHCR pull, deploy, Fleet mutation, MongoDB write, backup deletion or runtime mode activation is introduced by this PR.**
