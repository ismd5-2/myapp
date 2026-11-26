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

## Increment 1 of 2 — implementation update (2026-11-27 ICT)

This update supersedes the earlier implementation-status rows, not the original
acceptance contract. No main merge, production change, readiness activation, new
runner registration, existing service mutation, real backup or retention deletion.

### Implemented and checked

- scripts/ci-lab-archive.py: owner-only staging, explicit path/role allowlist,
  bounded uncompressed ZIP, per-file SHA-256, exact repository and source SHA,
  backup ID, UTC manifest, UTF-8-only payload, basic potential-secret scanning,
  age X25519 pack/decrypt path, ciphertext receipt, no overwrite or live publish.
  Maximum 16 MiB/file, 64 MiB payload, 500 files. This deliberately limits memory
  and scope; no raw DB dumps, arbitrary binary archives or host credentials.
  Signature-pattern scanning is not proof of secret absence: manual classification
  and review remain mandatory. Run only in owner-controlled private paths without
  concurrent writers or shared mutable ancestors. A failed write leaves an
  uncertified stage; use a new empty destination on retry, never consume partial data.
- Exact tested archive Git blob c3fb23c344c9e9fbce14ec318816fb7e60906c20 was
  verified against the repository. Local Python selftest: 10 passed, 1 skipped
  because age/age-keygen were absent from the isolated execution environment.
  Remote archive test command was denied by the remote execution control; no
  attempt to bypass it. No real ciphertext roundtrip is certified.
- scripts/ci-lab-policy.cjs: advisory dependency-lock and candidate capacity
  planning for admission, UI, Full CI, shared and builder roles; explicit digest
  and HTTPS provenance syntax checks, loopback fixture policy, fresh identities,
  no host Docker socket/mount, no execution or readiness authorization. The lock
  describes expected inputs; it does not prove downloaded bytes or signatures.
- Recovery catalog planner: validates supplied repository/SHA, ciphertext and
  download hashes, timestamp ordering, completed restore/fixture flags and marker;
  rejects duplicate IDs and local-only or missing evidence. Computes 24-hour
  age and proposes 7 daily/4 weekly/3 monthly recovery points, protecting the last
  recorded good point. Never deletes or authorizes deletion. Evidence is
  caller-supplied, not independently authenticated; not a readiness gate.
- 28 policy logic checks passed in a standalone JavaScript runtime, before the
  source was serialized and committed. Full Node checkout regression is pending.
- test/unit/ci-lab-recovery.test.js and ops/ci-test-registry.json: registered
  the three local contract checks. Registry count 747 (previously 746); actual
  repository-wide registry regeneration and CI wrapper execution remain pending.

### Candidate host capacity (not certified)

| Role | vCPU | Guest RAM MiB | Host reserve MiB | Free disk GiB |
| --- | ---: | ---: | ---: | ---: |
| Admission | 2 | 2048 | 2048 | 20 |
| UI | 2 | 3072 | 2048 | 30 |
| Full CI | 4 | 6144 | 2048 | 50 |
| Shared | 2 | 4096 | 2048 | 30 |
| Builder | 4 | 4096 | 2048 | 40 |

These are conservative design proposals, not new host configuration. Previous
quangpro memory observations (~5 GiB available) would not meet the proposed Full
CI, shared or builder headroom; UI is borderline and must be measured again.
Only one new managed guest at a time. Do not stop existing services for capacity.

### Commands and boundaries

    python3 scripts/ci-lab-archive.py selftest
    node scripts/ci-lab-policy.cjs selftest
    node --test test/unit/ci-lab-recovery.test.js
    LDR_REQUIRE_AGE=true node --test test/unit/ci-lab-recovery.test.js
    node scripts/ci-lab-policy.cjs role-plan /private/path/role-plan.json
    node scripts/ci-lab-policy.cjs catalog-plan /private/path/catalog.json

Role input: role, expectedSha, lock (schema:1, repositoryId:1414460988,
sourceSha, inputs array of id/version/sha256/source), host (os, arch, kvm, ntp,
tls, vcpu, availableRamMiB, freeDiskGiB, activeManagedGuests,
existingResourcesReviewed). Real pinned lock entries have not been filled; never
use synthetic test checksums as a real dependency lock. Catalog input: points
array per validPoint contract in the script. Neither JSON input is authoritative
proof by itself. Do not feed credentials into these planners.

### Updated acceptance status

| ID | Increment 1 | Remaining |
| --- | --- | --- |
| LDR-01 | Repeatable lab inventory | Owner classification and complete dependency/remote reachability audit |
| LDR-02 | Preflight and advisory role/dependency plan | Actual portable idempotent bootstrap and immutable input verification |
| LDR-03 | Candidate role/capacity/isolation contracts | Actual reproducible guest, shared/builder and fixture provisioning; fresh identities and job evidence |
| LDR-04 | Local archive, encryption interface, receipt, manifest and negative offline tests | Real age test, separate R2 transport and complete marker, independent key custody, actual verified upload/download |
| LDR-05 | Bounded safe local decode and staging | Real age restore, atomic publication/rollback where appropriate, migration and runner registration |
| LDR-06 | Catalog/age/retention advisory policy | Durable catalog, scheduling, cache budget, separate credentials, verified lifecycle |
| LDR-07 | Pending | Task Center, persisted receipt/health and sanitized progress integration |
| LDR-08 | Blocked for final acceptance | Fresh independent host, approved offsite destination and credentials, role/CI drill |
| LDR-09 | Blocked | Actual measured RPO/RTO, mandatory evidence, owner sign-off and separate cutover approval |

Increment 2 must continue all outstanding work that can be done without live
credentials or infrastructure. A two-increment implementation target cannot waive
external dependencies: no real offsite or independent-host sign-off is possible
until the owner provides those prerequisites. Keep all readiness gates disabled.
