# GHCR Stage E3A — Production preactivation audit (no deployment)

Tracking: https://github.com/ismd5/myapp/issues/337

## Certified prerequisites (7 November 2026)

PR #344 auto-merged as main b8eed9f9ed3a18f30abdd937ce1e0485be9911ae.
Main CI 42350231734, VPS3 release lab 42350360027 and GHCR Build
42350363686 all succeeded. Build passed real migration-aware cross-digest
rollback. Published digest:
sha256:f46fc75f9b6507ba8006dca05d89bfeb1c64acd363b7422b527ef36929644b9f

Independent release evidence consumer 42351161310 succeeded.
Its non-expired certificate artifact ID is 13565277601; certificate
name quangit-ghcr-independent-b8eed9f9ed3a18f30abdd937ce1e0485be9911ae.

## Actual VPS1 checks

VPS1 is still in the source-build release mode. Website HTTP 200 and
App, vps-manager, MongoDB and Redis containers healthy. Docker Compose
v2.24.2. Neither Docker images nor the live checkout were changed.

Docker filesystem free space: 7,179,924 KiB (about 6.85 GiB).
The conservative Stage E3A minimum is 8,388,608 KiB (8 GiB), including
headroom for retaining known-good rollback image(s), a new image and the
existing capacity lease. The audit correctly BLOCKED before any pull.
Do not bypass the blocker by pruning live/rollback resources or
weakening the reserve.

An independent read-only Compose validation on actual VPS1 succeeded:
the exact tested main source together with a generated !reset null
override removes all build contexts from app and addon-permissions and
pins app, addon-permissions and vps-manager to the approved digest;
MongoDB and Redis stay unchanged. No token, registry login, image pull,
container restart, Git checkout or database mutation occurred.

## Stage E3A gate

The new scripts/ci/ghcr-production-preflight.sh is read-only and fails closed
on invalid SHA/digest, unexpected host, missing deploy lock, concurrent
deploy, stale or diverged main, dirty production checkout, missing or
unhealthy services, missing retained running image, unsafe disk or inodes,
invalid Compose overlay or residual app-related build contexts.

It reads the target Compose and override generator via git show from
the exact target SHA into temporary files, instead of modifying the
running checkout. It checks the resulting Compose JSON in PHP memory;
secret-containing JSON is not printed.

Read-only invocation on authorized VPS1:

    bash scripts/ci/ghcr-production-preflight.sh \
      --sha b8eed9f9ed3a18f30abdd937ce1e0485be9911ae \
      --digest sha256:f46fc75f9b6507ba8006dca05d89bfeb1c64acd363b7422b527ef36929644b9f

A PASS here is not permission to deploy.

## Stage E3B activation — NOT implemented or enabled

1. Increase VPS1 Docker free space to at least 8 GiB through a
   reviewed, non-destructive action or move production to a larger VPS.
   Re-run the read-only audit and preserve the 2-GiB capacity lease.
2. Add a separate guarded deploy path requiring exact-main CI,
   full VPS3 release lab, successful GHCR Build with real cross-digest
   rollback and successful independent evidence consumer with matching
   SHA, digest, builder run ID and consumer run ID.
3. Use a short-lived read-scoped registry token via a secure SSH stdin
   path. Remove temporary Docker credentials after use. Pull only by
   immutable digest and verify OCI source, revision and architecture.
4. Preserve exclusive deploy lock, Fleet gate/hooks, capacity lease,
   editor baseline migration, deploy sanity check, Mongo/Redis health,
   database migration compatibility, vps-manager state sync and HTTP
   readiness/provider smoke. Retain the previous image for rollback.
5. On unhealthy candidate, restore the previous known-good image
   WITHOUT any local build only if the actual migration history is
   compatible. Otherwise fail closed for operator recovery.
6. Test denied GHCR access, bad digest, low disk, unhealthy app and
   migration incompatibility on a disposable lab before enabling
   automated image-mode production delivery.
7. Optional telemetry-tunnel uses an independent build artifact and
   is intentionally NOT replaced by the app-image override.

E3A does not modify deploy.sh, live docker-compose.yml, Fleet, production
credentials, real database or running services; production remains in
source-built mode.
