# NC operational upgrade runbook — 1.80.0 candidate

Use the existing gated release pipeline. No runtime encryption key is rotated merely by deploying this candidate.
Preserve canonical source identity, image provenance, migration checks, Fleet transactions and readiness.
The owner has already authorized merge/deployment after acceptance; incomplete acceptance must remain visible.

## Upload capacity and recovery

The upload policy endpoint supplies the effective limits. Zero maximum byte/expanded-byte values mean no fixed application cap, not infinite disk. Defaults retain four sessions, 24-hour idle expiry, seven-day lifetime, 512 KiB chunks and a 512 MiB free reserve. Capacity checks account for outstanding upload reservations, archive expansion, database verification, checkpoint and runtime staging/copy. Metadata, entry count and path budgets still apply.

A 429 Retry-After is honored within a bounded retry wait; acknowledged offsets are reconciled rather than restarting the file. Pausing or reconnecting does not authorize a restore. Upload finish returns 202 and a durable actor-scoped background import receipt. The normal server starts/stops the import worker; reopening the page lists owned active/completed sessions without automatically selecting a local file. Imported payload is released. Invalid archives fail visibly and cannot advance to restore.

Streaming writers recheck free space and leases. MongoDB dbStats must expose fsTotalSize/fsUsedSize for capacity admission; missing capacity data fails closed with an actionable error. Estimates do not guarantee space against arbitrary unrelated writes. Keep external proxy body/timeout policy compatible with the existing small chunk requests; do not raise privileged gateway limits without need.

After import, isolated verification must pass against the exact artifact digest. It proves data, source inventory, indexes and credential readability, not service activation. Existing Dashboard recovery still uses its protected host coordinator and deployment journal.

## Retained keyrings and rotation

SECRET_KEYRING_FILE and BACKUP_KEYRING_FILE are optional absolute private regular files, outside source and backup bundles. Mount their private directory read-only for the application so atomic file replacement is visible; a single-file bind mount pins the old inode and requires container recreation. Parent directories should be 0700 and files 0600, owned by root or the service user. Symlink/unsafe-owner/mode files are rejected. Keep the original environment secrets independently.

With no keyring, writes retain legacy v1/QITB1 compatibility. Initializing a keyring retains active=legacy and preserves the original key as legacyKeyId. Adding a new key does not activate it. Activating a versioned key changes future writes; legacy application versions cannot read the new format. Retain a compatible image/checkpoint before activation, and never delete old keys while backups/ciphertexts need them.

Operator commands run in a private trusted session with the existing legacy environment loaded (never paste key bytes into a PR or command output):

```sh
node scripts/secret-keyring.cjs initialize --file /private/secret-keyring.json --purpose secrets
node scripts/secret-keyring.cjs status --file /private/secret-keyring.json --purpose secrets
node scripts/secret-keyring.cjs add --file /private/secret-keyring.json --purpose secrets --id rotation-2026
# Activate only after recipient escrow and a compatible recovery checkpoint:
node scripts/secret-keyring.cjs activate --file /private/secret-keyring.json --purpose secrets --id rotation-2026
```

Use a separate file with --purpose backup for backup keys. The CLI serializes operator writes, flushes the new private file before atomic publication and flushes its parent directory before reporting success. A failed pre-publication write preserves the old bytes. It reports IDs/modes only and intentionally offers no deletion command. Browser inventory/preview/execute/cancel require secrets grants and recent authentication for writes. Bounded rotation uses owned leases, per-record ciphertext CAS and durable cursors; canceled/unclaimed rows remain untouched. Addon-owned arbitrary ciphertext is outside the inventory.

## Independent recipient and fresh-host recovery

Create RSA recipient keys on an independent operator-controlled recipient (at least 3072 bits). A private input JSON explicitly contains environment (JWT_SECRET, TOTP_ENCRYPTION_KEY, BACKUP_ENCRYPTION_KEY as needed) and keyrings mapping purpose to private absolute files. It is not a full environment export. Seal against the exact backup SHA-256 and recipient public-key identity:

```sh
node scripts/recovery-escrow.cjs seal --input /private/escrow-input.json --recipient /private/recipient-public.pem --output /private/new-envelope.json --backup-digest BACKUP_SHA256
node scripts/recovery-escrow.cjs open --input /private/new-envelope.json --private-key /private/recipient-private.pem --directory /private/new-recovery-directory --backup-digest BACKUP_SHA256
```

The output directory must be new; retain original and decrypt-only keys. Test recipient opening without the original host. No plaintext secret belongs in Git, CI artifacts, logs or backup source archives.

On a fresh target, obtain trusted tooling and a matching immutable application image from verified release provenance. Both must implement the current Task Center boundary (recovery protocol v4); do not run older recovery tooling or scripts from an uploaded source archive. The inner tool requires the backup's source SHA and application version to match that trusted release, so a pre-boundary backup cannot automatically use a different, newer portable image; plan a separately reviewed compatible recovery rather than claiming this policy for an old tool. Provision a fresh explicitly selected Mongo database, private BACKUP_ROOT and original key material. With RELEASE_SHA equal to the expected release, invoke the trusted inner tool:

```sh
node scripts/portable-recovery.cjs --archive /private/backup.tar.gz --sha256 BACKUP_SHA256 --source-sha FULL_SOURCE_SHA --confirm FRESH_DATABASE_databaseName
```

MONGO_URI must select that exact fresh database. The tool refuses existing business data. Its authenticated private journal distinguishes import/verification/checkpoint/applying/applied and binds the database restore policy and extracted backup digest. It rejects changed or unbound pre-apply data when resumed, but unlike the host coordinator it does not create a root-owned immutable copy; protect BACKUP_ROOT from concurrent modification throughout the operation. An interrupted applying state requires checkpoint review rather than automatic replay. Pre-upgrade partially prepared journals without the policy cannot resume silently; an already-applied old journal reports an unknown policy instead of claiming the new boundary. Its successful result explicitly returns activationAuthorized=false: data/files restoration is not permission to activate uploaded code.

The bundle omits the old Task Center history and settings on a fresh host. New projections from restored jobs start a new history. Retain external isolation and use the [Task Center review and release steps](BACKUP_RECOVERY.md#recovery-timeline-and-review) before opening traffic. Confirming a review, releasing dispatch and turning maintenance off are separate actions.

For signed service drills, bind the escrow envelope to the SHA-256 of the signed `recovery.json` manifest. Use that value for `--backup-digest` on both seal and open. The portable archive's `--sha256` still covers the complete tar file. Declare the incident before opening the envelope. Keep the recipient's receipt separate from the secrets. Follow [the fresh-target procedure](RECOVERY_CENTER.md) for R2, independent acceptance and evidence expiry.

Activate only the matching trusted image through the installer's normal source, migration, identity and readiness checks, with the recovered environment/runtime mounts. Retain a receipt for exact image/source, usable login, addon file, worker and encrypted credential. Measure RPO from the backup point and RTO from the declared incident through actual service acceptance. The checked-in lab witness uses a known released baseline on a new Ubuntu guest; it does not certify new publisher output or production key escrow.

## Configuration, documents and static pages

Configuration Center operates on the real typed registry and stores a masked group diff before atomic CAS apply. Env/default/override and reload behavior belong to each registered consumer. Unknown custom keys remain consumer-defined; masked export placeholders are skipped on import. Only supported secret consumers automatically encrypt their values. Reauthenticate and preview again after a conflict.

Full document HTML/CSS editing additionally requires layout.code. Source/rich/canvas retain placeholders, head and styles; template variable values are escaped. Test-send targets the chosen address and records a digest, with durable audit admission before SMTP. Accepted is not delivered.

Publish 502/503/504 through the existing trusted static-pages mount. DB publication and proxy-file publication are separate: partial failure shows pending and preserves the last good file. Retry the exact current revision; stale retry returns conflict. Static pages remain readable independently of app/Mongo availability. Normal deployment must retain that mount and its permission contract.

## SMTP health and uncertain delivery

The 30-second scheduler tick evaluates durable due times; the default probe interval is five minutes (configurable within 60–86,400 seconds). History survives page navigation/restart and respects retention. Lease, settings fingerprint and observation time fence stale results. A real send failure can immediately change state; recipient rejection is a warning distinct from transport/authentication failure.

Acknowledgment clears a recipient warning and records history; it cannot clear a global down state or prove inbox delivery. Unknown post-DATA outcomes are parked without automatic retry. Explicit retry requires duplicate-risk acknowledgment. This candidate enables no provider callback integration; signature/deduplication/suppression checks become required if one is configured.

## Rollout and rollback

Apply additive migrations through the existing controller. Do not run Full CI, change protected settings or manually edit the migration ledger. Review the exact-head required-suite manifest. Preserve old evidence collections and backup/key files during rollback. After versioned writes or new migrations, use only a compatible trusted rollback image and the existing checkpoint recovery contract.

Verify runtime SHA, /api/system/ready, configuration reads, upload policy/owned session list, inspector grants, SMTP history, document publication and selected safe provider smoke. Do not run destructive restore, key activation or host repair as a deployment smoke test. Production private infrastructure evidence stays private.
