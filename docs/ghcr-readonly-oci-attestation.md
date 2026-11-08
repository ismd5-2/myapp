# Issue #356D1 — Trusted GHCR release OCI verification without deployment

**Status: Draft, read-only, not a production release authorization.** This change is stacked on Draft #359; it does not merge, build, publish, deploy, pull images, or mutate production Docker/Compose/DB.

## Evidence inspected on 9 November 2026 (Bangkok timezone)

QuangIT production `quangit.pro` is serving HTTPS 200 from AWS `54.251.95.15`, release `6a204aa0a300935c694afb286788cbf0982087e5`, with Fleet `autoUpdate=false` (revision 3). `app.quangit.pro` is independent and healthy.

The verified GitHub Actions release artifact is attached to the original trusted main workflow:

- Repository: `ismd5/myapp`
- Run: `42385565642`
- Source SHA: `6a204aa0a300935c694afb286788cbf0982087e5`
- Original artifact: `quangit-ghcr-release-6a204aa0a300935c694afb286788cbf0982087e5`
- Historical GHCR index: `ghcr.io/ismd5/myapp@sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9`
- Original build workflow, independent release-evidence consumer, and read-only admission workflow all completed successfully. The build job contained successful exact-SHA verification, private digest pull, cache inspection, App/Worker rollback, manifest export and upload.

The artifact ZIP itself was downloaded via the GitHub connector and its SHA-256 matched GitHub's reported artifact digest. Its contents bind exactly the source SHA, OCI index digest and run ID. This is GitHub **release artifact evidence**, not a fresh private registry manifest read.

An anonymous `docker buildx imagetools inspect --raw` from `quangpro` was denied by GHCR's private registry permissions. No production credential was copied to the lab.

## Docker image store identity bug corrected

Docker `.Id` is not uniformly a config digest:

- On `quangpro` Docker 29 with the containerd snapshotter, MongoDB 7.0.45 `.Id` is **the OCI index digest** `sha256:8bb4442761a63a8dda452744082cdac9644b429807eb977b42324a63cef59ca4`. Its linux/amd64 child **config** digest is **different**: `sha256:bf46c3fd4f186a3569a6c8d180ee6f55e46cc81e98c0cadaee2f56718c84979f`.
- The actually running Redis 8.10.3 index is `sha256:21090af93f8324db2f0f0f4f38a7c60369d47d917e000c3423d89d2ae2883537`, while its child config digest is `sha256:9722accf3e8eeaeb7cd74a86256d6a41b83deb44d508c2988c8e5776bfdb7694`. The mutable `redis:8.10.3` tag resolved to a **different** index when checked: pin by immutable digest, not tag.
- Both original pinned OCI index manifests and their amd64 child manifests were fetched from Docker Hub, separately hashed, and verified. No image pulls or container changes were needed.

The corrected `production-oci-image-lock.py` schema v2 differentiates `oci_ref`, `docker_image_id`, `oci_config_digest`, architecture and runtime version. The verifier permits Docker's image ID to equal the **verified OCI index digest** on containerd, but requires a separate config digest in the platform child. It also supports legacy stores whose ID matches the actual config digest, and fails closed on incorrect Docker descriptor, image ID or runtime version.

**Important:** This corrects a false assumption in Draft #359; the previous schema must NOT be used unchanged for production admission.

## Independent private GHCR verification job (no deploy)

`.github/workflows/ghcr-readonly-oci-attestation.yml` is triggered by an in-repository PR changing the OCI verification code.

It uses only these job permissions: `contents:read`, `actions:read`, `packages:read`. It **does not request** production SSH/Cloudflare secrets or GitHub `packages:write`. The workflow:

1. Runs deterministic Python and Node unit tests without accessing the registry.
2. Verifies the exact pre-existing successful build run/commit from the GitHub Actions API and downloads its original run-scoped artifact with `actions/download-artifact@v4`.
3. Authenticates to the **private** GHCR using a short-lived GitHub Actions token, via `docker/login-action@v4`. It never copies a token onto `quangpro` or AWS.
4. Reads only the raw OCI index and linux/amd64 child manifest. Hashes both, checks the independent config digest and writes an ephemeral JSON proof on the GitHub runner. Its metadata is recorded in the **GitHub Job Summary**, without uploading an Actions artifact. Any denied registry access, missing source artifact, changed SHA/digest or missing required original workflow step causes a FAIL.
5. **Never** builds or pulls application layers, runs `docker compose up`, deploys, changes Fleet, edits DNS or touches production.

The workflow is specifically a historical smoke of the currently running production release. It is **not** a general automatic release promotion and does not certify the unmerged PR itself as deployable.

### Artifact storage quota handling

The initial PR read-only workflow run [42507324516](https://github.com/ismd5/myapp/actions/runs/42507324516) reported **PASS** for private OCI index+child+config verification using the short-lived GHCR token, but its *optional* `actions/upload-artifact` step failed because GitHub Actions artifact storage quota was exhausted. The verification itself was successful. The revised workflow records the same **nonsecret** SHA/index/child/config metadata in `GITHUB_STEP_SUMMARY` instead; no deletion of historical artifacts or quota upgrade is required. This workflow must be re-run to obtain a fully green result.

## Remaining gates before auto-deploy

- [ ] Wait for the read-only GitHub PR job to report SUCCESS and publish its independent manifest/config evidence (or resolve permitted `packages:read` access without sharing credentials).
- [ ] Establish package OCI signature/provenance validation policy; current upstream workflow has BuildKit `provenance: mode=min` and `sbom: true`, but this does not by itself prove an authenticated signature.
- [ ] Adopt and lab-test the canonical portable production Compose; current root Compose **still fails** the strict safety guard due to MongoDB data-plane/ulimit drift.
- [ ] Execute a private registry-backed App/Worker deploy and rollback in lab using signed exact image digests; the earlier lab test used cached image IDs, not GHCR private pulls.
- [ ] Run Fast CI and verify GitHub Actions AWS target/secrets through a nonmutating handshake. No merging or production deploy until complete.
- [ ] Keep Fleet `autoUpdate=false` until all gates are satisfied and approved.

References: GitHub Issue #356; Draft PRs #355, #357, #358 and #359.
