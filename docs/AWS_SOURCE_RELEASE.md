# AWS source releases

Production `quangit.pro` uses the source-build deployment mode on Ubuntu AWS
`ip-172-31-31-107` (`54.251.95.15`). GitHub `deploy.yml` remains the release entry
point with exact-main CI, required PR evidence, pinned SSH identity, `ubuntu` and
noninteractive sudo. Direct/updater calls to `deploy.sh` use the same controller.
Full CI is run only when explicitly requested. Verification uses Ubuntu only.

## Authoritative runtime contract

The active Compose file is `/srv/quangit-production-candidate/compose.json`,
project `quangitpro`, profiles `cutover` and `worker`. The default repository
Compose remains the installation/development configuration; it is not applied
to this migrated production stack. Existing container Compose labels continue
to reference the same active file, including after an application release.

`ops/production/aws-source-compose.json` is the secret-free audited shape,
canonical SHA256 `3984c77b8f95a19f763eb5e467ad4aa333b06fb3eae9f17cc617713f2fe52ce0`.
Actual values remain in the root-owned host file. Preflight checks its complete
shape, environment key inventory, approved bind paths, actual environment,
commands, published ports, networks, image IDs and mounts. Only the App and
VPS Manager image fields may change during a release; their environment and
all other fields remain identical.

MongoDB remains **7.0.45**, despite its historical migration image tag ending in
`:8`. The controller pins its existing image ID and `nofile=65536`, the Redis
image ID and the existing Mongo init-file checksum. It never calls Compose
up/restart/recreate for either database. Preserve the migration init-file path
until a separate data-plane transition is reviewed. The eight named production
volumes retain their names, mounts and contents.

## Optional Zalo scanner

After deploying 1.203.1 or later, follow [the host runbook](ZALO_CLAMD.md).
Only the combined app may add the pair `ZALO_MCP_CLAMD_SOCKET=/run/clamav/clamd.ctl`
and `/run/clamav:/run/clamav:ro`. The release preserves this pair when present.
Remove the pair together before rolling back to an older controller.

## Single-device Mika pilot

The default configuration keeps Mika off. The optional pilot applies to the app service only.
The operator must first restrict the relay to the app container and pin its single destination
to the approved phone on the private network. Check that an unauthenticated request from the
app to the Mika API returns HTTP 401 and that an unrelated container cannot reach the relay.

Use only `MIKA_ENABLED=1` and `MIKA_ENDPOINTS` in the private host configuration. Generate the
second value with compact JSON serialization of one lowercase 24-hex Android device ID mapped
to the fields `ip`, `port`, `vpn`, in that order. The IP must match the app network gateway
in the 172.16–31 range ending in .0.1, the port must be the integer 8765, and VPN must be true.
No tokens belong in this mapping. Enter the phone token in the dashboard pairing form.

Provision after the release with this check is active. Save the original Compose file privately,
validate the candidate, recreate only the app service and check private readiness on the same SHA.
A release preserves the entire mapping. Remove both fields together and restore the app before
rolling back to a version without this check. Stop new work and reconcile any open tasks first.

## Transaction and verification

`scripts/ci/aws-source-release.py` holds `/tmp/quangit-deploy.lock`, rejects a
GHCR activation marker or unfinished source transaction, and checks clean
source/runtime identity and current main again after the build. Fleet gate,
release begin/end, capacity reservation and provider smoke remain mandatory.
Before activation, require at least 8 GiB free Docker space and 1,000 inodes;
reserve the existing 2-GiB host capacity lease.

The image is built from an exact Git archive of tested main, with no host env
or credentials in the build context. Validate its release SHA, source label,
linux/amd64 platform, nonroot user and deploy sanity check. Both services use
the resulting immutable local image ID. The prior images are retained.

The Docker context includes the allowlisted assistant runbooks under `docs/`
and the top-level deployment guide. An offline smoke inside the built image
verifies the packaged documents, source hashes, release SHA and key-free
search. Development tools (`.agents`, `.archify`), tests and unlisted docs
stay outside the image.

Before changing live source or containers, create and checksum-verify an app
backup, save the previous Compose, migration manifest, helper files and a copy
of the exact recovery controller under `/var/lib/quangit-release/aws-source/`.
Write the durable transition fence before Fleet mutation. Stop the old manager,
preserve editor baselines, update source, then start only App. Start Manager only
after exact-SHA application readiness. Verify both images, all actual mounts,
environment/ports/networks and unchanged MongoDB/Redis container IDs. Required
live provider smoke precedes the final Fleet hook and committed journal.

Fleet auto-update is resumed only after this contract, exact-head CI and the
actual Ubuntu transaction lab have passed. A paused Fleet or active operation
still blocks deployment; there is no skip flag. The current task authorizes
completion of the AWS deployment. Unrelated or retired VPS writers stay fenced.

## Docker build cache

BuildKit compares the output of the `install-inputs` stage by content. The
temporary npm manifests omit only the three matching root version fields.
If the app defines an install lifecycle hook, its version is retained as well.
Dependency versions, integrity values, scripts and the rest of the lockfile
remain inputs to `npm ci --omit=dev`. The original files are copied back
before building Monaco and CKEditor, which both hash the exact lockfile.
A version bump can reuse the npm layer but rebuilds the editor bundles.
An unrelated source edit can reuse both layers on a warm builder.

Check the plain BuildKit log for `CACHED` on the npm step on a subsequent
release with unchanged install inputs. Compare layer export time separately.
The first build or an evicted cache requires a full install. Never clear the
rollback images to force a cache miss.

## Safe admission diagnostics

A PHP helper failure identifies the admission stage instead of reporting only
`command_failed:php`. Known Fleet rejections produce
`fleet_gate_blocked:<code>`; known CI rejections produce
`release_ci_blocked:<reason>`. Only a fixed allowlist of codes is emitted. Raw
stdout/stderr, private detail and command arguments are never included.
Unrecognized, malformed or oversized helper output produces
`fleet_gate_command_failed` or `release_ci_command_failed` and still blocks.
A nonzero exit cannot be accepted even if it prints an apparent success JSON.

These messages diagnose admission; they do not resume a paused Fleet, clear an
operation, waive CI or alter the release transaction. Resolve the actual policy
or operation through its authorized management path before rerunning deployment.

## Rollback and interrupted recovery

On failure after activation begins, stop **both** candidate writers and compare
the actual database migration history with the saved old-source manifest. Only
if compatible, restore the old source, exact retained images, Compose and helper
files, verify readiness and database container IDs, then finish the Fleet hook.
No build, database restore or database recreation occurs during rollback.

Incompatible/partial migrations retain `recovery_required` and the capacity
lease. An interrupted transaction also blocks another release. After reviewing
the root-private journal, use its retained controller to restore the old release:

```bash
sudo python3 /var/lib/quangit-release/aws-source/<journal>/controller/scripts/ci/aws-source-release.py \
  --target <journal-target-sha> --recover
```

This command accepts only the exact interrupted root-owned journal, verifies
database container IDs, and performs the same migration-aware rollback. It
cannot resume an unverified candidate or restore database contents automatically.

For read-only inspection on an installed current release:

```bash
sudo /www/server/app-update/deploy.sh --target <current-main-sha> --preflight
```

The Ubuntu lab uses `aws-source-rollout-lab.py`: an internal network, no public
ports, isolated eight-volume namespace, random credentials and actual App,
Manager, MongoDB 7 and Redis. It exercises the real image build, backup,
transaction, successful rollback and injected post-readiness failure recovery.
Synthetic database, Redis, upload and addon markers must survive every phase;
MongoDB/Redis container IDs must stay unchanged. Only owned lab resources are
removed. This lab does not grant production credentials or bypass production
identity/CI/Fleet admission.

The fresh isolated fixture has no external provider credentials and uses a valid
synthetic HTTPS application origin. Its provider configuration is independent
of production. Enabled production providers still require their actual live
smoke after the AWS rollout.

GHCR activation and its signing/provenance Draft PRs remain a separate deployment
mode. No GHCR marker, publisher key, image channel or private registry activation
is changed by this source release. CI and production outcomes are recorded by
their exact GitHub run IDs and runtime SHA; this document alone is not evidence
that a release has deployed.
