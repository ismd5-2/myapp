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

## Automatic source recovery (1.214.0)

The verified public AWS source workflow installs `ismd5-source-recovery.timer`
and a private bundle pinned to the admitted Git object. Private sources, the
editor, historical rollback, registry cutover and data recovery keep their own
protocols. The observer ignores earlier journals without a recovery seal.
The timer starts 30 seconds after boot and runs every 60 seconds. The normal
synchronous rollback remains the first line of recovery.

### Identity and evidence

* A is the previous release. B is the failed target. C is the fetched tip of
  the approved origin. The journal binds the original repository ID, environment,
  GitHub run and attempt. C supplies evidence for the recovery tools. It never
  certifies B. The retained tools, including the PHP CI verifier, must be
  byte-identical to the corresponding files at C. Changes to those tools require
  a new trusted recovery bundle and operator review. Never run fetched code as root.
* The timer takes the same exclusive lock as the deployment. It rereads the
  root-private journal after acquiring the lock. Child commands inherit the
  open lock. A live Compose audit also causes a wait. The lock is never removed.
* Before changing services, validate journal identity and seal, complete backup
  files and checksums, helpers, old images, current source and Compose, database
  container IDs, mounts and health. Verify the historical deployment of A and
  the exact CI run for C. The existing controller stops both writers and checks
  actual migration history before starting the old images. Incompatibility keeps
  the fence. No data service is recreated or restored.
* A known, healthy A skips writer replacement. Recheck provider smoke, routing,
  both images, live mounts, three consecutive Fleet readiness samples ten seconds
  apart and the original helper set. An already routed primary does not repeat
  promotion. Confirmations cannot fall back to restarting writers after a failed
  probe. GitHub keeps the failed conclusion. The host receipt for that attempt
  can independently become `rolled_back`.
* A committed `active` release is never undone by a monitor or a sync failure.
  The monitor repeats observation. Only a transient coordinator lock timeout
  gets one additional same-source installation attempt. Other failures retain
  their own receipt and require revalidation on the same active SHA.

### Limits and queue

The journal records the original step and failure, a separate recovery error,
a durable attempt count and an exclusive per-attempt receipt before stopping
writers. At most two writer operations are allowed, including inline rollback.
Only a transient failure or interrupted restore is eligible for the second.
The check schedule backs off for 1, 2, then 5 minutes, alerts after 15 minutes
and stops after 12 deferrals. Evidence failures preserve the previous checkpoint.
Never reset the counters or delete state, leases, backups or lock files.

The existing CI and Lab jobs observe `ISMD5_RELEASE_OWNER` before dispatching
the exact main SHA. The production concurrency group and host lock remain
authoritative. In queue mode an admitted job waiting for an interrupted release
stores its exact identity and target, then releases the lock while waiting up
to 30 minutes. It rechecks main, CI and the full A-to-C scope before activation.
Only newer automatic requests may supersede automatic entries. A manual
approval never changes SHA. A failed application also needs a real application
change between B and C. A verified main change alone is handled separately.
The observer has no Actions write credential. A cancelled, expired or orphaned
request cannot authorize a new deploy. Inspect GitHub and the host reservation
before issuing another request. Admin retains the existing request correlation
and dispatch reconciliation.

### Staged enablement and operations

The default is **observe**. The independent monitor writes only status, audit
and observation records in this mode. It never changes the transaction or
services. Read the following on the host as an authorized operator.

```sh
systemctl status ismd5-source-recovery.timer
journalctl -u ismd5-source-recovery.service --since today
cd /var/lib/quangit-release/aws-source
jq '{state,sha,old_sha,productionAttempt,failure,recoveryFailure,recovery}' state.json
jq . observations.json
jq '.events[-10:]' recovery-audit.json
```

1. Confirm the exact commit passed Fast CI and required GitHub Lab checks.
   Replay the isolated failure suite. Compare at least three distinct normal,
   verified production attempts against their observed serving SHA. No duplicate
   operations, false positives, data changes or unresolved alerts are acceptable.
2. Only after review, an authorized host operator may atomically install a
   root-owned 0600 `recovery-policy.json` in this directory. Its JSON fields
   are `repository`, integer `repositoryId` from the approved deployment
   and `mode`. The monitor checks the repository binding and minimum sample count.
   Start with `confirm` for healthy A only. Review evidence before moving to
   `restore` for service rollback and finally `queue` for waiting deploys.
   Record the operator, decision, evidence and time in the change log.
3. To pause, switch the policy back to `observe`. Disable the timer if needed.
   Leave a running service to reach its safe checkpoint. Never force-kill the
   operation. The ordinary deployment and recovery locks remain in force.

Admin → System → Updates shows the original failure, current runtime,
next check and retry budget with the existing read permission. Alerts use the
configured release notification channel. The root-owned audit and service
journal remain available when App is down. A missing heartbeat for three
minutes outside a running deploy is flagged on refresh. External host outage
detection requires an independent infrastructure monitor. Never send raw
journals or private host paths to a browser.

### Reproduction

Run `python3 -IB test/unit/aws-source-release.test.py` and
`python3 -IB test/unit/aws-source-recovery.test.py` for the transaction,
interrupted SSH, reboot, main change and evidence failure simulations. The
isolated stack scenario in `scripts/ci/aws-source-rollout-lab.py` also rejects
the final Fleet hook after readiness and checks data markers. It retains its
original host guard. Do not start a retired runner or inject faults on AWS.


## Rollback and interrupted recovery

On failure after activation begins, stop **both** candidate writers and compare
the actual database migration history with the saved old-source manifest. Only
if compatible, restore the old source, exact retained images, Compose and helper
files, verify readiness and database container IDs, then finish the Fleet hook.
No build, database restore or database recreation occurs during rollback.

Incompatible/partial migrations retain `recovery_required` and the capacity
lease. An interrupted transaction also blocks another release. For a sealed public transaction, first review the automatic recovery
status above and the pinned public verifier. For the legacy non-public path
only, after reviewing the root-private journal use its retained controller:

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
