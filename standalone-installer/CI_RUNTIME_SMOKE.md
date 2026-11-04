# Phase 17 — App + MongoDB + Redis integration on disposable CI runner

**This is not a release or production deployment.** The private-source QuangIT image is built from the exact Draft PR #310 SHA, loaded **only** into an ephemeral GitHub-hosted Ubuntu 24.04 Docker daemon, and deleted in the job cleanup. It is **never pushed** to GHCR or Docker Hub, copied to a VPS, attached to a GitHub Release, or made available as a deployment artifact. The existing Phase 16 `qit-phase16-db-lab` MongoDB/Redis volumes on `quangpro` remain untouched.

## How it works

The existing `.github/workflows/standalone-image-preview.yml` is restricted to **source pushes to `feat/standalone-installer-core-dryrun`**, with a read-only GitHub API check verifying PR #310 is still open/Draft and its head SHA matches the pushed commit. The job gets only `contents:read` and `pull-requests:read`, checks out that exact SHA with `persist-credentials:false`, and builds `standalone-installer/Dockerfile.release` with the digest-pinned Node 22 Alpine base. Buildx uses `push:false`, `load:true`, `provenance:false`, `sbom:false`, `no-cache:true`. **`load:true` stores the image solely in the temporary runner daemon.** No registry credentials, SSH keys, production environments, artifacts or release signing keys are provided.

The isolated runtime step uses the actual `deploy_engine.inspect_host`, `make_plan`, `prepare` and `build_compose` functions to generate new random secrets and a prospective Docker Compose definition under a **private new** `$RUNNER_TEMP/qit-pr310-ci/stage`. It rejects unexpected host ports, services or network ownership before making a **CI-only** copy with:

- Dedicated Compose project `qit-pr310-runtime-ci` (never `quangit-standalone`), all services `restart:no`.
- Image `quangit-pr310-ci:<exact SHA>` loaded from the GitHub build, not published.
- Official digest-pinned MongoDB 7 image index `sha256:8bb4442761a63a8dda452744082cdac9644b429807eb977b42324a63cef59ca4` and Redis 8 Alpine index `sha256:21090af93f8324db2f0f0f4f38a7c60369d47d917e000c3423d89d2ae2883537`.
- Dedicated frontend bridge and internal backend network, MongoDB/Redis with **no host-published ports**, and only app loopback `127.0.0.1:39080:3000`.

The job waits for actual MongoDB/Redis healthchecks, completes `mongo-init` replica and app-user creation, starts the **real QuangIT application**, and checks Docker application health plus HTTP `GET /api/system/ready` over loopback. The job fails closed if any step fails, without logging full secret-bearing app/container output. A temporary CI project cleanup runs on script exit using scoped `docker compose down` **without `--volumes`**, and deletes only the ephemeral local image tag. The runner is disposed of after the workflow.

A passing workflow means only **app cold-start + authenticated MongoDB/Redis integration + loopback readiness on this temporary runner and exact SHA**. It does NOT establish published OCI digest, GitHub attestation, trusted publisher signature, official Mongo/Redis provenance, public DNS/TLS, aaPanel integration, backup/restore or production readiness.

The real `quangpro` VPS retains MongoDB/Redis `healthy` and its three named data volumes from Phase 16. Do not run this workflow script manually on VPS1/2 or `quangpro`; do not merge Draft PR #310 as a workaround for its conflicts with `main`.

## How to verify

Check the GitHub Actions run for the exact Draft branch source SHA. All steps including **`Isolated app + authenticated MongoDB/Redis runtime acceptance`** must report `success`; only a green Docker build is insufficient. Review the Actions log for `QUANGIT_REAL_APP_MONGO_REDIS_LOCAL_READY_PASS`. Anything else is `BLOCKED`, and must be repaired/tested on the isolated branch, never production.

Run `node --test test/unit/standaloneImagePreview.test.js` for the workflow safety contract. Registry image publication, live app deployment on `quangpro`, independent backup/restore and manual release approval remain separate tasks.

## Phase 17.1 — pre-existing migration checksum preserved

First real GitHub Actions app integration run #41784293704 proved Docker build, MongoDB/Redis health and replica bootstrap PASS but the app exited. Second read-only failure-classification run #41784891647 independently identified exact startup code **`migration_maintenance_required`**. On fresh DB, the historic `20261012_001_commerce_access.js` migration (only creates two non-destructive indexes) was not explicitly annotated as backward-compatible and therefore blocked auto-start. **Do not modify that already-shipped migration file:** its historic SHA-256 is `3ee3d4e0ce45d6d5cc198110a374ee1bcc7891165788d8786b44bd2aa03a8f59` and changing it could trigger `migration_checksum_drift` in existing installations. Instead, `services/migrations.js` now allows only that exact reviewed migration ID **and exact file SHA-256** to be treated as backward-compatible, while leaving rollback safety `false` and all unknown/modified migrations blocked. `test/unit/standaloneMigrationCompat.test.js` tests the exact original SHA, approved discover result, tamper refusal and unknown migration refusal. **Actual CI runtime success still requires a fresh green run at the new exact SHA.** No GHCR publication, production or VPS lab data changes.

## Phase 17.2 — readiness investigation (2026-11-04)

Run #41785826604 at `113d74fc789b3f4a00db55dcc326533069a930da` failed after successful image build, authenticated DB health and replica initialization. Its polling only attempted HTTP after Docker health became healthy, so it did not establish the HTTP failure class. `runtime_probe.py` now reads loopback HTTP independently every ten attempts and on failure, never follows redirects, and emits only numeric status, strict boolean readiness, allowlisted gate values, Docker state/health/failure count and known startup event names. Unknown response/log values are discarded. Tests inject secret-like values and malformed responses to verify they cannot appear in diagnostics. Readiness and migration compatibility gates are unchanged. Runtime remains BLOCKED until an exact-SHA run completes successfully.

## Phase 17.3 — Redis channel policy and strict readiness acceptance

The diagnostic run [#41795529064](https://github.com/issha-1/myapp/actions/runs/41795529064) at `ed1a05a0e4104b53db76ca0af9ecc88ae8639997` observed `server.started`, a running/unhealthy container, and unavailable host-loopback HTTP. Startup completion alone did not establish readiness.

The generated Redis ACL previously granted key/command access but omitted Pub/Sub channels. Redis 7+ separates channel permissions, while the app's realtime initialization subscribes to `quangit-standalone:realtime:cluster`. Failed subscription destroys the realtime clients; the Redis-backed fail-closed rate limiter then cannot serve dynamic HTTP. The generator and independent apply validator now grant exactly that channel, retaining `default off`, hashed credentials and the fail-closed limiter. The runner reproduces the old PING-success/SUBSCRIBE-denied policy with a temporary isolated ACL user, verifies unrelated channels remain denied, and tests real two-client Pub/Sub and shared rate-limit counters through `services/realtimeCluster.js`. This regression is CI-only and deletes its temporary ACL user.

The apply validator also accepts the generator's 128-character standard Base64 Mongo keyfile, while keeping URI passwords URL-safe. A test fixture's publisher mock is scoped so full Python discovery remains isolated. Docker health now requires HTTP 200, boolean readiness and exact image release SHA with no redirects. Runner acceptance independently requires all Mongo/migration/node/addon gates, exact SHA and Docker healthy; internal and host-loopback HTTP are diagnosed separately. No readiness/migration bypass, registry publication, VPS operation or production deployment is authorized by these tests.

Regression checks run before every preview build: all standalone Node tests and full Python unittest discovery. Final exact-SHA workflow outcome and evidence markers are recorded on Draft PR #310; the diagnostic failure above is not acceptance.

## Phase 17.4 — preserve the generated frontend bridge

The initial CI override made both app networks `internal:true`, unlike the actual Compose generator. Docker suppresses published host ports on an internal-only frontend, so the runner could not reach loopback even after `server.started`. CI now preserves the generated frontend bridge (`{}`), keeps the DB backend internal and all app publishing bound to `127.0.0.1`. `ci_network_acceptance.sh` verifies the old internal-only listener is reachable within its container but unavailable through the published loopback port, then verifies the normal frontend bridge publishes loopback successfully. These read-only-rootfs, no-volume synthetic listeners are scoped to fresh CI-only names and removed afterward; they do not count as app readiness. The real app still requires strict external HTTP readiness and Docker health.

The real Redis regression handles `ACL DRYRUN` denials as bulk-string results, matching Redis source semantics. The preceding run #41797055596 passed 135/135 standalone Node tests, 208/208 Python tests and full-source build, but stopped at that regression assertion and is not runtime acceptance. The next exact-SHA run must prove network, Redis and real app gates together.
# Consolidated follow-up — 2026-11-04

Baseline `641e15693c24a9655dbe749e261f34e5004805e9` passed run
[#41806573160](https://github.com/issha-1/myapp/actions/runs/41806573160).
The current preview additionally requires patched-dependency HTTP tests and
live npm audit, then a synthetic real backup/restore on new source/target CI
volumes. App readiness/migration gates remain mandatory. See
[REMAINING_ACCEPTANCE.md](REMAINING_ACCEPTANCE.md) for required markers and
remaining external approvals. No VPS or publication is part of the preview.
