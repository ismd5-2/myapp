# #356D2 — Private GHCR digest full-stack replay (GitHub-hosted lab only)

**Draft / non-production.** This workflow does not authorize production deployment, Fleet auto-update, PR merge, database migration or changing GitHub deployment SSH settings.

## Why this is a separate gate

Draft #359 demonstrated App + VPS Manager baseline → candidate → rollback using two locally cached images with a synthetic, isolated MongoDB/Redis stack. Draft #360 then proved the production GHCR image's real private OCI index and linux/amd64 child manifest using a short-lived GitHub Actions `packages:read` token, and corrected the containerd image-store identification bug.

Remaining evidence: reproduce the same application+worker rollback using **actual private registry downloads pinned by immutable OCI digest**, not local cached image IDs or mutable Docker tags.

## Safe test design

The new `.github/workflows/ghcr-private-fullstack-replay.yml` runs on same-repository PRs only. Both jobs run on disposable **GitHub-hosted** Ubuntu runners. Permissions are limited to `contents:read` (offline safety) and `contents:read, packages:read` (private GHCR test). Short-lived `GITHUB_TOKEN` is used by the Docker login action exclusively on the throwaway runner.

The wrapper `scripts/ci/ghcr-private-fullstack-replay.sh` refuses local execution, AWS production devices, self-hosted runners, non-PR contexts, missing Docker, unsafe project identity, or low disk space. It never builds, pushes, uploads a GitHub Actions artifact, changes Cloudflare, uses production SSH or mounts production secrets.

It independently hashes registry OCI raw manifest bytes and pulls exactly four digest-pinned images on the disposable runner:

| Role | Immutable source |
| --- | --- |
| Baseline App + Worker | `ghcr.io/ismd5/myapp@sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660` (release `b851379fa3f09b6f9eca0d05b477e61dd34b7aea`) |
| Candidate App + Worker | `ghcr.io/ismd5/myapp@sha256:acda4069842eb354050dfa671e65f1befc02ac16db6a2cb3246878a680c9ece9` (release `6a204aa0a300935c694afb286788cbf0982087e5`) |
| MongoDB 7.0.45 | `docker.io/library/mongo@sha256:8bb4442761a63a8dda452744082cdac9644b429807eb977b42324a63cef59ca4` |
| Redis 8.10.3 | `docker.io/library/redis@sha256:21090af93f8324db2f0f0f4f38a7c60369d47d917e000c3423d89d2ae2883537` |

The baseline SHA has a successful historical main-build workflow [42340290643](https://github.com/ismd5/myapp/actions/runs/42340290643). The candidate SHA's trusted historical build and independent private OCI manifest was verified by [42507722582](https://github.com/ismd5/myapp/actions/runs/42507722582).

The workflow checks source revision labels on the downloaded App/Worker images, exact architecture and MongoDB/Redis runtime version. If private pull, digest hashing, image provenance, host resource availability or any verification fails, it **stops without running** the test stack.

The wrapper then calls the prior `isolated-fullstack-rollout-lab.sh`, with its output allowed under the ephemeral host's `/tmp/qit356c-lab-<project>` (newly permitted in this phase). The isolated lab uses uniquely prefixed Compose names, Docker `internal:true` networking with no published ports, synthetic secrets and separate named MongoDB/Redis/upload volumes, and verifies:

- baseline App and VPS Manager healthy, internal readiness HTTP 200;
- candidate App and VPS Manager healthy after *only* application-container recreation;
- rollback both App and Worker to the baseline pinned image;
- MongoDB and Redis **container IDs unchanged** across stages;
- synthetic MongoDB document, Redis key, uploaded file preserved after each stage;
- all test-specific containers/volumes removed on completion, without touching other projects.

The job writes only nonsecret status/digest identifiers to GitHub Job Summary. GitHub Actions artifact storage is currently exhausted: the job intentionally does **not** upload any artifact.

## Limitations and remaining acceptance

This tests historic trusted image binaries on synthetic data in a disposable Github-hosted runner. It **does not** test the current Draft PR application code as a release image, true production database contents, real user login/write permissions, or production Nginx/Fleet routing. It is not a substitute for matching the live AWS Compose data-plane contract, which is still intentionally blocked by the fail-closed guard. A synthetic full-stack rollback cannot guarantee a rollback of irreversible production schema migrations.

Required before safe auto-deploy: this workflow green, provenance/signature policy, canonical production Compose with exact immutable image reference and protected volumes, non-mutating GitHub Actions AWS target handshake, Fast CI, and explicit merger/deployment approval. Until then the Draft PR stack #355 → #357 → #358 → #359 → #360 stays unmerged and Fleet `autoUpdate=false`.
