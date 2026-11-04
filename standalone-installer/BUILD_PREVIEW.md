# QuangIT Standalone — Draft PR #310 build-only preview

**Status: independent build validation only; no deployment, no OCI release and no registry publication.**

This temporary workflow addresses the source-access problem discovered on the authorized `quangpro` disposable lab. The repository `issha-1/myapp` is private, and `git ls-remote https://github.com/issha-1/myapp.git` on `quangpro` with `GIT_TERMINAL_PROMPT=0` cannot authenticate. We have **not** placed a GitHub PAT, deploy key or production credential on the VPS. Anonymous GHCR access to the hypothetical standalone package returned 403, which does *not* demonstrate that a package does not exist.

The Phase 10 official OCI release workflow `.github/workflows/standalone-image-release.yml` is intentionally limited to a manually approved `main` commit, so it cannot be used to publish the unmerged Draft PR build. Merging Draft PR #310 would independently enable unrelated production CI/deployment and is prohibited during lab work.

## Temporary private PR build check

`.github/workflows/standalone-image-preview.yml` runs on the `pull_request` **synchronize/opened/reopened** event, but its job explicitly requires ALL of the following: PR number **310**, Draft state, same-source repository `issha-1/myapp`, and branch `feat/standalone-installer-core-dryrun`. It only requests `contents: read`. It checks out the exact PR head SHA with `persist-credentials:false`, verifies clean Git status and builds the real `standalone-installer/Dockerfile.release` using Docker Buildx and its declared `package-lock.json`.

The Buildx step explicitly uses `push:false`, `load:false`, `provenance:false`, `sbom:false`, `no-cache:true`, `linux/amd64`, and a digest-pinned official Node 22 Alpine base. There is no Docker Hub/GHCR login, image artifact upload, environment/release signing key, SSH, Docker Compose up, production endpoint, or `workflow_dispatch`/`workflow_run`/`push` trigger in this workflow. The built image exists only inside the ephemeral GitHub Actions builder, not as an installable or attested release.

Base image index observed from Docker Hub on 2026-11-04 using live Docker Buildx:

`docker.io/library/node:22-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914`

The index's `linux/amd64` child manifest was `sha256:025b8e975a61d94e33abeafaad1255ef44e4898cf1a1b6446860009c72e6d284`. **This observed digest is not independent publisher authorization or supply-chain verification**, and it must be reviewed again for any official release.

## Actual runtime-layer test on `quangpro`

The authentic `Dockerfile.release` prefix (through `WORKDIR`) was copied into a private review test under `/tmp/quangit-standalone-readonly-lab-20261104`, combined with read-only executable/version probes, and built from the pinned Node base on `linux/amd64` using `docker build --pull --no-cache`. This tested the actual Alpine package-install command:

```dockerfile
RUN apk add --no-cache chromium git bash nano python3 php84 php84-cli \
    && ln -sf /usr/bin/php84 /usr/local/bin/php
```

The image build **passed**, installing ~824.4 MiB of container packages. The second non-root smoke run under `UID 65534`, `--network none`, read-only filesystem, no caps, no-new-privileges, and resource limits returned `NODE_RELEASE_BASE_SMOKE_PASS` with observed versions:

- Node.js 22.23.4; npm 10.9.9
- PHP 8.4.27; Python 3.14.10; Git 2.54.0
- `/usr/bin/chromium-browser` installed and executable; browser rendering itself was **not** exercised.

The initial post-build inspection used an unsupported `.Config.User` template key and aborted before the container smoke. A later corrected inspection and smoke succeeded. Only the named local probe image was removed; no broad `docker image prune` or host cleanup was executed. The final Docker inventory showed **0 containers, 0 volumes, and 0 tagged images** (BuildKit may retain cache). **No private QuangIT source/image, MongoDB, Redis, HTTPS or backup operation was run on the lab**.

## Verification and remaining gates

```bash
node --test test/unit/standaloneImagePreview.test.js
```

This checks the workflow's static no-push/no-secrets/ref constraints. It **does not** replace the actual GitHub Actions build result. Inspect the run attached to Draft PR #310 after this workflow file is committed. Success only means the image can be built from the checked-out source at that SHA, not that it can safely run, migrate data, authenticate MongoDB/Redis, or serve HTTPS.

Before building a release for actual `quangpro` deployment: capture a **successful full-source preview build at exact SHA**; obtain an approved app OCI digest and GitHub attestation via a separately reviewed, production-isolated publication path; independently validate official MongoDB/Redis image digests; sign and verify the ZIP bundle against its trust root; then stage the real Compose project and perform authenticated readiness, Nginx/TLS and isolated backup/restore acceptance. **Leave PR #310 Draft, do not merge or mark it Ready.** No VPS1/VPS2, Fleet, Load Balance or production changes are authorized.
