# GHCR Production Migration — Stage A: No-Build Compose Preflight

## Scope and state

Issue: #337. The GHCR build pipeline on VPS3 is already certified:
[Build #5](https://github.com/ismd5/myapp/actions/runs/42263436130) published
the main SHA `04cd53c5f35562cbe1e31ffc375c37abdd8ba50d`
at digest
`sha256:f479e144d6da6a53727c486fe2d695e657eab7e94707d981241d36687eccfc90`
and a clean BuildKit imported **7 CACHED** stages from GHCR.

**This stage does not turn on registry-based production deployment.**
Production continues its existing Fleet-gated local-source release path.
It does not change `deploy.sh`, `docker-compose.yml`,
`.github/workflows/deploy.yml`, any production container or persistent volume.

## Proven no-build Compose overlay

The helper `scripts/ci/ghcr-compose-override.sh` accepts only a canonical
40-character commit, canonical 64-hex SHA-256 manifest digest and a NEW output
file. It writes an absolute, mode-0600 override for app,
addon-permissions and vps-manager using the same immutable image.

```bash
tmp="$(mktemp -d)"
bash scripts/ci/ghcr-compose-override.sh \
  --sha 04cd53c5f35562cbe1e31ffc375c37abdd8ba50d \
  --digest sha256:f479e144d6da6a53727c486fe2d695e657eab7e94707d981241d36687eccfc90 \
  --output "$tmp/ghcr-override.yml"
docker compose -f docker-compose.yml -f "$tmp/ghcr-override.yml" config --format json
rm -rf "$tmp"
```

The example only renders Compose config. It does NOT pull, build or start
any container. Do not print the full `docker compose config` in production
logs: it may contain interpolated secrets. Inspect only build fields/image
digest with a local JSON parser.

The **actual production host** runs Docker Compose v2.24.2. In that version,
a second-file `build: null` DOES NOT remove the base build context;
`build: !reset null` DOES. This behavior was verified on VPS1, using
the live Compose file and a temporary override:

- app: image pinned by SHA-256 digest, **no `build`** field.
- addon-permissions: same digest, **no `build`** field.
- vps-manager: same digest, **no `build`** field.
- mongodb, redis and the telemetry-tunnel configuration unchanged.
- No production services were restarted; HTTP 200 and Fleet allowed.

For on-host image verification after an authorized authenticated pull, add
`--verify-local`. This checks Docker image labels for the tested commit,
repository source and `linux/amd64`; it fails closed if the image is absent
or differs. The helper never accepts a token and never authenticates.

## Mandatory next-stage work (NOT activated here)

1. On GitHub-hosted release gate, verify main CI + full VPS3 Lab evidence
   under the [PR reuse policy](CI_POLICY.md#dùng-lại-lab-ci-của-pr-sau-merge--2026-12-07)
   (verified identical-tree PR evidence or a successful post-merge fallback)
   + exact-main successful Portable GHCR Build, including its private digest
   pull, revision check and remote-cache proof. Resolve the **actual** digest
   of that successful build. A mutable tag is NOT sufficient authorization.
2. Grant the production dispatch job `packages:read` only. Transport its
   short-lived `GITHUB_TOKEN` to the authorized SSH command without writing
   it to any tracked file, GitHub logs, VPS shell history or application env.
   Authenticate Docker using a temporary mode-0700 `DOCKER_CONFIG` and remove
   it in all success/error paths.
3. Pull the approved image **before modifying the checkout or stopping app**,
   inspect the immutable digest, revision label, architecture and source.
4. Keep the existing `flock`, Fleet gate, capacity lease, baseline migration,
   MongoDB/Redis readiness, `check:deploy`, app health/readiness and
   release evidence. Do not skip migrations simply because the image is prebuilt.
5. Maintain a known-good previous local image/digest, with a reversible
   Compose override. After the application has changed, rollback must use the
   retained image **without building on VPS1**, subject to the existing
   migration compatibility audit. If incompatible, fail closed and require
   operator recovery rather than starting incompatible old code.
6. Require the release path to reject any residual Compose build context for
   app/addon-permissions/vps-manager (as validated on VPS1 here), and never
   run `docker compose up --build` or `docker compose build` in registry mode.
7. Before activation, validate an isolated Compose deployment with disposable
   MongoDB/Redis on VPS3, then deliberately test health failure, rollback,
   wrong digest, GHCR access denial and offline builder scenarios. Record
   deployment and rollback evidence on PR.
8. Enable production registry mode through a separate reviewed change.
   The user prefers automated merge/deploy once CI and lab pass; the new
   mode must enforce all those guards, not add a manual approval per release.

## Security and operations

- Builder VPS can be replaced with another registered `quangit-builder` role.
  GHCR stores immutable release images and the reusable registry cache.
- VPS1 still needs space for the pulled **running** image and at least the
  previous known-good rollback image; zero VPS1 build cache is the goal.
- An immutable digest plus verified OCI source/revision protects against
  accidental tag drift. For high-assurance image authenticity, add
  verifiable GitHub provenance/attestations to the production gate.
- Never paste a GHCR/PAT token in a chat, commit, runbook or test fixture.
- Never prune production MongoDB/Redis volumes or active rollback images.


## Separate custom images not covered by the app overlay

The existing Compose service `telemetry-tunnel` (profile
`remote-observability`) still has its own independent
`build: ./deploy/observability/ssh-tunnel` Dockerfile. This stage does not
replace that with the application image: doing so would break its distinct
runtime and privilege boundary. The production app deployment only updates
app/addon-permissions/vps-manager, but **claiming zero local builds for the
entire VPS** additionally requires a separately built, verified GHCR artifact
for this optional tunnel and review of Fleet helper/storage builds. Do not
run `docker compose up --build` against all profiles in registry mode.


## Stage B: exact-main GHCR evidence and short-lived read credentials

**Implemented in Draft PR #338; NOT connected to live deploy.**

- The GHCR builder first completes private digest pull, source revision
  verification and a fresh-BuildKit remote cache proof. Only then does it
  create `quangit-ghcr-release.json` with `{sha, digest, run_id}` and upload
  a run-scoped GitHub Actions artifact named `quangit-ghcr-release-<sha>`.
- `scripts/ci/ghcr-release-gate.sh` checks the current main SHA, identifies
  the matching trusted `workflow_dispatch` run and verifies its required
  publish, digest, cache, manifest-creation and artifact-upload steps PASS.
  It downloads **that exact run's** artifact using `gh run download` and
  validates SHA, run ID and canonical immutable digest, then outputs
  `approved=true`, `sha`, `build_run_id` and `digest` for later
  release jobs. Missing/stale/incorrect artifacts **fail closed**.
- `scripts/ci/ghcr-pull-verified.sh` accepts only the previously approved
  SHA and digest, a GitHub login and a NEW absolute override file path.
  The token is supplied **on stdin** by a privileged trusted caller, not on
  argv or in application environment files. The script creates temporary,
  private `DOCKER_CONFIG`, authenticates with `docker login --password-stdin`,
  pulls by digest for `linux/amd64`, confirms image source, OCI revision and
  platform, then writes the `!reset null` no-build Compose overlay. The
  authentication directory is removed on success and errors.
- These scripts never stop/start services, checkout branches, migrate a
  database or modify Fleet. Unit tests use mocked Docker and GitHub API,
  including negative tests for malformed SHA/digest, untrusted actor,
  missing cache proof, wrong run-scoped artifact, authentication denial
  and wrong image revision/source/architecture.

**Security limits:** A run-scoped artifact ties the digest to a trusted
workflow, but is not a cryptographic image signature or attestation.
Do not infer that a registry tag cannot be moved, and do not enable
production pull solely because these scripts pass mocked tests. The final
deployment workflow must give its gate job `actions:read`, its GHCR auth
step `packages:read`, and must validate the real artifact and OCI digest
using GitHub's short-lived job token. Add formal provenance verification
when necessary.

**Remaining before activation:** Real authenticated GHCR pull from an
isolated VPS3 deployment job, Compose startup/readiness against disposable
MongoDB/Redis, failure injection and migration-compatible rollback without
builds on VPS1. Preserve Fleet, capacity lease, vps-manager state sync
and production readiness in any future deploy implementation.

## Stage C — certified live, 7 November 2026

GitHub [Build #42340290643](https://github.com/ismd5/myapp/actions/runs/42340290643), exact main `b851379fa3f09b6f9eca0d05b477e61dd34b7aea`, SUCCESS:

- GHCR immutable digest pull; 7 CACHED stages from a new BuildKit.
- Disposable App/MongoDB/Redis internal network, no published host ports.
- Real health/readiness PASS; normal migration compatibility PASS.
- Injected incompatible applied migration BLOCKED rollback as designed.
- Injected unhealthy candidate failed readiness; restoring the *same
  known-good image digest* without local build restored readiness.
- Marker `STAGE_C_GHCR_LAB_PASS` in build log. Only run-scoped containers,
  networks, temporary files/volumes were cleaned.

**This is not yet proof of safe cross-version rollback after a production
migration.** That remains a prerequisite for changing VPS1.

## Stage D — live GHCR private pull proof pending

This PR inserts an actual authenticated `ghcr-pull-verified.sh` step on the
trusted builder between Stage C and the per-run release manifest export.
It uses the short-lived GitHub job token on stdin and transient Docker
credentials, checks OCI revision/source/amd64, and verifies Compose removes
all three application build contexts. GHCR release gate requires Stage C,
Stage D and the manifest upload to PASS for the exact SHA and run ID.

Unit tests cover invalid SHA/digest, wrong actor, missing Stage C/Stage D,
bad manifests, failed auth and wrong OCI metadata, but use mock credentials.
The real new Stage D credential check only becomes testable after CI-only
infrastructure is merged and GHCR Build runs on main. No production deploy
path is changed by this PR.

**Production activation remains separate**: preserve Fleet, database and
migration safety, readiness, the previous known-good image and build-free
cross-version rollback. Do not disable current source-based deploy yet.

## Stage E1: independent GHCR evidence consumption (CI only)

The Stage D builder passes private digest pull, disposable App/Mongo/Redis health
and same-digest no-build recovery, then publishes a run-scoped SHA/digest artifact.
Those checks are **not sufficient** to authorize VPS1 deployment by themselves.

`.github/workflows/ghcr-release-evidence.yml` is a GitHub-hosted,
read-only `workflow_dispatch` consumer of the **completed** GHCR build. A
separate GitHub-hosted dispatcher job starts the consumer **only after** the
Docker-privileged build (Stage C and D proofs included) succeeds, passing
its exact source SHA and build run ID. The consumer verifies a trusted main
SHA and runs `ghcr-release-gate.sh` with
`GHCR_GATE_EXPECTED_RUN_ID`. This prevents silently selecting a newer,
unrelated successful build for the same SHA. The gate checks the current exact
main, builder verification steps, and the manifest downloaded from the original
run, then emits an independent `quangit-ghcr-independent-<sha>` artifact
containing SHA, digest, originating build run ID and consumer run ID.

The consumer has `contents: read` and `actions: read`; it does **not**
access Docker, GitHub packages, production SSH, Fleet, backups or deployment
credentials. Neither success of this consumer nor existence of its artifact
automatically enables production registry mode.

**Observed regression:** After PR #342 merged, Build #9 (`42347251856`)
completed successfully with its release proof artifact, but no independent
consumer run appeared. The original `workflow_run` trigger did not establish
a usable post-build certificate. The explicit hosted dispatcher is designed
to close that gap; real end-to-end verification remains mandatory.

### Remaining Stage E acceptance

1. Observe an actual postmerge `workflow_dispatch` independent consumer success,
   verifying the build ID and SHA/digest in its run-scoped artifact.
2. Prove rollback between **two different immutable GHCR digests** using an
   isolated MongoDB and a migration compatibility audit. An incompatible
   database must prevent booting the prior image; a compatible database must
   recover prior health/readiness with `--no-build`.
3. In a **separate** guarded activation PR, have the production controller
   require exact-main CI, VPS3 lab, GHCR build and the independent consumer
   certificate. Preserve Fleet, capacity lease, migration audit, previous
   runtime image, app and vps-manager readiness, and non-build rollback.
4. Confirm VPS1 sufficient capacity for candidate and known-good images,
   scoped short-lived registry access, and no implicit Compose build.
   Never run image or cache garbage collection that deletes an in-use or
   retained rollback image.

No changes in this stage to `deploy.sh`, live `docker-compose.yml`,
the production deployment workflow, production credentials or database.
