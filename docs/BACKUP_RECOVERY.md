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
future unknown format versions are rejected. New backups exclude the live operational
boundary: `operationlocks`, `systemtasks`, `taskevents`, `tasksteps`,
`taskreconcilecheckpoints`, `tasknotificationreceipts` and `taskcentersettings`.
Database restore, its automatic rollback and host crash rescue preserve these live
collections and their indexes rather than clearing or replacing them. Before any business
data mutation, retained task records are marked stale and a persistent review notice is
written; IDs, statuses, sequence counters, timelines and settings are not replaced. The
notice also survives rollback and a conservatively flagged failed attempt. Old v2 archives that
contain the later Task Center collections remain readable and are verified in isolation,
but those entries are ignored when applying to the live database; malformed entries still
fail verification. The historical prohibition on archive-supplied `operationlocks` and
`systemtasks` is unchanged. Migration compatibility still independently gates host
recovery, so not every otherwise valid older backup can be activated.

Task Center history/settings are **not** backed up by new bundles and are not restored on
a fresh host, even when a legacy bundle happens to contain some of them. Restored CronRun
records whose historical task is absent can be projected by native identity; this creates
new observation records, **not** the missing history. An independently retained task
journal, if configured, has its own trust and recovery requirements; a bundle does not
prove it exists or can replay. Preserved Task Center projections and cursors can be newer
than restored native jobs after a database rewind, and monotonic source versions can
prevent automatic reconciliation with older records. Retained projections are marked
stale and the Task Center shows a persistent warning even when reconciliation appears
healthy. A later accepted observation may clear an individual stale flag; the global notice
is not automatically cleared. Inspect native CoreJob/CronRun and other relevant engines
rather than treating preserved task statuses or history as the restored state. The
Dashboard preview warns of this boundary; `databaseRestorePolicy` is bound to the scope.
Task Center reconciliation registers as a background writer before checking the backup
lock, so in-process backup/restore drains an existing scan and skips new scans while the
lock is held. If a crashed writer leaves an unresolved registration, the drain fails closed;
inspect its owner and prove it cannot resume before any manual recovery of that lock.
This coordination covers the registered reconciliation path, not every native worker.

**Maintenance gates HTTP access. Database recovery also holds dispatch.**
Before replacing business collections, the restore path records a fresh
`review-before-dispatch-v1` boundary in preserved Task Center settings. The
application's queue, scheduler, mail, webhook and delivery paths check this
hold independently of maintenance. The hold survives restart and checkpoint
rollback. Plan independent isolation for external writers, custom processes
and providers, keeping approved smoke checks available. Reconcile every
uncertain external receipt before allowing delivery. The hold alone cannot
establish exactly-once execution.

Code excludes dependencies, Git, environment files, backup storage and runtime paths.
Runtime covers uploads, custom code, addon-data and runtime translations. The original
environment and encryption keys must be retained independently: this bundle deliberately
does not export their plaintext. A complete source archive does not contain Docker's
dependency layers. Code activation requires a root-owned successful deployment record
and either its retained image or the separately gated canonical-Git rebuild described
below. An absent deployment record remains a blocker. The Dashboard coordinator
remains AWS single-app-node recovery. The trusted portable
inner tool and independently retained key escrow are separate; see
[NC operations](NC_OPERATIONS_RUNBOOK.md) for fresh-host restoration and activation.
Neither path provides multi-node consistent backup or point-in-time recovery.

The HMAC signature authenticates the recovery manifest and artifact hashes using the
existing BACKUP_ENCRYPTION_KEY, falling back to TOTP_ENCRYPTION_KEY. It is not an
independent public signature. Rotating/removing the original key makes old signatures
unverifiable. Never treat a self-supplied checksum as code provenance. An unsigned legacy bundle requires fresh isolated verification. Code activation still
requires the independent root deployment journal, exact retained image and actual
source inventory match; an archive-supplied identity alone is never sufficient.

## Upload and verification

Select a downloaded .tar.gz file. Effective limits come from the server upload
policy: zero maximum byte/expanded-byte settings mean no fixed application cap.
Disk, reservations, session, archive metadata and database capacity still apply.
The browser uses 512 KiB chunks and a bounded-memory digest chain. Each acknowledged
offset is persisted; identical acknowledged chunks can be safely repeated. Actual
request quotas remain enforced; the client honors bounded Retry-After waits.

Defaults retain four active sessions, a 24-hour idle expiry and seven-day absolute
lifetime. Every chunk mutation retains owner, session, permission, trusted-device,
CSRF and recent-auth checks. Select the same file to resume an incomplete transfer.
A stored upload ID is not an authentication credential.

Finish queues a durable background import and returns 202. Status survives
navigation without selecting the local file again. Imported staging payload is
released; import never automatically restores live data. The server worker resumes
owned durable work with lease and digest guards.

Outer and nested archive readers stream expanded content and bound entries,
retained path metadata and current capacity rather than imposing the old 16 GiB
constant. Traversal, links, device files, unexpected roots and conflicting paths
are refused. GNU long names and base-256 sizes are supported. Before publishing a
created or downloadable archive, or a copied source archive, the complete gzip
stream and CRC are checked. This adds a streaming read and decompression pass
(CPU and I/O proportional to the expanded data), without buffering the whole archive.
Copied sources are also bounded by the configured expansion limit and available
capacity, after outstanding upload reservations. Failures remove partial output;
private capture/archive stages left by a killed process are cleaned by the next
capture or archive under the shared lease. An old empty ID reservation is removed
only after 24 hours if it is unprotected and still empty. Source-reference UUID
stages are cleaned by the next reference request under its separate lease; older
six-character stages from a previous version require operator inspection. No cleanup
follows symlinks or recursively deletes an ID directory.

Once a complete backup is atomically published, a later lease or I/O failure cannot
safely unpublish it. `backup_publish_unconfirmed` includes its ID: inspect and verify
that point before retrying. A killed process or lost HTTP response may give no ID;
check the backup list first. Source-upload retries reconcile a signed, intact point
with the same upload ID and source digest instead of creating a duplicate; ambiguous or
untrusted matches fail closed. A bundle retry accepts an existing ID only if all bundle
files match. Retention failure after publication is logged and does not invalidate the
completed backup.
Lease checks happen before writes, but an in-flight filesystem syscall cannot be revoked.

These checks do not replace isolated verification or establish provenance. Verification
uses streamed inventory; export/checkpoint/runtime copy and Mongo writes recheck space.
Reservations are admission accounting, not filesystem-level allocation; unrelated or
concurrent writes can still consume the remaining space between checks.
No uploaded script executes. See [large transfer evidence](NC_LARGE_UPLOAD_EVIDENCE.json)
and the separately scoped [9 GiB entry proof](NC_GNU_BASE256_EVIDENCE.json).

After import, run isolated verification. It imports into a random temporary Database,
recreates indexes, verifies typed document counts/content and encrypted credential
decryptability, inspects source/runtime archives, then removes the temporary Database.
No application startup, email queue or webhook workers run in that Database.
Verification evidence is durable, authenticated and bound to the manifests, provenance
and actual collection bytes, including older manifests without per-collection hashes.
Receipts certify archive integrity and isolated verification, not a live restore policy
or restored production data. A still-valid current-digest receipt remains usable across
this policy change: the new preview must explicitly bind the policy, and the host always
re-verifies the frozen input with the current tool before applying it. The portable tool
runs isolated verification as a journaled phase and checks the extracted content digest
again before applying or resuming. Its private backup root must still be protected against
concurrent modification; unlike the host it does not make a root-owned immutable copy.
Existing receipts from the earlier digest format must be reverified before a new recovery
can be queued; the backup itself is not modified.

## Recovery operation

Choose Full, Database-only, Code-only, Runtime-files-only or a nonempty
custom selection explicitly. The preview identifies the data point, potential
loss window, runtime paths, document counts, target code, estimated space and
known migration blockers. Bounded comparisons label incomplete measurements
as unknown. The host records the actual write cutoff. The preview lasts 15
minutes and belongs to the requesting account. Type the exact confirmation and reauthenticate. The
authenticated preview binds the backup digest, current and selected target SHAs, scope,
exact components, database restore policy and dispatch policy. A replacement, scope/policy change or
deployment requires a fresh preview; previews issued before the policy upgrade must be
reviewed again. The host refuses database requests that lack this policy, including those
submitted by older application images. The host records each approved data phase in
the private journal before starting it. Rollback and crash rescue restore only the
phases that may have started. For example, a file-phase failure in a full recovery
leaves the MongoDB business collections in place when the database phase never started.
Database-only and runtime-files-only operations keep the running code; custom requests
switch code only when `code` is selected. Even a files-only restore enables maintenance
and revokes active authentication sessions as a safety measure; it does not replace
business collections. The accepted request is signed and written outside the Database.
The host rechecks the queued current SHA before preflight and rejects requests older
than 15 minutes.

The space estimate counts the approved input copy, full checkpoint and its private copy,
selected extraction/copy work and isolated Database verification. It conservatively
assumes these may share the backup filesystem; actual mounts, Docker build layers and
future data growth can differ. A passing preview does **not** certify capacity on the
host, Docker, Database or other runtime volumes. The host independently preserves at
least 512 MiB on its private snapshot filesystem, or the 8 GiB Docker floor when they
share a filesystem; writers also enforce their live reserve checks. Insufficient space
can still block or interrupt an operation. Reserve ample capacity before recovery.

The source-reference preparation API creates a backup only and, when accepted, returns
`state: prepared` and its ID. It cannot approve or enqueue recovery. With `backups.write`
and recent authentication, `POST /api/admin/backups/source-resolve` accepts
`{ "sourceReference": "owner/repo@ref" }` and returns the downloaded archive's SHA-256.
Send the same reference and that value as `expectedSha256` to
`POST /api/admin/backups/source-deploy` to reject a changed download. Prefer an immutable
commit reference. These APIs have no source-reference deploy UI; they record the
**running** release, not a selectable historical target.

Preparation accepts the bounded GitHub tar/PAX wrapper only when its commit comment
matches the running `RELEASE_SHA` and its selected source files and executable modes
match the running installed source. Extra repository files excluded from the image,
including environment examples and runtime mounts, are validated but not copied. A
locally edited image or any mismatch is rejected. The comment and downloaded checksum
are consistency checks, **not provenance**: the independent coordinator still requires
a deployment journal, Git/CI evidence and matching image inventory for code activation.
Downloads use capacity/reservation checks and reject redirects outside permitted GitHub
hosts. Matching a running image does not authorize recovery.

The separate source-upload API still accepts only backup-format gzip tar with a root
package.json matching the running version; ZIP, PAX and repository-wrapper uploads are
unsupported. It captures current data/runtime under the normal backup lease; matching
versions alone do not identify the source or authorize code activation. Environment
examples and generated nginx error pages are excluded from the image inventory and
never used as backup-provided build inputs. After any accepted preparation, run isolated
verification, then review and confirm the ordinary recovery preview. The coordinator's
journal, Git, image inventory, CI and migration checks still apply. Use an independently
verified backup bundle for historical code.

The coordinator uses /tmp/quangit-deploy.lock, the same AWS source deployment lock.
It retains all current AWS Compose, actual image/mount/data-container identity, source,
GitHub CI, Fleet and migration checks. Code targets must be ancestors of the current
source and have a root-owned successful deployment journal. A network-isolated,
read-only probe compares the chosen image's actual source inventory to the verified
source archive. An unsigned legacy backup may use a retained image after fresh isolated
verification, but cannot authorize a rebuild.

If a recorded image has actually been pruned, a signed complete backup can authorize
rebuilding the exact CI-verified Git commit. The host copies the archive as the backup
volume's unprivileged owner, checks its compressed SHA-256, rejects unsafe entries,
and compares archived files to that Git object. It then builds a fresh Git archive,
not the backup's Dockerfile or scripts, and checks image identity and the independent
backup/image inventory before activation or an optional recovery-image push. An absent
record, invalid provenance, Git or inventory mismatch, Docker daemon failure, failed
CI or incompatible Compose/data contract still blocks recovery.

Before mutation, the host freezes a root-owned copy of the approved backup and request,
checks the digest again, and performs a fresh isolated verification against the read-only
copy. The host needs enough additional private disk space for this copy. It compares
current migrations with current code and checks the database that will actually run:
the frozen backup for database restores, or live data for code/files-only restores.
Unknown, changed, failed, duplicate or pending migration records block the operation;
pending migrations are not automatically applied by this cutover. The check is repeated
after app and manager stop, before restore writes.

The worker writes a root-private durable journal and deployment fence, enables
maintenance, enters Fleet's release transaction and creates a signed full checkpoint
with writers stopped. Before any restore write, it freezes that checkpoint separately,
checks its digest and release identity, and verifies it in an isolated Database. Both
the selected input and the checkpoint are mounted read-only; automatic and host-rescue
rollback use the private checkpoint, not a mutable replacement in the backup volume.
It restores the requested scope, activates the selected image/source, checks migration
compatibility again, starts the app/manager, checks exact runtime identity/readiness and
provider smoke, then closes the Fleet transaction. MongoDB and Redis containers/volumes
are never recreated.

A failure after transition attempts to restore the checkpoint plus old source/Compose
and verify readiness. A crash or failed rollback leaves recovery_required and the
deployment fence. It is never automatically replayed; rescue first verifies that the
fence, checkout, Compose, application mounts/images and Database container identities
still belong to that job. An interruption proven to be before the isolation fence is
rejected without mutation and requires a new preview. Successful recovery and rollback retain maintenance:
sign in through /login?admin=1, inspect accounts, permissions, business data and uploads,
then deliberately disable maintenance. This also avoids declaring business acceptance
from a health probe alone.

## Host installation and rescue

After a successful source deploy, the gated deployment workflow stages the coordinator
and its dependencies from the exact verified Git SHA and runs the installer under the
shared host lock. It also retries this sync when the same SHA is already running, so
an interrupted sync can be repaired through the normal gated workflow. Check the
`recovery_coordinator_synced` deployment phase and the host service status; do not
manually deploy around the pipeline.

The installer verifies every staged file against the running Git object, switches to a
versioned controller and saves root-private configuration plus the pinned tool Compose
under /var/lib/quangit-release/backup-recovery. Before the first tool invocation, the
worker repairs a genuinely pruned tool image from the running app only when its SHA
and image match the active root-owned deployment record, and reconciles both `config.json`
and `tools.json`. A daemon failure or an untrusted running image is not treated as
ordinary pruning. The selected tool must advertise the current frozen-input/checkpoint
protocol, including the Task Center boundary; an older restored image cannot silently
become the coordinator tool. The host also probes the exact selected application image
in a network-isolated, read-only container before any cutover. An older image that cannot
advertise the same policy is rejected, even for code-only or files-only recovery, because
it could hide the warning or execute older restore semantics. In particular, Full or Code
recovery targeting a pre-boundary release cannot activate that old image automatically;
a Database-only recovery can retain a compatible current image, subject to all migration
and other gates. These files contain runtime environment references/values and remain
root-private.
Dashboard progress mirrors are sanitized; requests and private journals are not public.
All application-volume I/O runs in a forked child chrooted to the named backup volume,
with supplementary groups cleared, the volume owner UID/GID, and unrelated descriptors
closed. Descriptor-relative no-follow opens reject directory and file symlinks. The
privileged parent never writes/chowns application-controlled paths. Source checkpoints
are first captured under the private host journal, then copied by the confined child.
The installer verifies the Docker named-volume identity and root-owned, non-writable
ancestors. Private host writes use unique exclusive temporary files. The authenticated
request envelope, approved backup and verified checkpoint are kept under the root-private
job directory and bind-mounted read-only into one-shot tools. Only validated backup-format
files are copied, not unlisted app-owned files. Terminal jobs remove both private copies;
a job needing manual recovery retains them. The service reconciles leftover terminal
copies after interruption and refuses to replace its controller while a job is unfinished.

For a database operation, the coordinator, immutable tool, candidate and
fallback images must also advertise the separate `dispatch-policy` capability.
Older v4 tools retain their existing protocol response. A missing capability
blocks this operation before mutation. Keep the compatible worker in place
while dispatch is held.

When the Dashboard is down or a job is recovery_required:

    systemctl stop ismd5-backup-recovery.service
    python3 /var/lib/quangit-release/backup-recovery/controller/scripts/backup-recovery-host.py --recover JOB_ID
    systemctl start ismd5-backup-recovery.service

Use the actual 32-hex job ID from the journal. Inspect root-private journal and retained
checkpoint first. Do not edit the journal, clear the deployment fence, delete the backup,
remove MongoDB/Redis volumes or disable readiness/migration/Fleet checks. If rescue fails,
keep maintenance/isolation and preserve all diagnostics for operator recovery.

## Permissions, progress and cleanup

Inventory and details require `backups.read`. Local downloads require the separate
`backups.download` grant or the system admin role and a credential verified within
five minutes. The server records admission before creating an archive. The shared
MongoDB limit is three requests per account per minute, including system admins.
Downloads stop if the counter or audit log is unavailable. The archive contains
private data and must be stored securely.
`backups.write` covers create, upload, verify, restore and delete operations.
Upload and recovery retain their existing session, device and CSRF checks. Audits retain
actor, operation and backup/job identifiers without logging payloads or secrets.

Recovery history uses server-side cursor pages of ten and the shared remote table.
Socket.IO invalidates the view on journal changes; reconnect/Refresh reconciles it.
HTTP mutation results are not retried automatically. Closing the page pauses browser
upload work but does not cancel an accepted host recovery. Active source/checkpoint
backups are protected from deletion/pruning.

Use UTC dates, origin and release SHA to filter inventory. The overview shows
the last off-site copy separately from a verified object. A provider HEAD checks
the destination, object identity and timestamp before the overview reuses that
verification. A manual prune previews up to 50 deletions, protected items,
the replacement point and estimated bytes. Confirm within ten minutes as the
same operator. The server rebuilds the plan under the lock, compares the
approved identities and rechecks the replacement. Review any remaining batch
separately. An expired or changed plan requires another preview.

## Acceptance

Required gates: related units and Fast CI; real MongoDB7 download/upload/import/verify/
restore with BSON and unique indexes; corrupt input/ownership/replay/resource checks;
Chromium vi/en, light/dark, 320/390/1280 with loading/retry/cleanup; isolated real image
activation plus post-apply rollback/crash rescue; exact-head GitHub CI, normal production
pipeline, runtime SHA, readiness and installed host-service checks. For matching changes,
PR Fast CI requires both disposable recovery labs to pass as exact-head PR events; a
pending, failed, skipped or wrong-head job cannot satisfy this gate. The existing VPS3
and exact-main production gates still apply. No destructive production recovery is used
as a smoke test. Full CI requires an explicit owner request.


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

## Cloudflare R2 offsite storage

In Cloudflare R2, create a private Standard storage bucket (for example,
`ismd5-backups`) and create a bucket-scoped Object Read & Write S3 API token.
Copy its Access Key ID, Secret Access Key and account S3 endpoint. Do not enable
public access or use the r2.dev URL. The Cloudflare DNS API token is not an S3 key.

In System → Backup & recovery → Backups, expand Offsite backup and select
Cloudflare R2. Enter the S3 endpoint, bucket name, a dedicated prefix (for example
`production/`), both keys and the retention count. Region is automatically set to
`auto`. Save, test connection (read/list only), create/upload a backup and verify
the encrypted remote copy before enabling automatic upload. Changing an R2 endpoint
requires both keys again. Existing S3 and MinIO configuration remains supported.

R2 uses the existing encrypted .qit.enc format, inventory, import, verification
and retention policy. Local backup remains independent; uploading to R2 does not
make the backup restorable without the original encryption/signing key escrow.
Keep an offline copy of the keyring and the installation secrets separate from R2.
For fresh-host recovery, configure the R2 endpoint and keys again, import the
remote backup and follow the trusted restore procedure above. Never restore
directly to production as a connection test.

Offsite uploads use a replayable buffer for small objects and sequential multipart
uploads for larger ones (16 MiB default, at most 128 MiB buffered per part, up to
10,000 parts). The SDK retries transient failures using the same part number and
upload ID. Each request has a two-minute deadline. Progress is acknowledged
encrypted bytes and is displayed in System Tasks, capped below 100% until complete.
Failed multipart transfers attempt abort; configure an R2 lifecycle rule to expire
incomplete multipart uploads after a few days. A process restart or exhausted
retry budget requires a new upload from the local backup; there is no cross-process
multipart resume. A connection test checks listing only, not write permissions.

## Recovery timeline and review

In **System → Backups**, expand a recovery in **Recovery history** for its
progress, steps and host journal. The same entry shows the backup ID, target
commit, checkpoint and failure details when available. Use **Jump to latest**
to follow log entries. If the connection drops during the service restart,
the page synchronizes when Socket.IO reconnects or when you select Refresh.
Older records display the steps and timestamps recorded at the time.

The privileged coordinator verifies the exact target SHA using the active
GitHub App profile. Public and scoped repositories also require evidence of a
successful production deployment for that SHA. The legacy private CI gate
remains available for existing private installations. Unavailable evidence,
a missing successful run, or a mismatched repository blocks recovery before
isolation. With a Fleet profile, returning the recovered node to routing
checks the runtime SHA against the host recovery fence and verifies its
evidence again.

The Task Center projects one read-only task per host recovery job. The Events
tab shows preflight, isolation, checkpoint, runtime and database stages,
readiness and completed rollback phases. The host retains the bounded native
timeline in its private job record and mirrors sanitized telemetry for the app.
The mirror is for display. Only the private journal and authenticated, frozen
request can authorize mutation or crash rescue.

Recovery preview can show the coordinator's recent measurements for the
current and up to two recorded releases. Unknown or stale observations remain
unverified. Measured incompatibilities can block a preview. Actual recovery
repeats image, migration, capacity and approval checks under the host lock.

After database recovery, the review notice remains visible until CoreJob and
CronRun each finish clean active and recent scans started after the restore
boundary. A system administrator must review queues and external effects and
acknowledge the current boundary using recent authentication. The acknowledgment
is audited. It does not clear individual stale tasks, release maintenance,
start jobs or approve external effects.

Use the separate **Allow queue processing** action after checking payments,
wallets, orders, mail, webhook receipts and schedules. It requires `system.read`,
`system.write`, `backups.restore` and recent authentication. The server validates
the acknowledged boundary, scans, backlog counts and active operations, records
the authorization and conditionally releases the same hold. Check a safe worker
operation before separately disabling maintenance and permitting traffic.

## Fresh-target R2 drill

On a separately provisioned target, use the trusted matching application image
with a dedicated empty Mongo database, private backup root, isolated writers,
original backup key escrow and read-only credentials for the intended private
R2 prefix. Obtain the backup ID, release SHA and recovery manifest digest from
the independently retained verification receipt. The manifest digest is the
SHA-256 of the signed `recovery.json`, as recorded by isolated verification.

```bash
node scripts/r2-fresh-recovery.cjs \
  --backup-id "$DRILL_BACKUP_ID" \
  --recovery-digest "$DRILL_RECOVERY_DIGEST" \
  --source-sha "$DRILL_RELEASE_SHA" \
  --incident-at "$DRILL_INCIDENT_UTC" \
  --confirm "FRESH_DATABASE_${DRILL_DATABASE}"
```

The command downloads and authenticates the encrypted object, checks its
independent manifest identity, and invokes the portable fresh-target restore.
Its receipt reports the backup point, verified digest, observed RPO and elapsed
data/files recovery time. Service activation, HTTPS/login, worker execution
and full-service RTO require separate acceptance. The CI fixture substitutes
the R2 transport and cannot certify a real Cloudflare bucket or external escrow.

Use [the service acceptance procedure](RECOVERY_CENTER.md) for key provisioning,
evidence fields and the signing command. Save the single `R2_FRESH_RECOVERY`
line as a file. Supply it, the independent recipient's `receipt.json` and the
approved review to `scripts/recovery-acceptance.cjs` on the offline signer.
Import only the signed result. The API requires recent authentication and
both read and verify grants. The off-site drill must match the latest object,
manifest digest, source and recovered key set. Signatures are checked on read.
Lab evidence stays separate. Expired, mismatched or missing evidence leaves
service recovery unverified.
