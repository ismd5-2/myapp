# GHCR Stage E3B4B/2C — Fail-Closed Mode Journal + Real Docker Fault Lab

Tracking: [Issue #337](https://github.com/ismd5/myapp/issues/337).

## Baseline (7 November 2026)

PR #352 merged as exact main `6a204aa0a300935c694afb286788cbf0982087e5`. Exact-main CI, VPS3 full lab, GHCR Builder `42385565642`, Independent Consumer `42386733695`, read-only Production Certificate `42386771919` and no-deployment Admission `42386803231` all returned **SUCCESS**. The builder's immutable release artifact `13579966283` contains digest `sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9`.

VPS1 `interdata.1701093923` was confirmed at exactly that checked-out Git commit, with installed root-owned `/www/server/app-update/deploy.sh` checksum matching the checkout, **including the GHCR marker check inside the exclusive lock**. Website `https://quangit.pro` HTTP/2 200, Fleet `allowed:true`, App/VPS Manager/MongoDB/Redis healthy, and GHCR marker ABSENT. A recent automatic **source-build** deployment consumed additional storage: Docker filesystem now ~**6.45 GiB free** (specific verified `df -Pk`: **6,755,904 KiB**), **below the E3A minimum 8 GiB**. Running actual E3A with the exact main SHA and certified digest explicitly returned `GHCR E3 preflight BLOCKED: Insufficient rollback/capacity-lease headroom`, proving the gate fails closed without modifying the host.

Read-only `docker system df` showed approximately 1.58 GB of unused image content (potentially an earlier source release/rollback) and ~123 MB build cache. None was removed: production rollback resources, backups, MongoDB and Redis are preserved. The provider disk should be expanded (e.g., 30→50 GB) or production moved to a host with a sufficient sustained buffer. **One-time 8-GiB free is not a durable permission to pull a new image.**

## Safety boundary this PR adds

`scripts/ci/ghcr-transition-model.cjs` is a **pure** JavaScript state model. It does not read/write the host filesystem, call GitHub, use Docker, SSH or Fleet, access credentials or deploy. It rejects malformed SHA/digest, local previous App/worker image IDs, missing or invalid Builder/Consumer/Certificate/Admission run IDs and admission artifacts that claim `activation_authorized:true` or `production_activated:true`.

The model requires three explicit phases:

1. **`ghcr_transitioning` / staged** — captures exact candidate SHA/digest, retained old App and VPS Manager Docker image IDs, a nonsecret transaction nonce, and the four trusted proof IDs. A protective marker **must already be present** before any candidate image/service mutation, so direct source deployment always fails closed. Staged is **not active**.
2. **Candidate verified → `mode:ghcr, activation_complete:true`** — commit is valid only after every fresh release witness has been checked: exact hosted main certificate, E3A/E3B4A production Compose plan, 2-GiB capacity lease, Fleet release begin, image provenance, candidate actual image ID, addon-permission completion, App/worker health, Mongo/Redis, provider smoke, compatible migration history, retained old image, source/runtime alignment and persistent Compose state. A missing or nonboolean witness blocks.
3. **`recovery_required` → source** — a candidate/worker failure does not simply remove the marker. The marker remains present and blocks both unsafe old-source deployment and false GHCR commit until old schema **checksum compatibility**, actual old App/worker image restoration and readiness, database health, Fleet release recovery and restoration of persistent Compose are proven under the same exclusive lock. Only then may a later trusted controller atomically remove the marker. Otherwise manual recovery is required.

Existing `ghcr-production-mode-guard.sh` already refuses source deployment whenever *any* marker exists, including incomplete/malformed. The final committed marker shape matches the existing strict root-owned `--ghcr SHA digest` marker schema. The model's outputs are **not** an authorization token and do not replace trusted operational evidence.

## Actual VPS3 Docker acceptance

The previously certified `scripts/ci/ghcr-source-to-digest-cutover-lab.sh` now requires the model and exercises a **disposable, private 0600 journal + marker** around the actual Docker App+VPS Manager cutover. It persistently writes a *lab-only* marker using an atomic rename/fsync before switching from a previously verified local Docker image ID to a distinct immutable GHCR digest, moves it to active after actual candidate App+manager health, refuses release of the marker when a deliberately incompatible migration is applied, records recovery_required when the candidate VPS Manager is deliberately broken, and removes the marker only after the prior App and Manager images, readiness and MongoDB sentinel have been restored.

The lab's other administrative witnesses (e.g., Fleet, provider, production lease) are **explicitly simulated**, and its proof IDs are **synthetic**; they are never written to production or used as real certification. Real App/worker/Mongo/Redis health, Docker image IDs and disposable database-migration compatibility are tested with running containers and no host ports; the existing E3B3 lab retains disposable MongoDB tmpfs and its unique Compose project. Cleanup acts only on the lab project. Existing exact-main GHCR builder requires the E3B3 script step before exporting the verified release manifest; therefore a failed new marker/fault test will block subsequent release certificates.

Targeted unit tests check every required witness individually, invalid proofs, absent vs incomplete marker, inability to clear marker without complete schema/rollback evidence and no dangerous host access in the model.

## Remaining runtime work and blockers

- This PR **does not connect** the marker state model to any live production command. No `--activate` workflow, GHCR token, SSH, registry pull, root marker creation, Fleet release mutation, capacity reservation or container restart is added to production. `deploy.sh` and production Compose are unchanged. The new pure model is CI-only so it cannot accidentally force another source-image rebuild.
- A separate reviewed, privileged production controller must establish a root-owned atomic journal under the actual shared lock, validate **fresh** exact-main admission/CI evidence (never trust caller-supplied JSON alone), reserve and eventually release the host 2-GiB capacity lease, retain the old known-good local image IDs, manage short-lived GHCR read-only auth, make and persist the immutable no-build Compose overlay without replacing persistent data volumes, and run the actual App/worker/addon transaction with a strict readiness window.
- Real host Fleet release begin/end, code-editor baseline, the actual migration-history checksum audit **after** candidate startup, provider smoke and old image-ID rollback must remain nonbypassable. Crashes and host reboot halfway through transaction need a root-owned recovery service and power-loss test before enabling automation.
- VPS1 must regain at least 8 GiB free **at the moment of execution** and have a meaningful margin for the image, backup/rollback and lease. No Docker image pruning or removal of protected backups was performed.

**Safety rule:** when in doubt, retain the marker and prior images; do not invoke source-build or rollback across an incompatible database schema.
