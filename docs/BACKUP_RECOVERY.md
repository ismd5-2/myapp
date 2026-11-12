# Admin backup and recovery (SL1–SL5)

The Dashboard supports complete backup downloads, resumable uploads, isolated MongoDB
verification, source authentication, scope preview and durable host-coordinated recovery.
A successful isolated data verification does not certify application startup or a full
service recovery. Release acceptance must retain the actual lab and production evidence.

## Backup contract

A bundle has one backup-ID directory containing backup.json, recovery.json,
signature.json when signing keys are configured, mongodb/manifest.json, collection
NDJSON, source.tar.gz and files.tar.gz. EJSON preserves BSON types. New collection
metadata includes indexes and collection options. Old v2 data backups remain readable;
future unknown format versions are rejected. Internal operation locks and system task
journals cannot be imported as business data.

Code excludes dependencies, Git, environment files, backup storage and runtime paths.
Runtime covers uploads, custom code, addon-data and runtime translations. The original
environment and encryption keys must be retained independently: this bundle deliberately
does not export their plaintext. A complete source archive does not contain Docker's
dependency layers. Code activation requires its exact previously deployed image to remain
available on the host, in addition to the bundle. Missing images are a visible blocker.
This version is AWS single-app-node recovery, not portable bare-host provisioning,
multi-node consistent backup or point-in-time recovery.

The HMAC signature authenticates the recovery manifest and artifact hashes using the
existing BACKUP_ENCRYPTION_KEY, falling back to TOTP_ENCRYPTION_KEY. It is not an
independent public signature. Rotating/removing the original key makes old signatures
unverifiable. Never treat a self-supplied checksum as code provenance. An unsigned legacy bundle requires fresh isolated verification. Code activation still
requires the independent root deployment journal, exact retained image and actual
source inventory match; an archive-supplied identity alone is never sufficient.

## Upload and verification

Select a downloaded .tar.gz file, maximum 4 GiB. The browser reads 512 KiB chunks,
computes a bounded-memory SHA-256 chain, and uploads resumable owner-scoped chunks.
The server independently checks that chain and records a conventional archive SHA-256.
The upload ID saved in sessionStorage is not an authentication credential; every request
still requires the signed-in owner's session and recent authentication. Select the same
file to resume within 24 hours. At most four unexpired upload sessions are retained per
host; creating another session removes expired staging data. Invalid/replayed offsets
are refused, and an identical acknowledged chunk may safely be repeated.

The outer and nested archive readers bound decompressed bytes (at most 16 GiB or
available staging budget), entry count and metadata size. Traversal, links, device files,
unexpected roots/files and conflicting duplicate IDs are refused. GNU long file names
are supported; unrecognized tar extensions are refused. No uploaded scripts execute.

After import, run isolated verification. It imports into a random temporary Database,
recreates indexes, verifies typed document counts/content and encrypted credential
decryptability, inspects source/runtime archives, then removes the temporary Database.
No application startup, email queue or webhook workers run in that Database.
Verification evidence is durable, authenticated and bound to the exact artifact hashes.

## Recovery operation

Recover offers Full, Database-only or Code-only. Preview shows source/target identities,
scope, resource requirements and blockers. Type the exact confirmation and reauthenticate.
The exact preview digest and current release SHA must still match at submission;
a replacement or deployment requires a fresh preview. The accepted request is
signed and written outside the Database. The host rechecks the queued current SHA
before preflight, covering a deployment between approval and execution. The root worker checks
the request again and rejects requests older than 15 minutes.

The coordinator uses /tmp/quangit-deploy.lock, the same AWS source deployment lock.
It retains all current AWS Compose, actual image/mount/data-container identity, source,
GitHub CI, Fleet and migration checks. Code targets must be ancestors of the current
source and have a root-owned successful deployment journal plus their immutable local
image. A network-isolated, read-only probe compares that image's actual source inventory
to the verified source archive. It never builds uploaded code.

Before mutation, the worker writes a root-private durable journal and deployment fence,
enables maintenance, enters Fleet's release transaction, stops app and manager, and creates
a verified full checkpoint with all writers stopped. It restores the requested scope,
activates the trusted image/source, checks migration compatibility, starts the app/manager,
checks exact runtime identity/readiness and provider smoke, then closes the Fleet
transaction. MongoDB and Redis containers/volumes are never recreated.

A failure after transition restores the checkpoint plus old source/Compose and verifies
readiness. A crash or failed rollback leaves recovery_required and the deployment fence.
It is never automatically replayed. Successful recovery and rollback retain maintenance:
sign in through /login?admin=1, inspect accounts, permissions, business data and uploads,
then deliberately disable maintenance. This also avoids declaring business acceptance
from a health probe alone.

## Host installation and rescue

After the new main release has passed its normal pipeline and runtime checks, run on the
authorized AWS host as root:

    python3 /www/wwwroot/quangit.pro/scripts/backup-recovery-host.py --install
    systemctl status quangit-backup-recovery.service --no-pager

The installer freezes trusted coordinator scripts and a pinned tool-image Compose under
/var/lib/quangit-release/backup-recovery. It must be rerun after coordinator changes.
These files contain runtime environment references/values and remain root-private.
Dashboard progress mirrors are sanitized; requests and private journals are not public.
All application-volume I/O runs in a forked child chrooted to the named backup volume,
with supplementary groups cleared, the volume owner UID/GID, and unrelated descriptors
closed. Descriptor-relative no-follow opens reject directory and file symlinks. The
privileged parent never writes/chowns application-controlled paths. Source checkpoints
are first captured under the private host journal, then copied by the confined child.
The installer verifies the Docker named-volume identity and root-owned, non-writable
ancestors. Private host writes use unique exclusive temporary files. The authenticated
request envelope returned by inspection is frozen directly, avoiding a second mutable
request read.

When the Dashboard is down or a job is recovery_required:

    systemctl stop quangit-backup-recovery.service
    python3 /var/lib/quangit-release/backup-recovery/controller/scripts/backup-recovery-host.py --recover JOB_ID
    systemctl start quangit-backup-recovery.service

Use the actual 32-hex job ID from the journal. Inspect root-private journal and retained
checkpoint first. Do not edit the journal, clear the deployment fence, delete the backup,
remove MongoDB/Redis volumes or disable readiness/migration/Fleet checks. If rescue fails,
keep maintenance/isolation and preserve all diagnostics for operator recovery.

## Permissions, progress and cleanup

backups.read retains inventory/details/download access. New grants backups.create,
backups.upload, backups.verify, backups.restore and backups.delete split mutations;
backups.write remains the compatible aggregate grant. Upload/recovery require recent
authentication; cookie requests retain CSRF and Admin device/session checks. Audits retain
actor, operation and backup/job identifiers without logging payloads or secrets.

Recovery history uses server-side cursor pages of ten and the shared remote table.
Socket.IO invalidates the view on journal changes; reconnect/Refresh reconciles it.
HTTP mutation results are not retried automatically. Closing the page pauses browser
upload work but does not cancel an accepted host recovery. Active source/checkpoint
backups are protected from deletion/pruning.

## Acceptance

Required gates: related units and Fast CI; real MongoDB7 download/upload/import/verify/
restore with BSON and unique indexes; corrupt input/ownership/replay/resource checks;
Chromium vi/en, light/dark, 320/390/1280 with loading/retry/cleanup; isolated real image
activation plus post-apply rollback/crash rescue; exact-head GitHub CI, normal production
pipeline, runtime SHA, readiness and installed host-service checks. No destructive
production recovery is used as a smoke test. Full CI requires an explicit owner request.


## Upload progress and resume

The DropzoneJS picker retains the shared authenticated JSON chunk transport (512 KiB)
and CSRF/permission/recent-auth guards. File hashing has its own percentage; upload
percentage and MiB represent server-acknowledged bytes, without a synthetic initial
20%. Pause aborts pending browser work. Resume reads the server offset and retries
only bounded transient chunk failures, reconciling a lost acknowledgement before
resending. A failed status read never silently creates a new session. Final validation
errors retain the received package and show the actual error. A cleanup failure after
successful import does not change the result to failure.

Runtime archives may contain addon-data/backups generated by the application's own
backup exporter. The source-code ban on backup directories remains in place; runtime
scope, traversal, links, secrets and control-directory checks remain enforced.
