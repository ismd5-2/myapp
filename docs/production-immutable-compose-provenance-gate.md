# Phase #356E2 — Immutable AWS Compose candidate and provenance policy

**Status:** Candidate prepared and reviewed. Production deployment remains **BLOCKED**. No merge, no live Compose modification, no database restart, no secrets copied.

## Observed AWS release/data-plane contract (9 November 2026)

- Production `quangit.pro` serves release `6a204aa0a300935c694afb286788cbf0982087e5` on AWS EIP `54.251.95.15`; Fleet `autoUpdate=false`, revision 3.
- The active Compose source is `/srv/quangit-production-candidate/compose.json`, project `quangitpro`. App uses profile `cutover`; VPS Manager uses profile `worker`. Both must be enabled for read-only `docker compose config`.
- Database volumes: MongoDB `mongodb_data` and `mongo_config_data`, Redis `redis_data`. Five more named volumes preserve addon, avatar, backup, custom-code and uploaded-site data. **All eight named volumes are protected**.
- MongoDB 7.0.45 has `nofile=65536` and current image ID `sha256:8bb4442761a6...`; Redis 8.10.3 has image ID `sha256:21090af93f83...`, corresponding to independently verified immutable OCI index digests.
- The legacy MongoDB initialization file mounted from a migration staging path is byte-for-byte identical to `/www/wwwroot/quangit.pro/deploy/mongo-init.js`, SHA-256 `ed0d7e128b874bfd84fb92b9cb593f93a77f353c46dc6bc8d17060ab4c780abb`.

## Candidate release: immutable OCI, no credentials

`scripts/ci/production-immutable-compose-plan.py` creates and validates:

`docs/examples/quangit-production-ghcr-immutable.review.json`

The candidate:
- Uses `ghcr.io/ismd5/myapp@sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9` for App **and** VPS Manager.
- Uses `docker.io/library/mongo@sha256:8bb4442761a63a8dda452744082cdac9644b429807eb977b42324a63cef59ca4` for MongoDB 7.0.45 and `docker.io/library/redis@sha256:21090af93f8324db2f0f0f4f38a7c60369d47d917e000c3423d89d2ae2883537` for Redis 8.10.3.
- Replaces **only in the review plan** the temporary Mongo init bind with `\${QUANGIT_APP_ROOT:?required}/deploy/mongo-init.js:/opt/app/mongo-init.js:ro`.
- Preserves the original **eight named volume declarations**, all mount targets/modes, environment **key set** (69 App + 68 Worker), two profiles, MongoDB `nofile=65536`, and localhost-only App port. Secrets remain required placeholders.
- Derives only from the explicitly reviewed blueprint whose canonical JSON SHA-256 is pinned in code: `3984c77b8f95a19f763eb5e467ad4aa333b06fb3eae9f17cc617713f2fe52ce0`. Changing the data-plane blueprint requires an explicit reviewed code update.
- Refuses overwriting an existing candidate and rejects mutated image references, privileged/host networking, public database ports, hidden credentials or persistent volume/command drift.

**Review result on actual AWS:** active source, local image identities, read-only Compose structure and the Mongo init SHA-256 are consistent. The generated candidate passes Docker Compose configuration validation with both application/worker profiles.

**Production admission result: BLOCKED, by design.** The running data-plane Compose uses local migration image tags and the old staging bind; changing Docker Compose service definitions can trigger container recreation even if binary image IDs happen to match. Do NOT run `docker compose up` or a source deploy using this review candidate. The databases require a separately approved migration with backups, risk controls, restore verification and rollback.

## Real registry evidence versus signed provenance

- Draft #360 confirmed the historical private GHCR OCI index and amd64 manifest bytes for the original main release, using GitHub Actions `packages:read` credentials. Draft #361 then successfully pulled both baseline and candidate GHCR image digests on a disposable runner and rehearsed App+VPS Manager upgrade/rollback with synthetic MongoDB/Redis/uploads.
- This proves exact digest availability and a **synthetic** functional rollback; it does **not** prove that the image was cryptographically signed by a trusted build workflow.
- `ghcr-signed-provenance-gate.sh` requires GitHub's signature verifier to validate the actual OCI subject `sha256:acda...`, the exact source SHA `6a204aa...`, `refs/heads/main`, the signer workflow, the GitHub OIDC issuer, and a SLSA provenance predicate. Missing/invalid signatures fail closed. This gate does not sign or deploy anything.
- `.github/workflows/production-immutable-compose-review.yml` runs offline Compose and signature-gate **syntax/negative tests** on PR. Its actual signed-provenance verification job is permitted **only as a manual `workflow_dispatch` on reviewed `main`**; it requires read-only GitHub/GHCR/attestation permissions. It has not been run; **signed provenance is NOT CERTIFIED**.
- Future releases should create trustworthy GitHub artifact attestations with source/workflow identity and signed OCI subject, verified as above. Existing BuildKit `provenance: mode=min` and SBOM metadata are not sufficient to claim signature verification.

## Acceptance gates still open

1. **GitHub Actions target trust:** GitHub Secrets/Variables metadata API returned HTTP 403. Correct `SERVER_HOST`, `SERVER_USER`, `SERVER_PORT`, `QUANGIT_PRODUCTION_HOSTNAME` and `QUANGIT_PRODUCTION_APP_DIR` have not been confirmed. The manual, main-only AWS SSH identity handshake from Draft #362 is still pending. Do not infer the secrets from the production hostname.
2. **Stable Mongo init and OCI config adoption:** Review-only candidate is complete. Actual production Compose transition needs an independently tested plan that cannot recreate MongoDB/Redis accidentally and has a verified restore path.
3. **Signed provenance:** Cryptographic attestation verification remains pending; no positive result is assumed.
4. **CI/PR state:** All changes remain Draft, stacked on #355 → #357 → #358 → #359 → #360 → #361 → #362. Run Fast CI after these changes before any review/merge, and do not auto-merge/deploy while a gate is open.
5. **Production safety:** Fleet autoUpdate remains disabled. The retired `app.quangit.pro` service is intentionally absent and must not be recreated.

**This document and Compose file are review material, not deployment instructions.**
