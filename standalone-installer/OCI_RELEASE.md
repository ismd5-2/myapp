# ISMD5 Standalone — Phase 10 OCI image release gate

**2026-11-04 update:** no image publication is authorized by Draft PR #310.
The main-head gate now authenticates a read-only GitHub API request with its
step-scoped token, preserving credentialless checkout. See
[consolidated acceptance](REMAINING_ACCEPTANCE.md) for the dependency patch,
current CI requirements and the main-only release-path blocker.

**Status: implementation and mocked security tests only; no live build or published image.**

This is *separate from* the repository's existing production deployment and VPS Fleet / Load Balance. It does not publish when a commit is pushed, a pull request is opened, or regular CI succeeds. Do not merge Draft PR #310: merging to `main` can trigger the existing production deploy pipeline independently of this feature.

## Publication requirements for new builds

1. Select the approved source for this release. The workflow reads the GitHub repository, numeric ID and visibility. See [GitHub setup](GITHUB_PRIVATE_RELEASE.md) for evidence transport on public and private repositories.
2. Review the exact commit, pinned base images, distribution host and package permissions. Leave `ISMD5_STANDALONE_RELEASE_ENABLED` unset or false until the external approval process is ready. The Ed25519 publisher key stays off the runner.
3. After separate authorization, dispatch `.github/workflows/standalone-image-release.yml` manually on current main. Provide the exact SHA, confirmation, short-lived publication permit, approved image digests, distribution host and evidence transport. The job checks the permit and required CI before publishing.
4. The Linux amd64 app image uses `ghcr.io/<owner>/<repo>-standalone` in lowercase. Verify the receipt and both Sigstore proofs. Use the immutable digest when installing. Historical images and attestations keep their original names and issuers.

Any image pushed before a later attestation step fails is an **unapproved registry artifact** and must not be installed. Requires manual registry cleanup/review; do not claim automatic rollback.

## Offline gate / test commands

```bash
python3 -m unittest discover -s standalone-installer/tests -p test_oci_release.py -v
node --test test/unit/standaloneOciRelease.test.js
```

This fixture suite uses temporary local Git repositories and simulated verification responses. It does not establish cryptographic provenance itself, build a Docker image, contact GHCR or create GitHub Releases. The actual `gh attestation verify` command is only trusted in an approved live workflow after it succeeds against real registry/GitHub attestation data.

## Output and following gates

An attested app image is *not* a complete standalone release. Phase 9's separately protected Ed25519 publisher statement must be created and signed after the three real OCI digests and release ZIP hashes are known. Recheck actual MongoDB/Redis registry digests and upstream provenance rather than trusting the manually supplied image references. Do not set `readyToDeploy` until runtime MongoDB/Redis/auth, HTTPS/aaPanel, backups and full restore have passed on a **new disposable VPS explicitly authorized** for testing. VPS 3 was deleted; VPS 1/2 are not lab targets.

Documentation for version-dependent GitHub/Docker features:

- https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations
- https://cli.github.com/manual/gh_attestation_verify
- https://docs.docker.com/build/ci/github-actions/attestations/

## Phase 11 packaging note

`standalone-installer/release_publisher.py` consumes the **actual** Phase 10 image receipt and independently verified release ZIP; it creates a private unsigned/signable statement v2 that also binds the standalone Dockerfile and all Phase 10 source checksums. An external signer and independently trusted Ed25519 public-key digest are required before `--seal` and `--verify`. The receipt is not a cryptographic attestation: `--verify --require-oci` invokes `gh attestation verify` again for the app image. No GHCR build, image upload or public installer URL has occurred. Upstream MongoDB/Redis provenance, runtime and restore remain pending. See [PUBLISHER.md](PUBLISHER.md).

## Phase 15 — exact-Draft-PR full-source image build PREVIEW, no publication

The separate [BUILD_PREVIEW.md](BUILD_PREVIEW.md) introduces an isolated GitHub Actions workflow `.github/workflows/standalone-image-preview.yml` triggered **only** for Draft PR #310's exact same-repository branch by `pull_request` event. It checks out the precise SHA and attempts a complete `standalone-installer/Dockerfile.release` build using a digest-pinned official Node 22 Alpine base **without pushing or exporting the image**. The job has only `contents: read`, no credentials or privileged environments, no GHCR login, no deploy, no upstream image attestations and no production callbacks. The existing `standalone-image-release.yml` remains **main-only/manual and disabled**; do not merge the PR to enable it. A successful preview is NOT a signed image release, registry availability or runtime acceptance. The actual GitHub job result must be checked separately after this PR synchronization.

## Phase 15.1 trigger adjustment — conflicting Draft PR, 2026-11-04

**Supersedes the preceding preview-trigger paragraph:** GitHub API confirmed PR #310 currently `mergeable=false`, `mergeable_state=dirty` against `main`; GitHub skips `pull_request` workflows when a PR has merge conflicts. The strictly non-publishing **preview-only** workflow therefore listens to **`push` on the exact feature branch** `feat/standalone-installer-core-dryrun`, NOT `main`, and first queries GitHub's PR API with a read-only token to ensure PR #310 is still open+Draft and its current HEAD matches the pushed commit. That token is scoped to the gate step; checkout does not persist credentials, and Docker Buildx still has `push:false` / `load:false` / no secrets. This is a Git code-push **trigger**, not an OCI image push. A valid full-source GitHub build has still not been observed unless the separate Actions run explicitly reports success. The conflicting PR remains Draft, and no merge/rebase against `main` or production deployment is authorized. See [BUILD_PREVIEW.md](BUILD_PREVIEW.md).
