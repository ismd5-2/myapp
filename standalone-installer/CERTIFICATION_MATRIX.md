# ISMD5 Standalone — Phase 13: signed lab acceptance evidence matrix

**Status: offline review tooling only (not production certification).** This phase
adds `certification_matrix.py` to define and evaluate an acceptance contract for
a *future, independently authorized, disposable* installation lab. No live
Docker/MongoDB/Redis, Nginx/aaPanel, HTTPS, SELinux or backup/restore tests were
performed in Phase 13. VPS 3 was deleted; do not contact it. VPS 1 and VPS 2
are not test hosts, and Fleet/Load Balance remain separate and untouched.

The contract is intentionally stricter than a green HTTP healthcheck:
application health cannot replace evidence of authenticated database/cache
operation, effective ingress/HTTPS, backup and independent restore, rollback,
registry provenance and preservation of Docker volumes.

## 1. Generate the required OS and ingress matrix (safe anywhere)

```bash
python3 standalone-installer/certification_matrix.py \
  --plan --commit FULL_40_CHARACTER_APPROVED_SHA --json
```

This is **read-only** and emits 12 target scenarios: Ubuntu 22.04, 24.04, 26.04,
Debian 12, Debian 13 and AlmaLinux 9.x, each with **clean-host** and
**aaPanel-existing-site** ingress. The project remains x86_64-only. AlmaLinux
must be tested with **SELinux Enforcing**, without changing `setenforce` or
applying blanket policy exceptions. Every test instance needs its own identity
and **freshly reset, isolated storage/volumes**. A single authorized lab VM may
be reprovisioned from an independently verified clean snapshot between
scenarios; 12 simultaneously running VPSs are *not* required. Do not treat a
previously used production node as a clean snapshot.

## 2. Actual evidence required per scenario

Every accepted case must include:

| Check ID | Actual lab evidence to collect (no secrets) |
| --- | --- |
| `docker-compose` | Exact Compose project and expected running service versions/health |
| `fleet-isolation` | No Fleet worker, owned volumes/networks only, no unrelated changes |
| `network-isolation` | App on 127.0.0.1, Mongo/Redis ports not published |
| `nginx-effective` | Effective Nginx config test and exact vhost/domain ownership, without modifying another site |
| `tls-verified` | Valid, host-matching HTTPS certificate; no disabled certificate checks or redirects to another app |
| `mongo-redis-auth` | Authenticated MongoDB replica-set check and Redis ACL check |
| `readiness` | Successful local app readiness AND intended HTTP/HTTPS route |
| `backup-created` | Dedicated, timestamped backup from the standalone namespace only |
| `restore-in-isolated-target` | Restore into a separately created empty lab container/project/volume (never live data) |
| `restore-data-integrity` | Independently compared record counts and deterministic checksums before/after restore |
| `rollback-preserves-volumes` | Isolated lab rollback rehearsal with no database/secret volume deletion |
| `source-and-registry-provenance` | Reviewed Phase 12 signed-release and OCI registry verification receipts |

In addition, each case includes **the original unmodified JSON output** of
`lab_acceptance.py --json --nginx-site <reviewed-lab-site> --check-https`
produced **on that authorized disposable VPS**. Its six checks
(`compose-inventory`, `image-digests`, `mongo-redis-auth`, `local-readiness`,
`nginx-site-static-review`, `public-https`) must pass. The Phase 5 report
still lists backup/restore, effective Nginx and signed release as pending:
Phase 13 requires *separate* evidence for each rather than silently ignoring
those pending gates.

**Important:** Do not restore into live MongoDB or Redis, reuse production
backups for a test, publish secret-bearing container logs, print private keys,
or run installer Apply commands on VPS 1/2. Collect only redacted, bounded test
results. Independently approve the genuine app/DB image digests before each
scenario. Check real SELinux AVC logs when testing AlmaLinux.

## 3. Evidence packet format and independent signing

An operator/reviewer prepares a private local folder containing:

```text
lab-evidence/
├── attestation.json
├── attestation.sig
├── reviewer-public.pem
└── logs/
    ├── ubuntu-22.04-clean/
    │   ├── phase5.json
    │   ├── docker-compose.txt
    │   ├── fleet-isolation.txt
    │   ├── ... one .txt file for each required check ...
    │   └── source-and-registry-provenance.txt
    └── ... 11 other scenario folders ...
```

`attestation.json` is canonical, ASCII JSON (sorted keys, no insignificant
spaces, trailing newline), with `schemaVersion:1`,
`kind:"ismd5-phase13-lab-evidence-v1"`, the exact Git commit, project
`ismd5-standalone`, `repository` matching the verified `GITHUB_REPOSITORY` or `UPDATE_GITHUB_REPOSITORY`, `synthetic:false`,
`productionCertified:false`, `readyToDeploy:false` and a `cases` array.

Each case contains exact keys `case`, `os`, `version`, `ingress`, `selinux`,
`arch`, `hostFingerprint`, `domain`, `labMarkerVerified:true`,
`fleetResourcesDetected:false`, `checks`, `phase5`. The `checks` map has the
**12 specified check names**, each with `status:"pass"` and the SHA-256 of
its corresponding text evidence file; `phase5.sha256` binds `phase5.json`.
Each `hostFingerprint` is a **fresh lab-instance identifier** (64 hex) and
must be unique to that scenario even if a lab VM is reprovisioned. Do not use
actual credentials or private device-identifying values as fingerprints.

The reviewer must independently inspect the original raw evidence and sign
the **exact** canonical attestation with an Ed25519 key *outside this
repository*, for example on an isolated signing host:

```bash
openssl pkeyutl -sign -inkey /secure/lab-review-key.pem \
  -rawin -in /private/lab-evidence/attestation.json \
  -out /private/lab-evidence/attestation.sig
# Export the corresponding PUBLIC key only, and independently approve its DER SHA-256:
openssl pkey -in /secure/lab-review-key.pem -pubout \
  -out /private/lab-evidence/reviewer-public.pem
openssl pkey -pubin -in /private/lab-evidence/reviewer-public.pem \
  -outform DER | sha256sum
```

This tool intentionally **does not sign** or fabricate evidence. The approved
reviewer key fingerprint must come from a different trusted channel than the
evidence packet. Signing by itself does not prove the reviewer inspected the
actual lab; follow a separately documented approval process.

## 4. Audit the signed packet without changing any server

```bash
python3 standalone-installer/certification_matrix.py --audit \
  --commit FULL_40_CHARACTER_APPROVED_SHA \
  --evidence /private/lab-evidence \
  --trusted-reviewer-key-sha256 INDEPENDENT_ED25519_PUBLIC_KEY_DER_SHA256 \
  --json
```

The verifier rejects partial matrices, unsupported OS versions, AlmaLinux
without SELinux Enforcing, duplicate lab instance identities, Fleet ownership
claims, dirty/altered evidence logs, unexpected or symlinked files, missing
Phase 5 checks, mismatched SHA-256, wrong key or invalid Ed25519 signature.
It never runs `docker`, `nginx`, `apt`, `dnf`, `curl` or any network call, and
never edits evidence or host configuration.

Even when the signed packet is structurally complete, the output says
`status=signed-evidence-complete-for-independent-review`,
`claimsIndependentlyObservedByTool=false`, `manualAcceptanceRequired=true`,
`readyForPublicRelease=false`, `readyToDeploy=false`, and
`productionCertified=false`. **A signature certifies packet integrity and
reviewer identity, not the truth of its underlying test results.** Final
production acceptance must separately corroborate the live tests and obtain
explicit owner approval before enabling any release/publishing workflow.

## 5. Isolated tests

```bash
python3 -m unittest discover -s standalone-installer/tests -p test_certification_matrix.py
node --test test/unit/standaloneCertificationMatrix.test.js
```

Test fixtures generate **synthetic** lab receipts, 12 matrix scenarios and
real *ephemeral* OpenSSL Ed25519 keypairs, and attempt tampering. They do not
represent actual executed runtime tests, image publication, HTTPS, or a
backup/restore drill. Do not claim live Linux or aaPanel certification based
on fixture pass status. Keep PR #310 Draft, not merged or deployed.

## Phase 14 backup/restore evidence extension

For each scenario's `backup-created`, `restore-in-isolated-target`, `restore-data-integrity` and `rollback-preserves-volumes` checks, future reviewers can use the Phase 14 offline `backup_rehearsal.py --audit` receipt as supporting evidence. It checks ZIP-free Mongo archive/Redis RDB byte hashes, pre-/post-restore logical data digests and non-overlapping volume identities, **not** actual live backup execution or external approval. The matching read-only receipt must be independently corroborated and bound into the Phase 13 signed packet; the current Phase 13 verifier does not automatically authenticate this new receipt. No production certification is granted. See [BACKUP_REHEARSAL.md](BACKUP_REHEARSAL.md).
