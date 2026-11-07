# GHCR Stage E3B2 — App and VPS Manager cross-digest rollback

Tracking: [Issue #337](https://github.com/ismd5/myapp/issues/337).

## Real isolated lab acceptance — 7 November 2026

Executed the lab script `scripts/ci/ghcr-app-worker-rollback-lab.sh` on VPS3 `quangpro` under the dedicated `quangit-builder` account. It used two actual authenticated, locally cached and immutable GHCR images:

| Role | OCI revision | Digest |
| --- | --- | --- |
| Previous | `b851379fa3f09b6f9eca0d05b477e61dd34b7aea` | `sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660` |
| Candidate | `01fce65e659cb24c3ab734a8b1defa65c9efef27` | `sha256:a169a7f4b496f979164dcc203a68c82bb925d645c6b921c54f73299dc5744edd` |

Test output ended with **`STAGE_E3B2_APP_MANAGER_CROSS_DIGEST_ROLLBACK_PASS`**, exit code **0**, ~78 seconds.

Both real application and VPS Manager containers started healthy on the previous digest, then **both** became healthy on the distinct candidate digest using a **single disposable MongoDB replica set and Redis**. Both running image IDs were checked against the expected immutable digest image IDs. The old image's checksummed migration manifest and actual migration compatibility script rejected an injected, incompatible **applied migration** without disrupting the candidate services.

After removing the *disposable-only* incompatible record, the test deliberately broke the **candidate VPS Manager** command. It confirmed the unhealthy worker while the candidate App remained ready, reran the old-image schema audit, then restored **App and VPS Manager together** from the retained previous image with `docker compose up --no-build --pull never`. Both recovered actual readiness and worker heartbeat; the disposable DB sentinel survived. The script cleaned **only its own project**. A post-run check found **zero** matching leftover containers, networks or volumes. Both lab runners remained active and the disk had about 35 GiB free.

## Safety boundary

- Lab-only internal Docker network; no host ports. MongoDB uses disposable tmpfs storage.
- Random lab JWT/TOTP secrets. `VPS_FLEET_PRIMARY=false`, backup offsite and recovery disabled.
- No production MongoDB, real users, SSH key, Fleet node, environment, persistent volume, source checkout or host port is mounted. No broad image, cache or volume pruning.
- The helper refuses equal or malformed digests, unexpected OCI source/revision/platform, an incorrect builder account, inadequate free disk/RAM and an already-existing lab project.
- The **actual** candidate after merge must repeat this acceptance test before the GHCR Build can issue its release artifact. `scripts/ci/ghcr-release-gate.sh` now refuses the build without successful step **Certify App and VPS Manager cross-digest rollback**; downstream independent and preactivation certificates thus inherit that requirement.

## What this does NOT certify

This lab is not an actual production migration, backup restoration, Fleet state handover or zero-downtime guarantee. The simulated incompatible record proves rollback is blocked, not that every future database migration is reversible. A real schema conflict must fail closed for operator recovery.

Stage E3B2 production image-mode activation is **still disabled**. VPS1 remains source-built and has ~6.85 GiB free out of a 30-GiB virtual disk; the E3A 8-GiB minimum is not met. Expand disk safely at the VPS provider or move to a larger VPS, preserve backups/rollback image, then run actual preflight and further activation tests before changing `deploy.sh` or live `docker-compose.yml`.

Current verified main before this PR: `be158fdd6bf7cbef0c730de3a4dd507808645ef5`. Its exact-main CI, VPS3 Lab, GHCR Build `42369090065`, hosted consumer `42369850520` and preactivation certificate `42369875802` all completed successfully. Preactivation artifact ID `13572738041` is not expired.

**No production deploy behavior is changed by this worker-lab PR.**
