# GHCR Stage E2 — Cross-Digest Rollback Lab

Issue: [#337](https://github.com/ismd5/myapp/issues/337).

## Purpose

The existing Stage C certified restoration of the **same immutable digest**
after a forced readiness failure. Stage E2 requires a disposable, real-world
drill of two **different** previously certified GHCR image revisions with
MongoDB/Redis, a migration audit, and build-free downgrade.

This is **not** a production deployment procedure and does not authorize
switching VPS1 to GHCR pull-only mode.

## Prerequisites

- Dedicated `quangit-builder` account on a disposable builder/lab host.
- Docker and Compose; minimum 12 GiB free Docker filesystem and 3 GiB
  available RAM.
- Both images already privately pulled by immutable digest, with trusted
  OCI source/revision and `linux/amd64` metadata.
- No concurrent high-memory/full BuildKit release job on the same lab host.
- A local checkout of `scripts/ci/ghcr-cross-digest-rollback.sh`.
- **Do not copy production credentials, backup sets, databases or user data.**

The currently retained pair (for independent lab verification) is:

| Role | Source revision | Immutable GHCR digest |
| --- | --- | --- |
| Previous | `b851379fa3f09b6f9eca0d05b477e61dd34b7aea` | `sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660` |
| Candidate | `01fce65e659cb24c3ab734a8b1defa65c9efef27` | `sha256:a169a7f4b496f979164dcc203a68c82bb925d645c6b921c54f73299dc5744edd` |

Run the drill **only** after checking that both images are approved,
present locally and the lab's CI/builder resources are free.

## What is tested

1. Reject malformed or equal source SHAs and digests; verify immutable OCI
   provenance before creating the Compose project.
2. Start the **previous** image against dedicated, tmpfs-only replica-set
   MongoDB and Redis with no host ports and an internal-only network. Require
   both real `/api/system/health` and `/api/system/ready`.
3. Generate a checksummed migration manifest **inside the previous image**,
   run its real compatibility checker against that one disposable MongoDB,
   and insert a test data-preservation sentinel.
4. Replace the app with a **different candidate digest** on the same
   disposable database, with `--no-build --pull never`; confirm readiness
   and actual running image ID.
5. Insert an incompatible **applied** migration only in disposable MongoDB.
   Downgrade must be blocked by the old-image migration audit, and the
   candidate must remain healthy and running.
6. Delete only the injected record and require compatible rollback audit.
   Force candidate readiness failure, then restore the old immutable digest
   without building; confirm actual image ID, health/readiness and DB sentinel.
7. Clean up only this run-scoped Compose project and lab-only temporary files.
   Do **not** remove cached GHCR digests, unrelated images or volumes.

Expected final evidence: `STAGE_E2_CROSS_DIGEST_ROLLBACK_PASS`.

## Limits and release boundary

An injected incompatible record proves the guard can reject an unsafe
rollback; it does **not** prove full reversibility of every future migration.
Future changes to migration/schema compatibility still require fresh
two-version acceptance. A migration that is not safe for downgrade must fail
closed and require operator recovery.

The production activation PR remains separate and must still preserve Fleet,
capacity leases, real schema audit and migrations, exact-main CI + VPS3 lab +
independent GHCR evidence, previous image retention, vps-manager readiness and
build-free rollback. This lab never touches production source or live Compose.
