# GHCR Stage E3B4A — Fail-closed production cutover plan (NO activation)

Tracking: [Issue #337](https://github.com/ismd5/myapp/issues/337).

## Certified source baseline (7 November 2026)

PR #348 merged automatically as main `78c466b394cda24793cf4d227f43ebc73e967754`. Its exact-main Fast CI passed; VPS3 Lab and GHCR Build were in progress at the start of this work. All downstream GHCR certificates must be verified **again for this exact new main commit**; prior success for SHA `15b5034f...` cannot authorize the new commit.

**Post-merge verification update:** exact-main VPS3 Lab [42375148174](https://github.com/ismd5/myapp/actions/runs/42375148174) SUCCESS; GHCR Build [42375152336](https://github.com/ismd5/myapp/actions/runs/42375152336) SUCCESS, explicitly including **Certify source-style image-ID to GHCR recovery** and **Certify App and VPS Manager cross-digest rollback**. Independent Consumer [42376216343](https://github.com/ismd5/myapp/actions/runs/42376216343) SUCCESS with artifact `13574993447`. Read-only Production Certificate [42376234989](https://github.com/ismd5/myapp/actions/runs/42376234989) SUCCESS with artifact `13574988388`. Artifacts were unexpired when checked. These PASS results prove the release evidence chain but **not production activation or capacity readiness**.

Actual VPS1 still serves HTTP 200. App, VPS Manager, MongoDB and Redis are healthy; Fleet `--gate` returned `{"allowed":true}`. The production checkout is an older source-build release `29c41466a51a43e0401339b43c55084a174d43d3`; origin/main currently points to `78c466b394cda24793cf4d227f43ebc73e967754`. The live App and VPS Manager use the **same local image ID** `sha256:3d53cb0576ac283451258e16eb7dc3a650c358752bf3fb01e6200a780987ab69`. Their source-built image has **no** standard OCI revision or source labels, so old-image rollback must retain this exact **running Docker image ID**, not invent an old GHCR digest. All observations are read-only.

VPS1 has only ~6.9 GiB of free space on a 30-GiB ext4 root filesystem, below E3A's mandatory **8 GiB minimum**. No activation may run until the provider storage is expanded (recommend at least 50 GiB) or production is moved to a larger VPS and preflight is repeated. Do NOT delete MongoDB backups, active images or rollback resources.

## Purpose

E3B4A is a **strictly non-mutating cutover planner** that verifies data plane and file-based infrastructure will not change accidentally when moving the App, Addon permissions and VPS Manager to the same pinned GHCR digest.

- `scripts/ci/ghcr-production-compose-contract.cjs`: pure Node.js three-way validator. Takes the current running checkout's rendered Compose, the exact-target main Compose, and the same target with the immutable-GHCR no-build override. Requires a **single unchanged project name**, identical service/network/volume inventories, and exactly three application services with their build contexts removed and immutable images pinned.
- The entire target *base* and *candidate* Compose plans must be otherwise identical, even for optional telemetry services. The current production MongoDB and Redis definitions (including their persistent volumes) must also match the candidate; all named persistent volume definitions and app/worker/addon bind+volume mounts must remain unchanged. No worker/addon host port is allowed; App must preserve the existing localhost-only 127.0.0.1:3000 binding. Any mismatch fails closed.
- Secrets embedded in Docker Compose configuration stay in private temporary files (0700 directory; 0600 files). Neither successful output nor an error prints the JSON, secrets, environment values, mount paths or other potentially sensitive metadata.
- The only successful output is a minimal sanitized JSON summary with `state:"plan_only"`, `production_activated:false`, `activation_authorized:false`, and explicit flags that GHCR was **not pulled**, no capacity lease was reserved, and no migration, Fleet release hook, container restart or deployment occurred.
- `scripts/ci/ghcr-production-plan.sh` is the production-host-only **read-only** entrypoint. It requires exact current `origin/main`, healthy App/VPS Manager/Mongo/Redis, retained real old Docker image IDs, no tracked code drift, the shared deploy lock, and existing E3A's >=8-GiB, inodes and overlay preflight. It checks `vps-primary-agent.php --gate` without initiating a Fleet release and renders current/target/candidate Compose from exact trusted Git objects with the *real* `.env` into private files before calling the pure validator. **There is no `--activate` flag or production mutation path.**

The normal automatic source-build release job does **not invoke** this script. The two E3B4A files are explicitly classified as CI-only to avoid any unnecessary source build on VPS1.

## How to run after provider-side disk expansion

Only after a new exact-main SHA has passed CI, VPS3 Lab, GHCR Build and independent preactivation certificate, and the provider storage increase has been completed:

```bash
# Read-only. These must be the exact SHA/digest from the SAME completed
# GHCR production preactivation certificate, not a moving tag.
bash scripts/ci/ghcr-production-plan.sh \
  --sha <40-character-verified-main-SHA> \
  --digest sha256:<64-character-immutable-digest>
```

The entrypoint can also be loaded from that exact Git tree using a secured read-only operator workflow. It requires that the candidate Git tree and `origin/main` already be available locally; it deliberately does **not** fetch or check out Git code. A plan PASS is **not** deployment permission. It does not verify GitHub Actions certificate provenance itself; that must be supplied by the hosted release gate, with exact SHA/digest/build/consumer/preactivation-run IDs matched before a later activation job.

## What Stage E3B4A tests and what remains

On disposable VPS3, the pure validator is exercised against real `docker compose config --format json` output from the repository's actual Compose and GHCR overlay with **dummy** secrets. Negative cases reject mutable image tags, unexpected local builds, wrong App/worker image, MongoDB and Redis image/volume changes, new published ports, changed mount paths, modified service/project/network/volume inventories and malformed release identifiers.

**E3B4B activation remains deliberately NOT implemented or enabled**. It must preserve the existing exclusive `flock` lock, Fleet release hooks, 2-GiB capacity lease, code-editor baseline migration, original real source image-ID(s), secure ephemeral GHCR read credentials, exact image OCI provenance and architecture, sanity checks, actual Mongo/Redis health, App + VPS Manager readiness, real database migration/rollback compatibility, release smoke/providers and safe worker state sync. A missing or incompatible migration must require operator intervention, **not** automatic schema downgrade. All failure injections and no-build rollback must first pass lab with *the exact old production source-built artifact* where possible, not merely an OCI image used to simulate local-ID semantics.

Never silently activate GHCR mode on a 30-GiB full-ish VPS, bypass readiness/Fleet, delete backups, or use mutable registry tags.
