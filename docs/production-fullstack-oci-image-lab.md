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

The test used **two locally cached, different application Docker image identities** as baseline and candidate; both App and VPS Manager moved between them. Only App and VPS Manager were recreated. Both MongoDB and Redis container IDs remained identical throughout; the script checked persistent synthetic records, Redis keys, and an uploaded file across all three stages. All services stayed on a Docker `internal:true` network, with **no published ports**. A new replica-set MongoDB 7.0 and Redis 8.10 were used with random synthetic secrets; production data and secrets were never copied. The script removed only its namespaced containers and volumes at the end and confirmed cleanup.

**Re-running on another lab:** provision **locally cached** tested baseline/candidate App image IDs, a MongoDB 7.0 image ID and a Redis 8 image ID. Supply `QIT_LAB_BASE_APP_IMAGE`, `QIT_LAB_CANDIDATE_APP_IMAGE`, `QIT_LAB_MONGO_IMAGE`, `QIT_LAB_REDIS_IMAGE`, and optionally `QIT_LAB_EXPECT_HOST`, `QIT_LAB_PROJECT` and `QIT_LAB_OUTPUT_DIR`. The script *requires* a dedicated `qit356c...` namespace, checks name collisions and free space, never pulls images and aborts rather than sharing an existing project. No production hostname or SSH credentials are necessary.

The separate MongoDB **7.0.45 → 8.0.34 → logical restore to 7.0** synthetic-data rehearsal remains in Draft #358. Its results do not imply approval of a production data-plane major-version migration.

### Portable Compose review-only example

`docs/examples/quangit-production-portable.review.json` was created from the *current resolved AWS Compose* using the secret-free generator in Draft #358. It carries the same four services, named volumes, MongoDB `nofile=65536`, and required placeholders for all **137 application/worker environment values**. It replaces image and sensitive host-specific bind sources with required placeholders. All known credentials and server-specific paths were screened; the example passed:

```bash
docker compose -f docs/examples/quangit-production-portable.review.json config --no-interpolate --quiet
```

It is intentionally under `docs/examples/`, is **not a default Compose file**, has no populated credentials or OCI image references and **must not** be run with `up`. Any eventual authoritative Compose requires secure runtime environment provisioning, real digest pinning, a tested source/GHCR contract and separate volume/DB acceptance.

### OCI index, platform manifest, config digest and Docker image ID

The read-only OCI verifier must distinguish four identities. A Docker `image inspect .Id` is **not always the image config digest**. With a containerd image store, Docker can report the OCI **index digest** as the image ID.

- The immutable `oci_ref` pins the remote OCI manifest/index bytes (verified by SHA-256).
- A linux/amd64 index points to a distinct platform-specific OCI child manifest; the child's `config.digest` is the independent OCI config digest.
- `docker_image_id` is exactly the identifier reported by Docker for the running image; it is allowed to equal the verified OCI index digest on containerd.
- The revised `production-oci-image-lock.py` checks the index, child and config digest separately, then compares Docker's `.Id`, descriptor digest (when present), health, platform and release version. Legacy stores without a descriptor must identify the verified config digest.
- Offline `--validate-only`/`--fixture-inventory` check schema and contract only. Remote private GHCR requires explicitly authorized read-only registry credentials; denial is fail-closed.

**Verified public registry data on lab `quangpro`:** MongoDB 7.0.45 OCI index `sha256:8bb4442761a63a8dda452744082cdac9644b429807eb977b42324a63cef59ca4` maps to config `sha256:bf46c3fd4f186a3569a6c8d180ee6f55e46cc81e98c0cadaee2f56718c84979f`; the pinned Redis 8.10.3 OCI index `sha256:21090af93f8324db2f0f0f4f38a7c60369d47d917e000c3423d89d2ae2883537` maps to config `sha256:9722accf3e8eeaeb7cd74a86256d6a41b83deb44d508c2988c8e5776bfdb7694`. Both index/child raw manifests were fetched and hashed; neither is guessed from a mutable tag.

**Private GHCR:** A trusted GitHub Actions release artifact exists for production SHA `6a204aa` (run `42385565642`, OCI index `sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9`), but a fresh independent **private** registry read needs a short-lived token in GitHub Actions. This phase does not present the GitHub artifact alone as fresh registry proof.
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
