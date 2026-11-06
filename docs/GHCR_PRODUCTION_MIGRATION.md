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

1. On GitHub-hosted release gate, verify main CI + full post-merge VPS3 lab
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
