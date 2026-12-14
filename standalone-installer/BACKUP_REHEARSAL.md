# ISMD5 Standalone — Phase 14: Backup/Restore Evidence Audit

**2026-11-04 follow-up:** the separate `ci_backup_acceptance.py` now executes
real synthetic Mongo/Redis backup/restore and database restart recovery on
GitHub-hosted disposable runners. It uses newly created source and target
projects, never a VPS or the Phase 16 volumes. See
[consolidated acceptance](REMAINING_ACCEPTANCE.md) for scope and required markers.
This does not change the offline auditor's trust model or certify VPS/application
rollback. A live CI PASS must be verified separately at its exact source SHA.

**Status: isolated offline auditor + simulated tests, not an automatic backup/restore executor.**
No Docker commands, application writes, network requests, external registry, Nginx or Fleet actions occur in this phase. A real rehearsal on a separately approved disposable VPS remains pending. Do **not** use VPS 1 or VPS 2; VPS 3 has been deleted. Draft PR #310 must stay Draft.

## Scope and trust boundary

The goal is to verify an operator's **pre-/post-restore evidence** without ever restoring a database into the original ISMD5 service. `backup_rehearsal.py` reads a pre-existing private evidence folder and compares:

- A separately trusted SHA-256 pin of the canonical `rehearsal.json` manifest.
- The byte-level SHA-256 and size of MongoDB `mongo.archive.gz` and Redis `redis.rdb` artifacts. Checks the `REDIS` + four-digit RDB version header (this does **not** prove a Redis RDB is otherwise valid).
- Normalized MongoDB database `ismd5`: collection names, exact collection document counts, content digests and total document count. Requires a nonempty `qit_dr_sentinel` collection.
- Normalized Redis DB 0: key count, dataset digest and a present lab-only sentinel.
- Separate Docker volume identities for source and restore, and unchanged original volume identities and logical fingerprints after the rehearsal.
- Explicit operator attestations that clone was empty, `noPublishedPorts=true`, a separate Docker network was used, source containers did not restart, volume deletion did not occur, rollback preserved all volumes, both restore commands returned exit code 0, and a quiesced test fixture was used.

The snapshot digests must use the **same deterministic serialization algorithm** for source and restore (for example canonical extended JSON sorted by collection and `_id` for MongoDB; type-aware binary-safe key/value encoding sorted by key for Redis). **Snapshot capture tooling and actual restore execution on the new lab are still outstanding**. Do not fabricate these digests, assume an application healthcheck proves data equality, or use sensitive document contents as evidence. Backup/restore of non-quiesced application data requires additional consistency testing.

## Step 1 — Generate the safe plan (works without Docker)

```bash
python3 standalone-installer/backup_rehearsal.py --plan \
  --commit 'INDEPENDENTLY_APPROVED_40_HEX_GIT_SHA' \
  --domain lab.example.com --json
```

Output is a read-only schema summary; it doesn't create files, volumes or containers.

## Step 2 — Conduct the actual restore on a NEW disposable lab VPS (future, separately authorized)

First validate the lab marker, independent signed ISMD5 release, source Compose ownership and application readiness using `lab_acceptance.py`. Use **only synthetic seed datasets**, never production personal data. Prepare a consistent backup during a quiesced lab-write window, then create a **new** `ismd5-dr-<12 lower hex>` rehearsal project, with its own Docker network and volumes and **no published ports**. Restore the MongoDB archive and Redis RDB only there; compare dataset fingerprints. Prove the original service and volumes remain intact before and after rehearsal. Preserve all backup/clone volumes and review any later cleanup separately; `docker compose down -v`, `docker volume prune` and restore into the original project are prohibited.

The precise command-level backup and isolated-restore procedure must be reviewed and dry-run on the approved lab host before live execution. This Phase 14 code never invokes such commands; treat this step as pending, not completed.

## Step 3 — Evidence packet

Only after **real** execution and independently captured evidence, use a private folder with these **exact six files**:

```text
private-rehearsal/
├── rehearsal.json
├── mongo.archive.gz
├── redis.rdb
├── source-before.json
├── restore-target.json
└── source-after.json
```

`rehearsal.json` must be canonical ASCII JSON with sorted keys, no extra whitespace, and one trailing newline. It must specify `schemaVersion=1`, `kind=ismd5-standalone-restore-rehearsal-v1`, `repository` matching the verified source `owner/repository`, exact commit and lab domain, `sourceProject=ismd5-standalone`, `restoreProject=ismd5-dr-<12 hex>`, `labMarkerVerified=true`, `fleetResourcesDetected=false`, `productionCertified=false`. It contains `sourceVolumes` and `restoreVolumes` maps with exactly `mongo_data`, `mongo_config`, `redis_data` mapped to their respective `<project>_<volume>` names. It contains `archives.mongo`/`archives.redis` entries with exactly `file`, `sha256`, `bytes`, and `snapshots.before`/`snapshots.restored`/`snapshots.after` with `file`, `sha256`. `restoreAssertions` includes all nine explicitly named boolean/integer fields in source code.

Snapshot JSON files are canonical and hold only **digests, counts and synthetic sentinel presence**, never secret passwords or raw customer data. They contain `schemaVersion=1`, `kind=ismd5-dr-logical-fingerprint-v1`, `commit`, `domain`, `role` (`source` or `target`), `mongo`, `redis`, `volumeIds` (SHA-256-style volume identity fingerprints). Mongo `collections` maps each name to `count` and `sha256`; `datasetDigest` and `totalDocuments` cover all collections. Redis includes `database=0`, `keys`, `datasetDigest`, `sentinelPresent=true`. Original source volume IDs before and after must match; restore IDs must differ.

**Evidence is an operator claim**, not independently measured live state. The checksum pin for `rehearsal.json` must be approved through a separate trusted channel, not copied from an untrusted packet itself. An independently signed Phase 13 reviewer packet is required for further acceptance; this Phase 14 format is *not* signed on its own.

## Step 4 — Offline audit; does not modify the VPS

```bash
python3 standalone-installer/backup_rehearsal.py --audit \
  --commit 'INDEPENDENTLY_APPROVED_40_HEX_GIT_SHA' \
  --domain lab.example.com \
  --folder /home/operator/private-rehearsal \
  --trusted-manifest-sha256 'INDEPENDENTLY_VERIFIED_64_HEX_SHA256' \
  --json
```

Optionally use `--receipt /home/operator/new-private-audit-receipt.json`; it creates only a new 0600 file, never overwrites existing data. `--audit` rejects missing/extra files, symlinks, weak permissions, changed backup bytes, Redis header corruption, schema drift, mismatched collection/key counts and fingerprints, source/restore volume overlap, source volume changes, missing lab marker attestation, Fleet presence, failed restore exit, and unsupported rollback claims.

Even on a structurally consistent packet, it returns **`status=offline-evidence-consistent-pending-independent-review`**, `backupCreatedByThisTool=false`, `restoreExecutedByThisTool=false`, `actualDockerStateIndependentlyVerified=false`, `operatorAssertionsNotLiveProof=true`, `readyToDeploy=false`, and `productionCertified=false`. A fake archive with a valid SHA cannot be promoted to a genuine restored backup; only a separately witnessed lab drill can supply that evidence.

## Tests

```bash
python3 -m unittest discover -s standalone-installer/tests -p test_backup_rehearsal.py
node --test test/unit/standaloneBackupRehearsal.test.js
```

Fixtures use a **fake** Mongo archive and a fake Redis header, never live databases. Fixture success is not MongoDB or Redis backup-format acceptance. New disposable VPS testing and a concrete backup/capture/restore driver are the next blocking gates. Release remains unreleased, PR #310 Draft, production untouched.
