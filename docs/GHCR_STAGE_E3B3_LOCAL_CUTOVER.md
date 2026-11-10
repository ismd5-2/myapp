# GHCR Stage E3B3 — First-cutover source-image ID to immutable digest

Issue [#337](https://github.com/ismd5/myapp/issues/337). **CI/lab-only; production activation remains disabled.**

## Verified existing release evidence

Main commit `15b5034f84d856f53eb9178d7ec552892c4f4968` (PR #347 auto-merged). Its exact-main CI, VPS3 Lab and GHCR Build [42371154648](https://github.com/ismd5/myapp/actions/runs/42371154648) succeeded, including actual App+VPS Manager rollback. Independent Evidence Consumer [42372075568](https://github.com/ismd5/myapp/actions/runs/42372075568) passed. Read-only Production Certificate [42372096607](https://github.com/ismd5/myapp/actions/runs/42372096607) passed and saved artifact ID `13573774101`, `production_activated:false`.

## Missing transition risk addressed

Previous labs covered two certified **GHCR digest references**, but VPS1 currently runs a **source-built local image**. The first switch therefore needs a rollback path that can reference a retained **local Docker image ID** (`sha256:<64hex>`) even when no old GHCR digest is available. Both App and VPS Manager must transition and restore together.

The new `scripts/ci/ghcr-source-to-digest-cutover-lab.sh` adds this acceptance test. It verifies an old image's OCI source/revision and new GHCR digest as independently known lab inputs, then deliberately **converts the old image reference to its local Docker image ID**. The old App and VPS Manager Compose definitions have no build context and use only that image ID; the candidate points to an immutable GHCR digest. All Docker Compose startup/recreation uses `--no-build --pull never`.

The lab uses a **disposable** MongoDB replica set stored on tmpfs, Redis, an internal network with **no published host ports**, fresh lab-only secrets and `VPS_FLEET_PRIMARY=false`. It checks image IDs and real health/readiness for both services before and after cutover. Its rollback compatibility audit rejects a new/incompatible applied migration, and it injects an intentionally broken candidate VPS Manager. On compatible database state, it restores both App and VPS Manager to the previous local image ID without a Docker build and verifies readiness and a DB sentinel. No production keys, data, volumes, Fleet services, or Git checkout are mounted. The cleanup only removes the lab project and its disposable resources.

### Real lab execution

- Device: `quangpro`, under `quangit-builder`.
- Source-like previous image **content**: SHA `b851379fa3f09b6f9eca0d05b477e61dd34b7aea`; OCI digest `sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660`. After validation it was referenced by **local Docker image ID only**.
- Candidate: SHA `01fce65e659cb24c3ab734a8b1defa65c9efef27`; GHCR digest `sha256:a169a7f4b496f979164dcc203a68c82bb925d645c6b921c54f73299dc5744edd`.
- Output: `Previous source-style App and VPS Manager image IDs READY`, `New GHCR App and VPS Manager digest READY`, `INCOMPATIBLE_SCHEMA_BLOCKED`, **`STAGE_E3B3_LOCAL_IMAGE_TO_GHCR_ROLLBACK_PASS`**.
- Exit **0**, runtime **78.66 seconds**.
- Post-run: **zero** E3B3 containers, volumes or networks. Both GitHub runner services active.
- Static and real Compose acceptance: **11/11 tests PASS**, YAML/Bash validation PASS, Prettier PASS.

**Scope limitation:** the old **image content** in this lab was a previously certified OCI release, not the actual current production source-built image. This proves the local Docker image ID and no-build Compose transition mechanism, **not** the migrations or startup behavior of VPS1's exact older production image. Separate live-production safeguards remain mandatory.

## New GHCR release gate

The trusted exact-main GHCR builder must execute `Certify source-style image-ID to GHCR recovery` after the full two-digest App + VPS Manager drill and **before** exporting a release manifest. The read-only `ghcr-release-gate.sh` rejects a build lacking a successful step with that exact name; all independent and production preactivation certificates inherit this prerequisite. A separate unit regression verifies negative evidence.

## What remains before production image mode

VPS1 was last checked healthy (HTTP 200; Fleet `allowed:true`), still source-build at local checkout `29c41466a51a43e0401339b43c55084a174d43d3` with about **6.9 GiB free** on the **30-GiB** root disk. This fails the existing **8-GiB Stage E3A** safety floor. No images or backups were deleted. Expand the VPS provider block disk safely (prefer at least 50 GiB) or move production to larger storage; rerun preflight and recheck the actual old image ID, exact checkout ancestry, current migration history, release capacity lease and rollback readiness.

The **separate** production activation change must still transport narrow/short-lived GHCR read credentials securely; keep Fleet release lock/hooks, checksummed migration audit, Mongo/Redis, App and vps-manager readiness, capacity lease, verified code-editor baseline and provider smoke. It must retain the actual previous image **without rebuilding**, fail closed on incompatibility, test denied registry auth and wrong digest, and pass CI + VPS3 before automated merge. This PR **does not change** `deploy.sh`, `docker-compose.yml`, production secrets or any live service.
