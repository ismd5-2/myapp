# LDR implementation checkpoint — 2026-11-27 ICT

Scope: isolated branch ci/lab-disaster-recovery, based on
3ff893d4127b71344bbf2f0221f35cd6f0793a1a of repository 1414460988.
The original CI_LAB_DISASTER_RECOVERY.md remains the acceptance contract.
No change to main, production, runner registration, readiness flags, timers,
existing fixtures or existing volumes. No real backup upload.

## Verified on existing lab (not a fresh-host drill)

- Ubuntu 24.04.5 LTS, x86_64, 7951 MiB RAM total, about 72 GiB free on latest probe.
- KVM API version 12 reachable, NTP synchronized; HTTPS probes to GitHub,
  GitHub API and Ubuntu cloud images passed.
- Node v22.23.4, QEMU 8.2.2, Docker 29.9.2 observed; versions are observations,
  not a verified portable dependency lock.
- Inventory script scoped to /srv, /opt and /home/quangit-runner at depth 3:
  52 worktrees, 19 dirty, 13 unknown status, 18 without verified local HEAD,
  4 positively identified with untracked entries; counts overlap and are not
  an exhaustive or remote-push audit. 12 containers and 34 volumes observed.
  No file contents, logs, credentials or volume data exported.
- age was absent from the installed host PATH. Downloaded Ubuntu candidate
  package 1.1.1-1ubuntu0.24.04.3, checked its SHA-256 against APT metadata,
  extracted into private temporary test space only. Preflight passed with
  temporary age on PATH; this does not provision age on the host.
- Exact Git blob 71f2b7e572feb4d720c37c969c142b01bd401846 of the committed
  verifier was fetched back and rerun: 12/12 selftests passed.
- An attempted separate encrypted restore rehearsal was rejected by the remote
  command tool. It was not executed or committed. Encryption roundtrip,
  offsite recovery, backup completeness and DR time are not certified.

## Operator commands (read-only except synthetic temporary selftests)

Run from the isolated branch checkout on a lab, not production:

    python3 scripts/ci-lab-inventory.py
    python3 scripts/ci-lab-dr.py selftest
    python3 scripts/ci-lab-dr.py preflight --network

Inventory --local-detail is local operator-only: do not upload the raw output.
The preflight default candidate thresholds are 7500 MiB total RAM and 40 GiB
free disk, not per-role capacity certification. Exit 2 means blocked or
incomplete. The staged verifier requires the owner-reviewed path-to-role
allowlist, independently expected source SHA and a private staging directory.
It rejects wrong repository/SHA, unexpected or missing paths, traversal,
symlinks/hardlinks, duplicate JSON keys, size/hash mismatch and prohibited
names. It verifies staged files only; it is not archive extraction,
secret-content scanning, encryption, publication or a recovery point.
Limits are 64 MiB per file, 256 MiB aggregate, 1000 entries. Reassess limits
and staging ownership before any real data use.

## Work package status

| ID | Status | Remaining acceptance |
| --- | --- | --- |
| LDR-01 | Partial, repeatable inventory | Audit remote reachability, owner classify all dirty/unknown worktrees and required fixture/volume dependencies; identify service owners and pinned inputs |
| LDR-02 | Partial, read-only preflight | Portable bootstrap/apply, idempotent rerun, pinned packages, role capacity, clean-host proof |
| LDR-03 | Pending | Portable runner and fixture recipes, identity issuance, role boundaries and independent acceptance |
| LDR-04 | Partial, staged manifest contract | Content scanning, encrypted archive, separate R2 policy/credentials, verified upload/download, complete marker |
| LDR-05 | Partial, negative staged-verifier tests | Safe extraction, staging publication, fresh runner registration, interruption and rollback tests |
| LDR-06 | Pending | Scheduling, verified catalog, cache and retention; no automatic deletion |
| LDR-07 | Pending | Durable task-center integration and independent health view |
| LDR-08 | Blocked for final acceptance | Independent clean compatible host, actual offsite restore, exact tree and all required role/CI evidence |
| LDR-09 | Blocked | Measured RPO/RTO, independent evidence, owner sign-off, cutover approval |

## Owner inputs before live backup or independent drill

1. Confirm a dedicated private lab-only R2 destination and separately scoped
   upload/restore credentials, with encryption identity held independently.
   Do not send credentials in chat. No reuse of production credentials.
2. Confirm which unpushed patches and persistent synthetic fixtures/evidence
   matter, proposed retention (7 daily / 4 weekly / 3 monthly) and budget.
   No blanket snapshot, no automatic destructive retention.
3. Provide independent fresh VPS for the final drill (same-host VM is only
   interim simulation). Reissue runner identities via the approved method.
4. Explicitly approve role-by-role readiness only after mandatory evidence.
   QUANGIT_LAB_DR_READY and new role readiness gates must not be enabled by
   this checkpoint. Existing release gates remain independent.

RPO and RTO are unmeasured. Do not claim protection from complete lab loss
until an independently accessible verified offsite backup has been restored.
