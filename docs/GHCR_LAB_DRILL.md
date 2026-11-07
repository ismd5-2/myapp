# GHCR Stage C — Disposable release and rollback drill

Stage C is a lab-only verification step in `.github/workflows/portable-build-ghcr.yml`. It is **not** the production deploy path and has no access to production secrets, data, SSH keys, Fleet, or load-balancer state.

## Execution boundary

The stage is invoked only from a successful, exact-main, trusted GHCR Build job, **after** existing Main CI, post-merge VPS3 lab tests, immutable digest publish, private digest pull and remote-cache proof. It runs as the dedicated `quangit-builder` user on any VPS registered with that role. The test never depends on hostname or public IP.

`scripts/ci/ghcr-lab-deploy-rollback.sh --digest sha256:<64-hex>` verifies repository, main SHA, runner identity, Docker free disk (at least 12 GiB), available memory (at least 3 GiB) and image source/revision/linux-amd64. It **fails closed** if a prior project with the same run-scoped ID exists.

The script creates one random temporary directory (mode 0700), random lab-only application keys, and a unique Docker Compose project. Its private `internal: true` Docker network has **no host ports**. MongoDB 8 uses a tmpfs database and its own replica set with 65,536 file descriptors; Redis 8 runs without persistent volume. Neither is the normal VPS3 CI Mongo fixture. The application uses its exact GHCR digest. No source build is permitted.

## Required runtime checks

1. Pull the exact immutable GHCR digest using the job's temporary GitHub Packages authentication.
2. Start dedicated MongoDB, Redis and the application with `docker compose up --no-build --wait`.
3. Verify the real application's `/api/system/health` and `/api/system/ready`, the running image ID, image revision and trusted source.
4. Create the migration-compatibility manifest from the exact checked-out source; run the same `scripts/check-migration-rollback.js` audit used by production's rollback path.
5. Inject a **synthetic incompatible migration into this disposable database only** and verify that rollback is blocked. Remove the synthetic record and verify compatibility succeeds again.
6. Recreate the lab application with a deliberately crashing command, and require readiness to fail. Restore the **same known-good digest** using `docker compose up --no-build --pull never` and verify both endpoints recover.
7. Clean up only the run-scoped Docker Compose project (including its temporary resources) and delete its generated lab keys on all exit paths, leaving unrelated lab containers and volumes unchanged.

## Scope of the evidence

This proves the GHCR image can actually start with disposable MongoDB and Redis, the migration compatibility guard rejects a newer schema, and a failure can be repaired without a source build. **Restoring the same known-good digest is not yet a downgrade to an older image**. It does not certify restoring a previous application revision after a real schema migration, or production Fleet/SSH/registry token handling.

The isolated lab deliberately does not run a real Fleet worker or connect to any production host. The worker script can be syntax checked against the same image independently, but its live Fleet synchronization remains part of the later controlled production migration.

## Remaining before enabling GHCR production deploy

- Complete Stage C on a trusted main SHA with actual GitHub job token and real GHCR digest.
- Verify a distinct, previously certified image digest and a backward-compatible migration rollback scenario in a disposable environment.
- Add exact-main GHCR attestation and short-lived `packages:read` pull to the production release controller.
- Preserve Fleet, capacity reservation, Code Editor baseline migration, MongoDB/Redis checks, application and VPS Manager readiness, and safe rollback in the actual production deployment script.
- Validate an actual offline-builder / unavailable-GHCR failure without modifying production.
- Keep Issue #337 / Draft PR #338 unmerged until those release conditions have been verified.

Do not run `docker system prune --volumes` or clear shared Docker caches on the VPS3 lab.
