# Stage E3B4B/2A — Source/GHCR Mode Interlock and Local Image-ID Recovery

Tracking: [Issue #337](https://github.com/ismd5/myapp/issues/337). **This is a safety prerequisite, not a live production activation.**

## Exact-main baseline

PR #350 auto-merged as `04868564bd42c408cbde108bc6d757624ba1f90f`. Exact-main CI `42378452771`, VPS3 Lab `42378569647`, GHCR Build `42378573488`, Independent Consumer `42379620283`, Production Certificate `42379649494` and the NEW admission workflow `42379675227` all completed **SUCCESS**. Pinned admission artifact `13577230621` was not expired during inspection, but correctly declares `activation_authorized:false` and `production_activated:false`.

As of this work, VPS1 `interdata.1701093923` continues to serve HTTP 200 with Fleet `allowed:true` and App / VPS Manager / MongoDB / Redis healthy. Its source checkout is `29c41466a51a43e0401339b43c55084a174d43d3`. The real App and VPS Manager currently run the **same old local Docker image ID** `sha256:3d53cb0576ac283451258e16eb7dc3a650c358752bf3fb01e6200a780987ab69`. This old image is source-built **without OCI source/revision labels**. VPS1 still has only **~6.9 GiB** free of 30 GiB, below the mandatory Stage E3A **8 GiB** safety floor. No Docker, production database, Fleet, backup or source checkout changes were made in this stage.

## What this PR adds

### Source-deployment interlock

`scripts/ci/ghcr-production-mode-guard.sh` recognizes exactly two **read-only** checks:

- `--source`: succeeds only when the protected GHCR activation marker is **absent**. If any marker is present (including malformed, incomplete or symlinked), it fails closed.
- `--ghcr <full-sha> sha256:<digest>`: succeeds only with a validated **root-owned** marker containing `schema_version:1`, `mode:"ghcr"`, the exact SHA/digest and `activation_complete:true`.

Marker path is **fixed** at `/www/server/app-update/ghcr-production-mode.json`; it is **not overridable** through environment or CLI. Marker must be a regular, readable, non-symlink, single-hardlink file owned by uid 0, mode 0600 or 0400, with size 2–2048 bytes and valid schema. Any unexpected state blocks. This script does **not** create a marker, enter GHCR mode or modify production. The marker was confirmed **absent** on VPS1.

`.github/workflows/deploy.yml` now checks `--source` using the guard from the **exact GitHub-verified target SHA** after fetching/validating `origin/main` and **before** changed-file classification, local Docker build or application deployment. This blocks the *ordinary GitHub Actions source-build release path* if an activated/invalid marker is seen. It cleans temporary helper files on exit and does not alter `deploy.sh`, working-tree Compose or any live service. Both helpers are classified as CI-only to prevent an unnecessary source image rebuild.

**Critical limitation:** this first interlock protects the existing **GitHub workflow path**, but the currently installed legacy direct `deploy.sh`/forced-command updater is not yet subject to the same root-owned marker check. Between the workflow's guard check and the later `deploy.sh` acquisition of `/tmp/quangit-deploy.lock`, a theoretical concurrent activation may race. **Do not activate GHCR until E3B4B/2B has placed a corresponding check *inside* the exclusive deploy lock on every direct source deploy entrypoint**, coordinated a root-owned atomic marker transition, and passed concurrency/race fault-injection tests. Simply merging this PR is **not** a completed exclusive-mode guarantee.

### Real local-image-ID rollback Compose overlay

`scripts/ci/ghcr-local-rollback-override.sh` accepts `--app-id sha256:<64hex> --worker-id sha256:<64hex> --output <new-absolute-path>` and optional `--verify-local`.

- Validates the previous **Docker image IDs**, not GHCR tags. Optional verification requires each image to exist locally with the exact Docker image ID and **does not** depend on OCI labels (which the current old VPS1 source-build image lacks).
- Creates a new 0600 Compose overlay that pins `app` and `addon-permissions` to the previous App image ID and `vps-manager` to the previous worker image ID. Explicitly removes two build contexts with `!reset null` and assigns `pull_policy: never` to all three. The generator does **not** run Docker Compose, start/restart containers, fetch Git, pull images or touch persistent volumes.
- The future activation transaction will restore the old **base Compose** with this no-build overlay, only **after** checking actual database migration history and checksums for rollback compatibility. This script alone never authorizes rollback.

## Acceptance observed on VPS3 `quangpro`

- **25/25** combined unit/security/real Docker Compose contract tests PASS: marker absent/valid/invalid/symlink/malformed; old local image IDs and no-build plans; GHCR admission and E3B4A data-plane invariants.
- Real Docker image-ID check with `--verify-local` under `quangit-builder` succeeded on two previously certified, locally cached images: `sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660` and `sha256:a169a7f4b496f979164dcc203a68c82bb925d645c6b921c54f73299dc5744edd`. Rendering the **actual repo Compose** with dummy credentials confirmed App/Addons pin old ID, VPS Manager pins the other old ID, no build contexts, unchanged database services and localhost-only App port. Marker: `E3B4B_VPS3_ACTUAL_DOCKER_ID_PASS`; exit 0. No app containers, persistent volumes or networks were changed in this test.
- Bash syntax, workflow YAML parse and Prettier also passed.

## Remaining before GHCR production activation (E3B4B/2B onward)

1. Add the root-owned marker guard **under the same exclusive lock** to direct `deploy.sh`, forced-command updaters and any other source entrypoints, including concurrency and transition-in-progress state. Avoid invoking a source-build deployment simply to distribute the guard while VPS1 disk remains small.
2. Create a separate, tightly permissioned, authenticated activation workflow/job that **independently revalidates the exact Build, Consumer, Certificate, Admission proofs** and immutable SHA/digest before any host access. It must not trust an admission JSON supplied by a caller.
3. Upgrade provider disk to at least 8 GiB **free** (recommend 30→50 GB total or a larger production VPS), then re-run E3A and E3B4A against current live state, enforce host-scoped 2-GiB capacity lease and Fleet gate/exclusive lock before pulling.
4. Use ephemeral, read-scoped GHCR credentials via stdin and the existing `ghcr-pull-verified.sh` (not persistent Docker login); retain actual old App/worker Docker image IDs (and a protected local rollback reference), preserve code-editor baseline and existing helpers, and render Compose with unchanged data volumes/ports.
5. Execute a real `--no-build --pull never` App + VPS Manager transaction with required health/readiness, Fleet begin/end, MongoDB/Redis checks, provider smoke and source/runtime alignment. On failure, stop candidate worker, run actual old-source migration checksum audit and restore both old images by local ID **only if compatible**, otherwise fail closed for operator recovery. Persist GHCR runtime mode and Compose correctly across reboot.
6. Fault-inject denied registry auth, wrong digest, low disk, bad Fleet gate, wrong marker, corrupt image, broken worker, incompatible DB migration and concurrent old source deploy on isolated VPS3; do not test the production database.

**No automatic production activation is wired in this PR.** Root-owned marker creation, direct legacy source-deploy guard, Git checkout updates, Fleet release mutation, container restart, credential handling and real rollback remain deliberately out of scope until independently tested and capacity-safe.
