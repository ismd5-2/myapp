# Phase 16 — Real isolated MongoDB/Redis smoke on quangpro (2026-11-04)

**Scope:** Owner-confirmed new disposable VPS `quangpro`, Ubuntu 24.04.5 x86_64, Docker Engine 29.9.2, Compose 5.7.0. **This is not production certification, a signed release, or a QuangIT application install.** VPS1/2, Fleet and Load Balance were not contacted. The former VPS3 was deleted.

## Protected lab setup and real upstream images

- Working directory (root-private): `/tmp/quangit-standalone-readonly-lab-20261104/phase16-db-isolated-20261104`.
- Dedicated Docker Compose project: `qit-phase16-db-lab`. This is **not** the `quangit-standalone` production-target project.
- MongoDB 7.0.45 official image index: `docker.io/library/mongo@sha256:8bb4442761a63a8dda452744082cdac9644b429807eb977b42324a63cef59ca4`.
- Redis 8.10.3 Alpine official image index: `docker.io/library/redis@sha256:21090af93f8324db2f0f0f4f38a7c60369d47d917e000c3423d89d2ae2883537`.
- Both image digests were observed directly from Docker Hub via `docker buildx imagetools inspect` with `linux/amd64` children, and then pulled by digest. **Upstream cryptographic publisher attestation and CVE review are still outstanding.**
- `deploy_engine.prepare` generated candidate Compose + private secrets. The app image ref in this lab candidate was intentionally a `sha256:0000...` placeholder; **the app service was never pulled or started**. Compose project name was changed only for the isolated lab.
- Original host secret files remain private mode `0600`. MongoDB, Redis and `mongo-init` publish **no TCP ports to the host**; `backend` network is internal. No Nginx, TLS, aaPanel or external services were changed.

## Real faults encountered and corrected

1. **Shell command argv splitting:** `entrypoint: ["/bin/bash", "-ec"]` or `["/bin/sh", "-ec"]` coupled with a Compose **string** `command` resulted in shell receiving only `cp` as the script (both DB services restarted with `cp: missing file operand`). Fix: provide a **one-element list of the complete shell command** for `mongodb`, `redis`, and `mongo-init`.
2. **MongoDB `_FILE` secret access after UID downgrade:** The official MongoDB entrypoint drops to UID 999 and cannot read root-owned, `0600` Docker Compose bind-mounted secrets. Fix: create a **64 KiB private tmpfs** at `/run/quangit-mongo-secrets`, copy the MongoDB root password into that RAM-only directory at container startup, `chown` to the MongoDB user, `chmod 0400`, and point `MONGO_INITDB_ROOT_PASSWORD_FILE` to the **tmpfs copy**. Host secret mode remains `0600`. The root password is not persisted in Docker volumes by this workaround.
3. **Mongo replica keyfile format:** `secrets.token_urlsafe(72)` could produce `-` and `_` characters rejected by the official MongoDB keyfile parser; fatal error during first replica startup. Fix: generate standard Base64 via `base64.b64encode(secrets.token_bytes(96))` yielding 128 ASCII characters in the supported alphabet, with the file mode still `0600`. The lab's generated keyfile was replaced *in its isolated fixture only*. **No keys/passwords are included in this document.**

## Observed lab smoke results

| Test | Result |
| --- | --- |
| Actual MongoDB and Redis pull using immutable official image indexes | PASS |
| Real Compose `config --quiet` and no published database ports | PASS |
| MongoDB startup and healthcheck | **healthy** |
| Redis startup and authenticated healthcheck | **healthy** |
| `docker compose run --rm --no-deps mongo-init` | PASS, exit 0, `Standalone Mongo bootstrap completed` |
| MongoDB application user `quangit` authenticated canary write/read in `quangit.phase16_canary` | PASS |
| Redis ACL user `quangit`: authenticated PING, SET and GET canary | PASS |
| Redis default user: unauthenticated PING denied with `NOAUTH` | PASS |
| Generated Compose from fixed `deploy_engine.py` and Docker Compose 5.7 static config | PASS |
| `test/unit/standaloneDeployPlan.test.js` after regression additions | **23/23 PASS** |
| QuangIT application startup, registry provenance, HTTP/HTTPS, independent restore | **NOT TESTED** |

**Lab resources intentionally retained for backup/restore rehearsal:** `qit-phase16-db-lab-mongodb-1`, `qit-phase16-db-lab-redis-1` and the dedicated named volumes `qit-phase16-db-lab_mongo_data`, `qit-phase16-db-lab_mongo_config`, `qit-phase16-db-lab_redis_data`. The one-off `mongo-init` container is removed after the test. **Do not issue `docker compose down --volumes`, `docker system prune` or delete those volumes**; canary data remains available to independently test backup and restore. These are owned by the new lab project, not production.

## Remaining gates

- A real QuangIT app image built from the exact source SHA, attested/pinned and made accessible to the isolated lab without installing production credentials.
- Application migrations, first admin setup and HTTP readiness; MongoDB and Redis auth must be tested **with the real app**, not merely by separate clients.
- Signed publisher release statement, independent upstream provenance assessment, Nginx/aaPanel/HTTPS, backup + restore into a **second empty lab target**, rollback retaining original volumes, manual sign-off.
- Extend runtime acceptance to Ubuntu/Debian/AlmaLinux matrices; this single lab proves only the specific Ubuntu 24.04.5 x86_64 configuration.

**Bottom line:** Upstream MongoDB/Redis isolated startup and authentication **PASS** after correcting three installer bugs. Production readiness remains `false`; PR #310 must stay Draft and unmerged.
