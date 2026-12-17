# Verified Recovery Operations — R3

Core **1.42.0**, checked **2026-10-08**. Builds on P3; no second backup/task system.

## Operational status

**Local recovery verification implemented. Offsite, external key escrow and full-service RTO remain BLOCKED/UNKNOWN.** Local backup and a successful isolated drill do not establish recovery after losing this VPS.

Pre-change inventory at 2026-10-08 16:32 Vietnam:
- Production core 1.41.1, release SHA 665e99de224da0c8553d4524a8d1082d3e9edc7b.
- Daily backup enabled, 03:00 UTC / 10:00 Vietnam; last completed successfully.
- Latest scheduled recovery point: 2026-10-08T03-00-00-052Z-363197, core 1.39.0; about 6.5 hours old. Its runtime archive predates locales/runtime.
- Local count retention: 14; age cleanup enabled at 03:30 Vietnam, retention 3 days. Both policies apply, so weekly drill history can outlive its recovery point.
- Weekly drill already enabled by the administrator: Sunday 04:30 Vietnam. Existing choices retained.
- Offsite disabled/unconfigured, retention setting 30, no uploaded or verified point.
- Local TOTP key has valid format. External escrow location and independent retrieval have not been confirmed.
- VPS available disk approximately 9.3 GB; available memory approximately 898 MB before test containers.

A fresh local recovery point was created without pruning existing backups:
2026-10-08T09-40-40-682Z-105831, snapshot core 1.41.1.
Evidence for that snapshot is in R3_RECOVERY_EVIDENCE.json. It does not certify a subsequent release or offsite recovery. Current operational evidence is in the DR status response/SystemTask/Audit/Event records; each new backup must be drilled separately.

## What the drill now proves

1. All four recovery artifacts are unique, required and checksum-valid. Incomplete/duplicate manifests and corrupt Mongo payloads cannot be DR-ready.
2. Source archive is safely extracted and its package version matches the recovery manifest.
3. Each declared runtime directory exists after extraction. Count, bytes and content digest are recorded per root: uploads, custom code, addon-data and locales/runtime for new backups.
4. Mongo is restored into a random disposable database; restored BSON is reread as typed EJSON and compared with the original checksum/byte count, beyond document counts.
5. Every v1 AES-GCM value is decrypted using the supplied recovery key. Only aggregate counts/status leave the verifier; plaintext, user identities, file names and provider secrets are absent from evidence. Legacy plaintext provider values are counted separately.
6. Temporary databases and extraction directories are removed on success and failure.
7. Evidence version 2 records backup ID, manifest digest, snapshot time/application identity, verification scope and outcome. Old P3 drill records cannot certify a new point.

Status ties local evidence to the latest existing checksum-valid recovery point and its manifest digest, rejects stale/future evidence and keeps local/offsite outcomes separate. Offsite RPO uses the verified snapshot creation time, not the upload timestamp. Live remote inventory must match the verified point; provider/inventory failures remain unknown.

## Isolation evidence and limits

The real local snapshot is copied from a read-only backup volume into scratch staging. Its files/source and Mongo payload are restored using a separate disposable mongo:8 container with network none; the verifier shares only that isolated loopback namespace. There are no production database/runtime mounts in the verifier. Only the TOTP recovery key is passed transiently through stdin; no secret file is created.

This models empty Mongo storage and empty extraction directories. It does **not** boot the restored app, execute addon hooks, send email, invoke external jobs, or prove a fresh VPS can retrieve its keys. Index rebuild, image/dependency build, DNS/TLS, proxy setup, application startup and admin login are outside the measured drill duration.

The displayed drill target is 120 minutes by default. Full-service RTO remains unknown until a clean-host exercise measures provisioning through successful login. RPO is 24 hours by default. A verified local point does not establish offsite RPO.

## Commands

In the production root:

    docker compose exec -T app node scripts/dr-operations.js report
    docker compose exec -T app node scripts/dr-operations.js drill --source local
    docker compose exec -T app node scripts/dr-operations.js drill --source offsite --id BACKUP_ID

These commands report or verify only; they never apply a production restore. CLI drills run the resource/recovery-point eligibility check. The existing dr-restore.js destructive command and its explicit confirmation remain separate.

Keep the backup ID and checksum-bound evidence together. A new release backup must show its own version/SHA in recovery.json; historical records are not release evidence for main HEAD.

## Scheduling and resources

As of 1.128.2, an enabled offsite destination with bucket and credentials activates the built-in schedules. DR_DRILL_ENABLED=true also permits local-only setup. The scheduler adopts only enabled, unmodified legacy defaults. It preserves custom, disabled and archived jobs. Managed jobs run every half RPO (maximum 24 hours). Successful scheduled backups bring the drill forward. Interrupted or failed runs retry with bounded backoff. Local and remote evidence must independently match the current recovery point. See [scheduling](DISASTER_RECOVERY.md#lịch-drill).

The preflight reserves at least 512 MiB or ten times compressed backup size and requires at least 128 MiB host free memory. This is a conservative estimate, not protection against arbitrary archive expansion or a cgroup memory guarantee. Operators must size clean-host resources from observed extracted byte counts. Do not enable a new schedule merely because a unit test passes.

## Offsite and escrow setup still required

1. Choose an existing S3/R2/MinIO bucket/account and configure the current offsite settings. R3 does not register a provider or buy infrastructure.
2. Save JWT_SECRET and TOTP_ENCRYPTION_KEY independently of this VPS; also BACKUP_ENCRYPTION_KEY if separate. Include provider access/recovery details and SSH/update material when needed. An env file on this VPS or inside the local backup volume is not external escrow.
3. Retrieve the independently stored keys on an isolated clean host and verify encrypted credentials/offsite archive decryptability. Record date, operator, recovery point, scope and outcome without storing the keys in the report.
4. Upload a current recovery point, verify from the actual encrypted remote object, reconcile remote inventory and measure snapshot age.
5. Perform the clean-host service exercise, including image build, migrations compatibility, uploads/custom/addon-data/locale checks and admin login; measure elapsed time against RTO.
6. Only then mark full disaster-recovery readiness DONE. Until then R3 stays operationally BLOCKED for loss of this VPS.

The standard recovery runbooks remain in DISASTER_RECOVERY.md and DEPLOYMENT.md.
