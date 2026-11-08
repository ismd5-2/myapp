# Phase #356C — isolated full-stack rollout and portable image identity

**Status:** Successful synthetic lab evidence and review-only CI helpers. **Not approved for production deployment.**

## Scope and proof, 8 November 2026

Production `quangit.pro` already serves from AWS EIP `54.251.95.15`. Its current live source release is `6a204aa0a300935c694afb286788cbf0982087e5`. MongoDB still uses actual version **7.0.45** with container `nofile=65536`. The Git checkout's default Compose remains incompatible with the actual running production data-plane Compose. Draft PRs #355, #357 and #358 are unmerged.

### Real four-service rollout rehearsal on `quangpro`

`scripts/ci/isolated-fullstack-rollout-lab.sh` was run **twice** on the authorized `quangpro` lab VPS (Ubuntu 24.04, x86_64). The final run, with network/upload/image-identity checks, completed:

```
INTERNAL_NETWORK_NO_PUBLISHED_PORTS_PASS
DB_PRIMARY_READY_ON_INTERNAL_NETWORK
LAB_STACK_HEALTH baseline app=healthy worker=healthy
SYNTHETIC_DB_REDIS_PERSISTENCE_PASS baseline
SYNTHETIC_UPLOAD_VOLUME_PERSISTENCE_PASS baseline
INTERNAL_APP_READY_HTTP_200
LAB_STACK_HEALTH candidate app=healthy worker=healthy
SYNTHETIC_DB_REDIS_PERSISTENCE_PASS candidate
SYNTHETIC_UPLOAD_VOLUME_PERSISTENCE_PASS candidate
INTERNAL_APP_READY_HTTP_200
LAB_STACK_HEALTH rollback app=healthy worker=healthy
SYNTHETIC_DB_REDIS_PERSISTENCE_PASS rollback
SYNTHETIC_UPLOAD_VOLUME_PERSISTENCE_PASS rollback
INTERNAL_APP_READY_HTTP_200
LAB_FULL_STACK_APP_WORKER_MONGO_REDIS_ROLLOUT_ROLLBACK_PASS
ISOLATED_STACK_CLEANUP_PASS
```

The test used **two locally cached, different application image config IDs** as baseline and candidate; both App and VPS Manager moved between them. Only App and VPS Manager were recreated. Both MongoDB and Redis container IDs remained identical throughout; the script checked persistent synthetic records, Redis keys, and an uploaded file across all three stages. All services stayed on a Docker `internal:true` network, with **no published ports**. A new replica-set MongoDB 7.0 and Redis 8.10 were used with random synthetic secrets; production data and secrets were never copied. The script removed only its namespaced containers and volumes at the end and confirmed cleanup.

**Re-running on another lab:** provision **locally cached** tested baseline/candidate App image IDs, a MongoDB 7.0 image ID and a Redis 8 image ID. Supply `QIT_LAB_BASE_APP_IMAGE`, `QIT_LAB_CANDIDATE_APP_IMAGE`, `QIT_LAB_MONGO_IMAGE`, `QIT_LAB_REDIS_IMAGE`, and optionally `QIT_LAB_EXPECT_HOST`, `QIT_LAB_PROJECT` and `QIT_LAB_OUTPUT_DIR`. The script *requires* a dedicated `qit356c...` namespace, checks name collisions and free space, never pulls images and aborts rather than sharing an existing project. No production hostname or SSH credentials are necessary.

The separate MongoDB **7.0.45 → 8.0.34 → logical restore to 7.0** synthetic-data rehearsal remains in Draft #358. Its results do not imply approval of a production data-plane major-version migration.

### Portable Compose review-only example

`docs/examples/quangit-production-portable.review.json` was created from the *current resolved AWS Compose* using the secret-free generator in Draft #358. It carries the same four services, named volumes, MongoDB `nofile=65536`, and required placeholders for all **137 application/worker environment values**. It replaces image and sensitive host-specific bind sources with required placeholders. All known credentials and server-specific paths were screened; the example passed:

```bash
docker compose -f docs/examples/quangit-production-portable.review.json config --no-interpolate --quiet
```

It is intentionally under `docs/examples/`, is **not a default Compose file**, has no populated credentials or OCI image references and **must not** be run with `up`. Any eventual authoritative Compose requires secure runtime environment provisioning, real digest pinning, a tested source/GHCR contract and separate volume/DB acceptance.

### OCI manifest digest ≠ image config digest

`scripts/ci/production-oci-image-lock.py` introduces a read-only, **fail-closed** manifest-lock policy.

- An image's **local Docker config ID** (`docker image inspect .Id`) proves what is present on a host; it does **not** establish that a remote OCI manifest is available on GHCR or Docker Hub.
- A deployable lock must provide a full `registry.example/repo@sha256:<manifest>`, a separate `config_digest`, platform and exact runtime version (MongoDB only 7.0.x or explicitly approved 8.0.x; Redis 8.x; App/Worker the target release SHA).
- The checker **rejects when manifest digest equals config ID** as a likely pseudo-pin, and requires App+Worker to share one immutable image. A lock cannot be validated from tags such as `mongo:8`.
- `--validate-only` and `--fixture-inventory` do not contact production Docker. Their results are **NOT proof of registry availability**.
- `--verify-live` first fetches the actual registry manifest bytes via `docker buildx imagetools inspect --raw`, verifies the SHA-256 digest, then compares live container image IDs, platform, health and runtime versions. It fails closed if authentication/registry access is unavailable. It does not deploy or pull images.

**No real OCI registry manifest digest has been certified in this phase.** The current AWS migration image tags and locally displayed `RepoDigests` cannot be treated as validated portable release pins; a real registry-backed release manifest and target-side verification are still required.

## Tests and remaining gates

- Python syntax/Bash syntax: PASS.
- **32/32** targeted unit/deployment regression tests: PASS (including seven new OCI/lab/template tests).
- Read-only AWS production target Compose guard: **BLOCKED as designed** (root Compose lacks the MongoDB nofile contract).
- AWS production/Standalone: HTTPS 200; production release and Fleet auto-update policy unchanged.
- **Not tested:** production user logins/writes, real user data on lab, cross-region restore, GHCR signature/provenance, live OCI manifest verification, full production CI run, production GitHub SSH target switch, in-place MongoDB 8 upgrade, or an actual AWS deploy.

### Required next phase #356D
1. Publish and verify trusted, immutable OCI manifests for App/Worker and database images (appropriate GitHub Actions CI and image signatures).
2. Connect the reviewed Compose design to a single release/rollback contract, **without** replacing existing MongoDB/Redis volumes.
3. Test a build-and-deploy pipeline with those immutable digests on an isolated lab, including actual authenticated app paths, cleanup and data-plane compatibility.
4. Pass Fast CI, approve/update GitHub Actions target settings and verified SSH host key, and only then merge the stacked Draft PRs and re-enable Fleet `autoUpdate`.

References: Issue #356; prerequisite Draft PRs #355, #357, #358. No automatic merge/deploy authorization is implied.
