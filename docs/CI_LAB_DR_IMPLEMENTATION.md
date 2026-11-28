# LDR implementation checkpoint — 2026-11-27 ICT

> **Continuation entry point (2026-11-27):** [Codex handover, current progress and prioritized backlog](CI_LAB_DR_CODEX_HANDOVER.md). Read this before executing any new LDR task. The original acceptance contract remains mandatory; the handover does not authorize activation.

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

## Increment 2 of 2 — candidate implementation and acceptance checkpoint

Supersedes prior pending test counts. CI candidate docs synchronized to
7ded67fcb7ae57c0f834bdd485737291bbfaf8b0 (only two documentation changes from
the original 3ff893d4 baseline). No main merge, production deploy, readiness
write, registration, old service/volume mutation, real R2 operation or timer
installation. The operator runbook is CI_LAB_DR_RUNBOOK.md.

### Actual evidence (existing quangpro, not independent host)

- Read-only inventory: 54 discovered worktrees; 21 dirty, 13 unknown status,
  20 no verified local HEAD, 4 positively identified with untracked entries.
  Cached remote refs contain HEAD for 6, do not contain it for 25, unknown for
  23. These are local cached refs, not proof that commits are absent from GitHub.
  Counts overlap. 12 containers, 34 volumes, 7 relevant services. No raw
  worktree file contents or fixture data exported.
- Direct git ls-remote on lab for private LDR branch returned exit 128;
  exact full repository checkout and remote-push audit not obtained. GitHub
  Connector read/write worked; selected source/test blobs transferred to
  private test workspace and verified individually. No production token reused.
- Lab had 7951 MiB total RAM, 5047 MiB available and 73 GiB free at probe.
  Previous KVM/TLS preflight retained. The 3 public tool archives matched
  SHA-256 and previously saved release metadata; Mongo/Redis RepoDigests were
  observed. See partial ops/ci-lab-inputs-observed.json; not a complete lock.
- Existing temporary age package (previously verified against APT metadata)
  used without system installation. Real local age encryption/decryption,
  corrupted ciphertext rejection, full pack/restore after removing synthetic
  source, and wrong identity rejection with empty restore stage passed.
- Final command on private copied source set:
  PATH=<isolated-age-bin>:$PATH LDR_REQUIRE_AGE=true node --test test/unit/ci-lab-*.test.js
  Node v24.22.2, Python 3.12.3: 29 passed, 0 failed, 0 skipped.
  Includes three wrapper tests for 12 manifest, 13 archive and 28 policy
  checks; other 26 Node checks cover bootstrap (4), R2 (9), CLI (2),
  observer (7), schedule (4). No full project CI or mandatory role suites.
- Final selected 21 code/test file Git blobs matched the committed source
  versions (after project Prettier normalization); Node syntax and Prettier
  check passed. Test Registry manifest lists 752 paths; exact full repository
  regeneration is pending because full checkout was unavailable.
- Source check tested against synthetic clean git tree (600 tracked registry
  entries); rejects mismatches, dirty/ignored files. Not real candidate tree
  verification. Actual R2 SDK network operation not attempted; object transport
  tests use a mock store, signatures use temporary test keypairs only.
- Independent observer verifies signed report freshness, projects stable task
  IDs and bounded progress and refuses stale/missing records. Unit-level
  integration with actual task catalog and report file passed. Admin card and
  reconcile wiring syntax checked, not live database/browser acceptance.

### Candidate deliverables and remaining acceptance

| ID | Candidate implementation | Not yet accepted / blocker |
| --- | --- | --- |
| LDR-01 | Repeatable inventory, cached ref evidence, partial observed dependency list | Owner-approved per-asset classification, live remote reachability and fixture dependencies |
| LDR-02 | Host preflight, exact clean checkout/registry and byte verification, role plan | Actual portable package/bootstrap apply, fresh patched guest base, complete verified lock and fresh-host test |
| LDR-03 | Five role profiles, pinned loopback ephemeral Mongo/Redis recipe for Full/shared | Role provisioning/egress, actual fixture services for UI, builder/shared/Admission/UI/Full job proof |
| LDR-04 | Real local encrypted archive, R2 create-only upload/readback/download, signed complete marker contract and operator CLI | Approved private R2 destination and scoped separate credentials, independently held keys, real provider write/read/restore and complete marker |
| LDR-05 | Strict local staging restore, synthetic source loss and wrong-key tests, no overwrite | Independent host migration, atomic live publication if needed, fresh runner registration and rollback drill |
| LDR-06 | Durable daily/prechange orchestration, lock, retry reuse, budget, advisory catalog/retention | Approved actual schedule/timer, durable offsite catalog collector, cache budget/mirror, live lifecycle proof |
| LDR-07 | Six read-only task kinds, signed observer adapter, System Health card, offline/stale states | Independent publisher/key custody and live Mongo/Task Center/browser acceptance, deployment separately authorized |
| LDR-08 | Local synthetic source-loss rehearsal and runbook only | Independent clean VPS, actual offsite restore, real exact-head runner jobs and fallback/failure evidence |
| LDR-09 | Operator runbook and explicit fail-closed handoff | RPO/RTO measurements, owner approval and independent sign-off; activation forbidden until evidence |

All live operations and retention remain disabled/not performed by this
implementation. No RPO/RTO measurement or actual DR coverage is certified.
The two planned implementation increments have been performed to the extent
possible without external prerequisites; remaining engineering and acceptance
are explicitly open. Do not mark LDR-01..09 fully complete or set
QUANGIT_LAB_DR_READY based on these local tests. The owner must separately
approve destination, permissions, classified data, key custody and independent
host before live testing. Fresh-host provisioning, independent report publisher
and full regression still require engineering and validation.

## Follow-up — actual isolated toolchain materialization

Starting HEAD f7d2c2616f82cf2993d577a6e8a8034febeb4cc5. No main merge,
production change, runner registration, timer, R2 operation or readiness write.

- Added scripts/ci-lab-toolchain.py: offline, explicit-apply materialization
  of pinned Linux x64 runner, Node and gh tar archives into an owner-only
  content-addressed prefix. Checks repository/source SHA, exact release URL,
  archive byte digest, safe member paths/types, bounded member count/size,
  internal regular-file symlink targets, private directories and free space.
  Builds a new tree with an exclusive cooperative lock and a per-entry receipt;
  refuses a changed existing tree instead of replacing it. No root ownership
  import, setuid bits, package installation, service start or network access.
  The receipt detects accidental/local divergence in an operator-controlled
  directory; it is not an independent signature or a substitute for trusted
  upstream release verification. The caller must have sole write access;
  interrupted lock/stage requires owner inspection before retry.
- Actual existing quangpro rehearsal: used the three previously observed
  archives in /var/lib/quangit-ci-admission/downloads with a partial rehearsal
  lock bound to starting HEAD (not a complete independently approved lock).
  Private isolated prefix under /tmp/quangit-ldr2.omDPa1/toolchain-prefix.
  Materialized 17,674 manifest entries in 20.00 seconds; occupied 929 MiB.
  Second apply returned already-verified in 3.80 seconds; no overwrite.
  Node v22.23.5 and gh 2.106.0 --version passed using copies of the extracted
  executables as existing non-root quangit-runner with empty environment and
  temporary home. Runner.Listener present and executable, not started.
  Existing host toolchains and services were left unchanged. Temporary
  materialized prefix retained locally for audit, not offsite.
- New Python selftest: 9/9 passed (plan, actual isolated test extraction,
  idempotency, changed tree, bad digest, wrong origin, traversal, escaping
  symlink, symlink parent and lock contention covered across nine tests).
  Added wrapper in test/unit/ci-lab-recovery.test.js; final targeted LDR suite
  30/30 Node tests passed, 0 skipped with LDR_REQUIRE_AGE=true. Registry
  manifest lists 753 paths, not independently regenerated from full checkout.
  Existing ci-fast.js LDR scope already includes the wrapper.
- This advances LDR-02/03 but is not complete portable host/guest bootstrap:
  Ubuntu base, system dependency packages, browser/Docker inputs and full
  verified lock remain missing. Actual runtime role jobs, guest egress,
  independent host and R2 acceptance remain open. No recovery RTO measured.
  Full CI/exact whole-tree acceptance remains pending. Keep all gates intact.

## Follow-up — signed Ubuntu image and real offline Admission guest

Starting HEAD 77d7a24d46cd79f7f7633779dffb44fdf6998ec7, CI candidate
7ded67fc, main 2c6576da. Date 2026-11-27 UTC/ICT. All work limited to
quangpro and LDR branch. No live registration, R2, timer, main merge,
production deploy or readiness change.

- Downloaded Ubuntu Noble release-20261017 amd64 cloud image, not an old
  host disk or mutable latest URL. SHA256SUMS.gpg verified with installed
  Ubuntu cloudimage keyring; signature 2026-10-17, fingerprint
  D2EB44626FDDC30B513D5BB71A5D6C4C7DB87C81. Image SHA-256
  04e8f2461a16a44e78a370284471f29616cdd9baf1893df25807b71f985b6c94,
  621284352 bytes, qcow2 no backing file, 3758096384 virtual bytes.
  This is a verified upstream release, not proof of current security patch
  compliance. Retain versioned URL; verify fresh signed patched inputs for
  actual production-quality guest rebuild.
- Chrome for Testing 154.0.8037.57 linux64 headless-shell verified against
  official version JSON and re-downloaded exact URL. SHA-256
  5a6979d0ab7cf952ea575d35164e7bdce4872b2ced8f8a215c8f8e8eda00ee09
  matched the public browser archive in existing UI tools ISO and its stored
  checksum. No vendor signature independently obtained, no UI job executed.
- Downloaded five Docker packages (91.5 MB total, matching local installed
  versions), verified SHA-256 against existing apt-cache metadata and
  package/version/amd64 metadata. No apt install/update; do not claim fresh
  InRelease verification or complete package dependency closure. Initial
  filename path assertion expected pool/ rather than actual dists/noble/pool/
  and was corrected before all five verified. See
  ops/ci-lab-docker-packages-observed.json; main lock still incomplete.
- New scripts/ci-lab-guest-probe.py provisions an unregistered offline
  Admission VM in a private, empty /tmp workspace. Checks signed image,
  pinned tool archives, capacity; uses QEMU/KVM 2 vCPU, 2048 MiB, 12 GiB
  virtual disposable overlay, no NIC or monitor, no host mounts, read-only
  seed and ISO, restricted temporary numeric UID and KVM group only,
  no-new-privs, QEMU sandbox. No new host account or service, no credentials.
  Capacity checks are point-in-time, not a shared lifecycle reservation.
- First attempts failed closed due to cloud-localds metadata option conflict
  and QEMU privilege drop/sandbox startup. Corrected seed and used setpriv
  before QEMU starts without disabling sandbox. Final offline guest on the
  same existing lab completed successfully in 227.44 seconds (including
  image copy/ISO, boot, tool install and shutdown; excludes image download).
  Ubuntu 24.04.5 LTS; networkd wait-online timed out because no NIC;
  snapd seeding delayed cloud-final but final stage completed. Verified
  non-root ldr-runner, no sudo, no Docker socket, loopback only, marker,
  no prior runner identity, materialized 17,674 entries, Node 22.23.5,
  gh 2.106.0 and Runner.Listener 2.338.2 version output, unique success
  marker, QEMU exit 0 and poweroff. No registration, remote CI job or
  egress policy for connected role tested. Actual boot code blob
  b23a1155dbaa4caca795da93e13de301f5c710d6, rehearsal lock bound to earlier
  f7d2c2616f82cf2993d577a6e8a8034febeb4cc5, not exact whole-tree evidence.
- Original boot code removed its overlay but left transient UID ownership
  and a redundant base copy. Fixed cleanup helper, exercised it on the
  actual completed probe workspace: root-only directory/log ownership
  restored, disposable overlay and base copy absent, no QEMU or UID 64931
  process remained. Final blob 85ddbc5c59c4b330d34fda919f7310d6edc1e9bb;
  full boot not repeated after cleanup-only patch. Earlier unsuccessful
  probe evidence and public downloaded inputs remain in private /tmp
  workspaces. No existing lab disk or data deleted. Both existing runners
  and shared Mongo service confirmed active.
- Eight guest unit tests passed, including cleanup link rejection and
  preserving unrelated files. Final targeted LDR group 31/31 Node tests,
  0 failed/skipped with LDR_REQUIRE_AGE=true; 96 component checks
  (previous 88 plus 8). Registry manifest 754 paths, no full regeneration
  or whole-repo regression. Quangpro final observation 5123 MiB available
  RAM, 68 GiB free disk. Full CI role capacity still insufficient for
  proposed 6144 MiB guest + 2048 MiB reserve.
- LDR-02/03 advanced to actual same-host offline Admission guest recreation.
  Remaining: patched system package closure, connected guest egress and
  fresh runner registration/jobs, UI browser and fixture provisioning,
  guest-only Docker and Full CI on adequate host, independent observer
  publisher, classified real data, authorized offsite R2 and independent
  machine drill. No RPO/RTO or role cutover certification. Keep all safety
  gates intact.

## Follow-up — UI inputs, native fixtures and independent observer publisher

Starting checkpoint 479f133cf012a74853575fdfbc0f02ce787795a0. Work limited
to LDR branch and quangpro private test paths. No production, R2, runner
registration, scheduler enablement, main merge or readiness change.

- Extracted exactly 70 public browser dependency debs from the existing
  UI tools ISO into a private staging directory. All 68,053,522 bytes
  of packages verified against ISO SHA256SUMS and currently available
  APT package/version SHA256 records, with 0 missing metadata entries.
  Browser archive separately re-fetched in previous increment. Recorded
  package/version/architecture/size/hash in
  ops/ci-lab-browser-packages-observed.json. This is a partial observation,
  not independently fresh InRelease verification or a proven complete
  dependency closure for the new Ubuntu image.
- Added ci-lab-ui-inputs.py and four tests: exact package set, metadata
  and hashes, bounded browser ZIP extraction without symlinks/traversal,
  executable presence. Actual verify of browser and all 70 debs passed.
- Extended ci-lab-guest-probe.py for UI: 3072 MiB guest, 2048 MiB host
  reserve, 30 GiB free disk guard, no NIC, no host mounts/Docker, offline
  package install and non-root headless DOM smoke without --no-sandbox.
  Optional native fixture bundle has distinct success marker; browser
  success alone does not prove database provisioning. Real plan-only
  preflight returned signed-image-verified-plan-only, role ui,
  browserInputsVerified true. No UI VM boot or browser smoke performed:
  available RAM varied 5065–5123 MiB and final observation 5045 MiB
  below 5120 MiB threshold. No memory reserve reduction, service stop,
  or capacity claim. Admission offline evidence from earlier increment
  remains unchanged; changed guest script not exercised by a new live boot.
- Added ci-lab-native-fixture.py with six tests: exact binary lock,
  digest, non-root offline UI guest guard, fresh private workspace,
  loopback-only ephemeral Mongo/Redis processes, ownership verification
  of child listening sockets before synthetic CRUD, bounded cleanup.
  Added optional fixture bundle wiring to UI ISO and separate proof
  marker. Actual binaries (mongod, mongosh, redis-server, redis-cli)
  and runtime library closure still need independently verified native
  packages/pins, compatible version review and guest smoke; no real Mongo
  or Redis daemon started and no existing fixtures used or modified.
- Added ci-lab-observer-publish.cjs with seven tests. Dedicated observer
  signing key must differ from independent restore-proof key. Caller
  cannot inject recovery points or success tasks; publisher obtains
  points from read-only R2 fetchComplete (cipher bytes, receipt, signed
  complete marker). Stale lab observations become unknown; failed
  readback blocks fresh publication, existing report expires normally.
  Atomic report replacement, exclusive lock, private file, replay and
  symlink rejection. Explicit CLI can publish empty offline catalog with
  synthetic keys and no R2 credentials. R2 tests use mock store. Independent
  lab status observation remains operator-supplied; independent heartbeat
  collector/service, key custody, scheduling, report delivery and actual
  R2/Task Center integration remain unverified.
- Final targeted regression: 40/40 Node tests, zero failures or skips,
  LDR_REQUIRE_AGE=true. 116 component checks including wrappers'
  Python/policy selftests, 20 new checks (3 guest, 4 UI inputs, 6 native
  fixture, 7 publisher). Prettier and selected Git blob verification
  passed. Registry manifest 757 paths, not full exact checkout regeneration.
  Actual full CI and required role jobs remain pending.
- Final host observation 5045 MiB available RAM, 67 GiB disk free,
  existing two runner services and Mongo fixture active. No real
  UI/Full CI acceptance or independent recovery, no RPO/RTO measurement,
  all gates remain closed. Portable UI and fixture implementation is
  candidate code, not proof of usable recovered UI role.

## Follow-up — native fixture pins, Full CI offline Docker, heartbeat

Starting checkpoint c8df6f811e74f06a4d62e23cdc2bae674d253a4e.
No production operation, main merge, live runner registration, R2
operation, timer or readiness update.

- Downloaded MongoDB and Redis vendor APT metadata in a private workspace.
  MongoDB 8.0 Release detached signature validated with vendor key
  fingerprint 4B0752C1BCA238C0B4EE14DC41DE058A4E7DCA05, also published
  in MongoDB documentation. Redis Noble InRelease signature validated
  with HTTPS vendor-provided key fingerprint
  54318FA4052D1E61A6B6F7BB5F4349D6BF53AA0C; independent operator trust
  review still required. Exact index SHA256/size validated, then four
  packages downloaded, checked against index metadata and extracted
  without installation or maintainer scripts. Native regular binary pins:
  mongod 8.0.38, mongosh 2.14.3, redis-server and redis-cli
  6:8.12.0-1rl1~noble1 (Redis 8.12.0). Recorded package/binary hashes,
  origins and dependency declarations in
  ops/ci-lab-native-binaries-observed.json. Added packages.redis.io to
  the native source allowlist. Actual native plan verified all four
  executable bytes, no daemon started. readelf absent on lab; guest
  runtime library closure, patched version review, exact approved lock,
  fresh-host retrieval and real synthetic CRUD remain pending.
- Fresh Docker Noble InRelease signature verified against previously
  installed Docker signing key; exact index SHA256/size verified.
  All five existing downloaded Docker debs matched signed metadata,
  package identities and bytes. See
  ops/ci-lab-docker-packages-signed-observed.json. No package install,
  Docker upgrade, daemon restart or container operation on host.
- Added ci-lab-guest-docker.py: verifies exact private offline package
  bundle and pins; apply only in a disposable root Full CI VM with
  boot-specific nonce marker, loopback-only network, no host mount,
  no existing Docker/containerd socket/process or policy-rc.d.
  Offline apt simulation rejects removal and unprovided packages;
  suppresses package service startup using guest-local policy-rc.d;
  starts a dedicated local Unix socket daemon with private data/exec
  root, no bridge/iptables/IP forwarding and VFS, checks scope and
  server/Compose versions, stops its own daemon. Five unit tests
  passed, real five-package verification plan passed. Actual install,
  daemon startup, container teardown and OCI fixture runs not tested.
  Full dependency closure and image pins still required.
- Extended signed-image probe for full-ci profile: 4 vCPU, 6144 MiB
  guest, 2048 MiB reserve, 50 GiB free disk. Requires explicit Docker
  inputs and generates boot-specific root-only disposable marker.
  Docker daemon smoke has separate proof marker; no container or CI
  job evidence is inferred. Updated plan-only checks to validate
  actual toolchain lock and archive hashes, browser pin, optional
  fixture and Docker inputs before reporting capacity. UI integrated
  real plan: toolchain/browser/native fixture inputs verified;
  Full CI integrated real plan: toolchain/browser/Docker inputs
  verified. Both capacityPass=false, reason ldr_capacity, empty
  workspace confirmed, no QEMU created. Final available RAM 5087 MiB,
  disk 65 GiB. Do not reduce reserve. Full CI cannot fit total physical
  RAM of 7951 MiB even if all host services stopped. No live UI browser,
  native fixture, Docker daemon or Full CI guest acceptance.
- Added ci-lab-heartbeat.cjs: one-shot Ed25519 lab emitter and independent
  inbox collector, three distinct public trust anchors (lab heartbeat,
  observer report, restore proof), exact lab/repository identity,
  timestamp <=5 minutes, rollback/replay watermark preserved in atomic
  output. Missing, stale, malformed or replayed heartbeat is unknown,
  not proof of physical shutdown; no caller-supplied task success.
  Output is directly accepted by independent observer publisher.
  Seven tests incl real ephemeral CLI file operations and integration
  with publisher, using synthetic keys and local separate directories.
  No persistent key, independent machine, transport, timer or production
  consumer installed. Signed heartbeat only proves recent signer
  activity, not runner health. Actual independent control-plane
  deployment and secure heartbeat delivery still pending.
- Final targeted LDR regression 48/48 Node tests, no failures or skips,
  LDR_REQUIRE_AGE=true. 129 component checks (previous 116 + 1 guest,
  5 guest Docker, 7 heartbeat). Prettier and changed source/test blob
  equality verified. Registry manifest 759 paths; not independently
  regenerated against full checkout. Existing two runner services
  and Mongo fixture confirmed active. Full CI, real R2 and independent
  disaster drill not accepted. Public packages/extracted inputs retained
  in private temporary rehearsal directories. Keep all gates closed.

## Follow-up — upstream acquisition, APT closure rehearsal, mTLS and cycles

Starting checkpoint f974aa78b54114bf77d2b7354011676628bee397.
No production operation, main merge, runner registration, R2 operation,
installed timer, persistent listener, or readiness write.

- Added ci-lab-upstream.py and four tests. Explicit source SHA and exact
  package/version/hash pins, fixed vendor repository endpoints, reviewed
  GPG keyrings/fingerprints, signed metadata and verified index size/hash,
  maximum 14-day metadata age and Valid-Until check, bounded package
  downloads, exact package metadata and atomic output directory. No host
  APT update or install. Supports MongoDB, Redis, Docker and Ubuntu
  updates/security main/universe; actual re-fetch on 2026-11-27 verified
  9 vendor packages (2 MongoDB, 2 Redis, 5 Docker), followed by a separate
  Ubuntu security libc6 pin (2.39-0ubuntu8.12). Ten packages in total.
  Observed pins and evidence in ops/ci-lab-upstream-pins-observed.json,
  not approved dependency closure. Ubuntu base pocket, tool archive
  acquisition and full dependency resolution still need work. Key trust
  and patch review remain required, especially Redis vendor key.
- Reverified Ubuntu image and signed release manifest, SHA256
  78d7da6ab1556daa6c0f685bf4e0e3da36395f170e8fad411d7ba032f14d08c2,
  664 lines. A temporary raw image conversion was created. Remote tool
  denied the combined partition extraction/debugfs operation; no
  alternative bypass attempted. Exact dpkg status not obtained.
- Added ci-lab-closure.py and three tests. Real APT simulation with
  isolated configuration, empty sources/preferences/lists/cache,
  explicit hashed base status and pinned .deb snapshots, no host
  state or installation, removal/unpinned versions blocked. Real
  synthetic .deb dependency pass, missing dependency fail, tamper
  and extra package rejection. First test fixture control-directory
  permissions corrected to dpkg-deb required 0755. No true UI/Full CI
  package closure proved: need authorized export from pristine guest
  plus complete reviewed package set and guest install/runtime proof.
  Base image SHA field is caller supplied and does not establish
  snapshot provenance.
- Added ci-lab-heartbeat-transport.cjs and two tests. TLS 1.3 mutual
  authentication, client certificate SHA256 pin, server CA/hostname
  validation, fixed POST path, 8 KiB bounded body, timeouts, private
  bind address, signed heartbeat validation and atomic inbox, replay
  rejection and byte-identical retry. Actual loopback TLS test with
  temporary CA/certificates passed valid client; same-CA unpinned
  client and invalid heartbeat rejected. No cross-host connection,
  persistent listener, production TLS credential or firewall change.
- Added ci-lab-observer-cycle.cjs and four tests. Explicit enabled
  flag and apply, separate lab and observer roles, exclusive cycle
  lock, pinned observer/restore trust anchor match, collector to
  publisher pipeline, unknown after missing inbox, no fabricated
  delivery acknowledgment. Actual local synthetic observer cycle
  publishes signed report with empty catalog; lab failure path tested.
  Added five reference systemd units under ops/ldr-systemd, separate
  enable markers, 60-second cycle after completion, private non-root
  service account and filesystem hardening. systemd-analyze verify
  returned 0; no unit installation, daemon-reload, enable or start.
  Delivery between independent hosts, service account/path setup,
  real R2 catalog cycle, certificate lifecycle and report distribution
  remain unverified. Sequential R2 readback may exceed 180s timeout:
  size catalog and choose reviewed cadence before activation.
- Final targeted LDR regression 56/56 Node tests, 0 failed/skipped,
  LDR_REQUIRE_AGE=true; 142 component checks (129+4+3+2+4).
  Prettier and eight new source/test blobs checked, registry manifest
  763 paths, no whole repository checkout/CI. Final observed host
  RAM available 5033 MiB, disk 62 GiB before any scratch cleanup.
  Existing runner services and Mongo fixture active. UI and Full CI
  runtime, real R2, independent machine and RPO/RTO remain blocked.

## Follow-up — pristine guest dpkg snapshot and real dependency solver

Starting checkpoint 4fbdbc9a11c6b4af094e2bba0bd9f5efeb3bf7f4.
- Added ci-lab-base-status.py (4 tests). Booted the signed Ubuntu 24.04
  release 20261017 image in disposable offline 2 GiB KVM guest using
  existing Admission lifecycle flock, no existing journal/overlay/active
  VM, no NIC, host mount or package install. Root-owned workspace, media
  read-only to dedicated QEMU UID, explicit writable serial files.
  Export via dedicated serial port with nonce, bounded base64 and
  SHA256. Guest exit success and overlay cleanup confirmed; 63.15s,
  status bytes 679953, 664 installed package entries, SHA256
  451a1e0514c959eb18ee94501a025f7728fea601502274ab6a86a67870305cf6.
  Same lab only; not independent recovery evidence. Actual snapshot
  retained in /tmp/quangit-ldr-status.tYRJJZ/base-status.
- Added ci-lab-archive-fetch.py (4 tests): exact reviewed URL/hash,
  HTTPS bounded allowlisted redirects, no proxy, time/size bounds and
  atomic verified directory. Real fresh acquisition of all four pinned
  runner/Node/gh/Chrome archives succeeded, byte hashes rechecked.
  This is pinned-byte verification, not additional vendor signatures.
- Real offline APT simulation using exported guest status: initial
  70 UI / 75 Full CI package sets failed (libsystemd0 255.4-1ubuntu8.19
  conflicted with base systemd family 255.4-1ubuntu8.18).
  Candidate minimal sets retain installed base versions, add only
  absent packages: UI 26, UI with vendor native package dependencies
  30, Full CI 31. All three isolated solver calls succeeded, zero
  upgrades/removals. No packages actually installed. Base patch
  compliance not established. Native package solver check is not
  native executable/runtime proof. Solver itself does not attest
  snapshot provenance; separate local export receipt recorded.
- Verified all 26 Ubuntu package pins in signed Noble base and
  Noble Updates main indexes; added base main/universe support to
  ci-lab-upstream.py, preserving update/security freshness checks and
  bounding xz decompression. Actual re-fetch of 16 base + 10 updates
  packages succeeded in 33.31s. Noble base is historical signed
  release metadata, not a current patch source. All 35 unique
  candidate package pins (26 Ubuntu + 9 vendor from prior signed
  receipt), role membership, omitted differing base versions,
  solver and tool archive receipts recorded in
  ops/ci-lab-closure-candidates-observed.json. Not approved lock;
  provenance and exact-head review still required. No guest install.
- Final scoped regression 58/58 Node tests, no skipped/failed,
  LDR_REQUIRE_AGE=true; 151 component checks (142 + 4 + 4 + 1).
  Registry manifest 765 paths, not regenerated against full checkout.
  Prettier passed for updated wrapper; changed source/test blob
  identities checked. Final RAM available 5054 MiB, disk 60 GiB,
  two existing runner services and Mongo fixture active. No UI/Full
  CI runtime launched; capacity gate remains unchanged. No R2,
  production, registration, timer, merge or readiness writes.
  Next: integrate minimal role bundle into approved lock and guest
  provisioning, review security patch compatibility, harden older
  general guest probe with shared lifecycle lock/root-owned media
  before real UI run; independent heartbeat and R2 drill remain.

## P0 continuation · 2026-11-27 ICT

Repository ID `1414460988` resolved to private `issrsa/myapp`, owner ID
`361655344`. Starting LDR commit `f547aba16a4b22b3dd5e353134ccd631c8b7c8af`,
tree `f8d03bcadb2a849c2374930060719adc6892a2fd`. Main was
`e041a9bcd58177173b77551a782db97fd1edf71f`. The LDR source worktree and CI
handover worktree are separate. No changes to workflow definitions,
legacy fallback, Admission registration or production release code.

### P0-A · Source and baseline

- Clean-tree verification used GitHub's commit, tree and registry blob
  `c09b01e6e52d11ba42b367a22cc34faf180d9960`, obtained independently of
  the checkout. The verifier returned `exact-local-tree-and-registry-verified`.
  The registry generator verified all 765 paths at the starting commit.
- A detached checkout of that commit ran
  `LDR_REQUIRE_AGE=true node --test test/unit/ci-lab-*.test.js` with
  Node 22.23.0 and age 1.2.1 extracted into fixture space from a Debian
  package verified through signed Trixie metadata. Result 58 PASS, 0 FAIL,
  0 SKIP. No dependency install on VPS3 and no GitHub Actions dispatch.

### P0-B · Minimal Dependency Bundle

- Assembly enforces the exact historical profile membership and producer
  receipt hashes. It publishes a UI browser bundle, a distinct Docker
  package bundle for Full, and optional native executable files for UI.
  It rechecks package identities and SHA-256, uses a copied base
  status and exact package set in isolated APT simulation, and rejects
  removals, upgrades, downgrades and unpinned transactions. Signed-index
  basenames are used for staged files. Some observation filenames included
  an epoch that was absent in the signed basename. The version, source
  URL, architecture, size and package digest were identical.
- VPS3 rebuilt all real inputs from the existing verified archives,
  signed-index receipts and the exact 679,953-byte guest status snapshot.
  UI installed-set result 26/26, UI/native dependency comparison 30/30 and
  Full 31/31. The UI/native assembly extracted and verified four regular
  files from the pinned packages, with no maintainer scripts or fixture
  processes. Repeat verification passed for each receipt. The first run
  caught non-owner extraction of the copied observation file and then
  the historical epoch naming difference. Fixed the disposable file's
  ownership and kept package identity checks against the signed receipt.
- Evidence is in `/tmp/quangit-ldr-codex-bundle.GR6V3B`. Materializer
  source SHA-256 `79c84d23d12f064ed91206e8354053d3716731d616ca8aa9cc39d9e384774a58`.
  Receipt digests bound to the starting source SHA are
  `eb5153bd8cf61113a09595937a209e781e7c9359b5df90120d715a133fb1c4eb` (UI),
  `208cdfa7ae3c4093fbf2d5ead860b378759d83c0e965bc948a22697ef34947b7`
  (UI/native) and
  `1f221f0ab1bfb1a930112fc752b964680abe14233779292187ff22e29a305241`
  (Full). These are offline assembly and solver results on the historical
  image and starting source. An exact new source/image requires a new lock.

### P0-C · Lifecycle and QEMU workspace

- Both offline entry points now hold the established Admission flock from
  preparation through teardown and evidence read. Missing or unknown layout,
  journal, overlay, a transitioning unit or concurrent lock fail closed.
  QEMU only traverses the root-owned workspace and writes to its pre-created
  disk and serial files. Media stays root-owned and read-only to the dedicated
  UID. Capacity and UID availability are rechecked at launch. A timeout or
  normal interrupt reaps the process before cleanup. Root file processing
  uses no-follow descriptors and bounded reads. The lock covers cooperating
  managers. The process and systemd checks provide additional evidence.
- On VPS3 the shared host helper SHA-256
  `c5a92a13ec49af4bb46bf4464d18e0cf50bec455c072898ef537dc8b371608e2`
  passed 16 guest/host and 4 snapshot Python tests. A real offline export
  using the hardened path took 61.39 seconds. Evidence directory
  `/tmp/quangit-ldr-codex-status.XlwrU5` retained root 0700 ownership with
  root 0600 serial outputs. The overlay and copied base were absent.
  Status SHA-256 `451a1e0514c959eb18ee94501a025f7728fea601502274ab6a86a67870305cf6`
  matched the earlier pristine export. No guest install or job was involved.
- On the same host, `ci-lab-guest-probe.py` SHA-256
  `f77b85962965ab497698a75331e5dc7f4882df6958f7d8df9da0d750cafae565`
  completed the real offline Admission probe in 237.97 seconds with the
  signed historical image and pinned tools. The separate rehearsal exited 0,
  absence of the guest overlay/copied base was checked, and directory plus
  serial permissions were root 0700/0600. Evidence was retained in
  `/tmp/quangit-ldr-codex-admission.qkJEXx`. Both existing runners and the
  shared Mongo service were active afterward. This proof used recorded
  tool inputs bound to the starting source and the hashed probe bytes.
  It included neither registration nor a GitHub job or independent recovery.

### P0-D · Patch lifecycle and portable fixture verification

- UI and Full offline apply enforce a separate operator-pinned patch
  review tied to the role, exact source, current signed image, status and
  bundle receipt. The policy checks the trusted Noble security signer,
  signed metadata time, expiry, installed version floors and coherent
  glibc/systemd families. Review defaults bound the base release to 30
  days and signed security metadata and review duration to 14 days.
  The operator still reviews actual advisories, implications and vendor
  provenance before issuing an approval digest. A stale October base
  blocks UI or Full apply under the current policy.
- Actual signed Noble security metadata dated 2026-11-27T01:05:43Z
  verified on VPS3 with SHA-256
  `338ee6946b9739e08557b510e119a4ebba2d962ec3c72afe5dcba91a28ab08d6`.
  Five fixture tests cover wrong identity/signers, expired and revoked
  metadata, insufficient floors and mixed package families. No patched
  base approval or guest runtime follows from the metadata check.
- The offline OCI checker validates one source-pinned Linux amd64
  MongoDB or Redis manifest, config and every layer digest/size. Local
  bytes, linked data, platform and descriptor tests use fixtures. Actual
  portable vendor images still require provenance review and in-guest
  container acceptance.

### P0-E · Independent observer engineering

Private IPv4 or private DNS, mTLS, fixed route, bounded body/deadline,
exact acknowledgement and signed same-timestamp replay checks were
exercised with loopback certificates. The publisher now terminates
aggregate catalog reads after 45 seconds and leaves the previous report
to expire on failure. Cancellable stream handling and the mock stalled
catalog test preserve the failed-readback state. The reference five
units passed `systemd-analyze --man=no verify` on VPS3. The cloud test
user could not create /run/systemd for verification, so the verifier
was rerun in a disposable VPS3 directory. No services or timers were
installed, started or enabled. Cross-host transport, independent report
delivery, credential rotation, real R2, Mongo and Admin browser remain open.

### P0-F · Inventory and cache boundaries

Live read-only inventory on quangpro covered /srv, /opt and
/home/quangit-runner at depth three. Observed 65 worktrees, 32 dirty,
13 unknown status, 31 without verified local HEAD and 4 untracked-positive.
Cached refs contained 6 local HEADs, did not contain 25, and were unknown
for 34. Counts overlap. The two runner services and shared fixture are
within the protected lab. Total observed inventory was 7 relevant units,
12 Docker containers and 34 volumes. The branch, main and CI ref were
checked from the authenticated clone. VPS worktree reachability and
human asset owners remain unverified.

| Class | Dependency / owner input | Recovery route |
| --- | --- | --- |
| A | Repo owner approves exact CI/LDR refs, workflow, registry and fixtures recipes | Clone private canonical repo and verify tree/registry. Preserve dirty/unknown and locally unpushed worktrees pending owner review. |
| B | Lab/infrastructure owner reviews image, toolchain, public packages, OCI, runner/Gradle pins and redistributability | Rebuild Admission/UI/Full from pinned inputs. Shared lab and builder require reviewed compatible runner/bootstrap recipes and capacity. |
| C | Fixture owners still need to approve any persistent synthetic data, redacted config and recovery evidence | Explicit allowlist, independent encryption and restore drill. Shared Mongo or legacy volume presence alone gives no archive approval. |
| D | Derived overlays, node modules, ephemeral DBs and caches | Rebuild. Any mirror is optional, digest-keyed and subject to owner budget and licensing. |
| E | Credentials, private identity, raw logs and production data | Exclude from archives and cache. Issue fresh scoped identities through separate custody. |

### Joint CI/LDR gate

Final scoped command on the candidate source used Node 22.23.0, real age
1.2.1 and an isolated HOME. It ran `LDR_REQUIRE_AGE=true node --test
test/unit/ci-lab-*.test.js test/unit/ci-admission-lifecycle.test.js
test/unit/ci-contract-scope.test.js test/unit/ci-free-cutover.test.js` with
**74 PASS, 0 FAIL, 0 SKIP**, exit 0. The first wider command lacked npm
on its isolated PATH, so the scope fixture failed. It passed on rerun
with the pinned runtime and npm directory present. Prettier, project
static checks, release hygiene and regenerated registry (767 files)
also exited 0. The LDR workflow and release gate files were unchanged.

The results advance the local LDR-02/03/07 engineering and the dependency
inventory for LDR-01. CI-F11 still requires LDR-08 and LDR-09 evidence on
an independent host. CI-F06/F12/F13 remain runtime and approval dependent.
R2 destination, separately scoped access, asset approvals, independent
machine and measured RPO/RTO are still open. VPS3 had 5,147,120 KiB RAM
available before the offline probes, below the UI threshold of 5,120 MiB.
Full still needs 8,192 MiB available. Hosted fallback, exact-head
and exact-main release evidence remain in force. No merge, production
deployment, runner registration, readiness write or original service stop.

### Joint continuation · Reviewed package profiles

The materializer derives each bounded package set from its explicitly
pinned observation and signed upstream receipts. A refreshed base can
have a different UI package count. The Full profile requires the entire
reviewed UI set and all five Docker packages. It permits additional
reviewed Ubuntu dependencies outside the UI set. Individual hashes, the
Ubuntu/Docker/native repository boundary, protected base packages and
the actual APT simulation remain mandatory. Five Python fixtures passed,
including a new case with a changed closure and a missing Docker package.

Ubuntu's public Noble release listing still ended at `release-20261017`
on 2026-11-27. That date is 41 days old and outside the current 30-day
gate. This check found no newer dated input in that channel. The existing
offline evidence remains tied to the historical base. No approval pin was
issued. Independent host, R2/key custody and real restore still gate
LDR-08/09 and CI-F11.

### Source and image recheck · 2026-11-27 ICT

An authenticated Git fetch-side ref lookup returned LDR branch head
`13265827a9febe4cd265c73951e38b3a49e27f25` and main
`e041a9bcd58177173b77551a782db97fd1edf71f`. On the clean LDR checkout,
`verifySource` passed against the branch head, its tree
`00138cfe8f8bc5c5e1a23a1c62868b34807c757e` and registry blob
`ada1c6564e475aba7787a84c897d55f291bc4190`. The separate
`node scripts/ci-test-registry.js --check` also passed with 767 paths.

The [published Noble release directory](https://cloud-images.ubuntu.com/releases/noble/)
was checked again over HTTPS. Its newest dated entry was
`release-20261017`, 41 days old and outside the 30-day gate. P0-B/D still
need a fresh reviewed signed base and matching package approval. LDR-08/09
need the independent KVM host, scoped R2 access, separate key custody, an
actual offsite restore and measured RPO/RTO. This checkpoint covers source
and public input verification. Readiness remains closed.

### P0-E · Observer writer recovery after process exit

The transport inbox, heartbeat emitter/collector, observer cycle and
report publisher acquire nonblocking Linux flock locks through validated
per-directory files. The files remain in place and process exit releases
the lock. The reviewed Ubuntu host needs `/usr/bin/flock`, confirmed
root-owned mode 0755 on VPS3. Existing sentinel files still deny writes
pending operator review. The migration and interrupted-state checks are
documented in the runbook. Transport and publisher also clean up their
temporary files on ordinary write failure.

On Linux with Node 22.23.0, OpenSSL and real age 1.2.1,
`LDR_REQUIRE_AGE=true node --test test/unit/ci-lab-*.test.js` passed
65 tests with no failures or skips. A real subprocess held the transport
lock, blocked a competing delivery and then exited by SIGKILL. The next
delivery still rejected an older signed heartbeat and accepted a newer
one. Tests also rejected both symbolic and hard links for the lock,
preserved the legacy sentinel and exercised loopback mTLS and signed
report publication. Project static checks and the 767-file Test Registry
passed. Independent observer installation, cross-host credentials, R2
readback/restore and measured RPO/RTO remain open.

### P0-D · Signed release date binding

The guest and status probes now tie the supplied release date to the
unique AMD64 release changelog entry in the same Ubuntu-signed checksum
manifest as the image. Daily and other architecture rows cannot satisfy
the check. Standalone patch review also verifies the signed image via
`--image-dir` before checking the bundle.

On VPS3 the actual historical image SHA-256 remained
`04e8f2461a16a44e78a370284471f29616cdd9baf1893df25807b71f985b6c94`.
The signed checksum manifest digest was
`0449a33b78dddb301a3ce2b80398984bc3e1f7880e27b86a31e58bdcbd3d3816`.
The verifier passed with `20261017` using the host Ubuntu cloud image
keyring and real `qemu-img info`. The same bytes presented with a claimed
`20261127` date were denied with `ldr_image_release_mismatch`. No VM
was started. All 68 Python LDR cases passed.

The checked Noble release channel still ends at `20261017`. VPS3 had
KVM and 60,819,435,520 bytes free in the probe filesystem, with
5,204,452 KiB available memory against 5,120 MiB for the UI rehearsal
and 8,192 MiB for Full CI. The cloud workspace has no KVM device. UI
and Full still need a fresh signed release, reviewed bundle and a
compatible host. LDR-08/09 still require independent restore and
measured RPO/RTO.

### VPS3 post-upgrade Admission and OCI rehearsal

VPS3 rebooted with 6 vCPU and 15.64 GiB OS-visible RAM. After startup it
reported KVM, 14,323 MiB available RAM and 75 GiB free on the guest
filesystem. An Admission guest used the existing shared lifecycle slot.
Available RAM was 12,013 MiB during the guest and 14,261 MiB after shutdown.

The previous temporary media directory was absent after reboot. A
scratch rehearsal lock bound the public Runner 2.338.2, Node 22.23.5 and
gh 2.106.0 archive pins to LDR source
`d69dc8e45ec1333a4ec5d6b8d9c8cf2f5468e175`. Archive reacquisition
verified all three SHA-256 pins (274,236,049 bytes). The rehearsal lock
digest was `b76bc1dc5935fcbec413736fb827c1ccb62c899e8171aede9d7ede14fd0a0120`.
The Ubuntu-signed historical Admission image digest remained
`04e8f2461a16a44e78a370284471f29616cdd9baf1893df25807b71f985b6c94`.
The plan passed, then `ci-lab-guest-probe.py --role admission --apply`
returned `offline-admission-guest-pass`, exit 0 after 201.65 seconds in
the probe. The QEMU process and both writable/temporary disk files were
gone on follow-up. The proof used a guest with no NIC or runner
registration. Its files remain in a private disposable workspace.

The public Docker Hub indexes and selected Linux amd64 manifests were
verified by SHA-256. The complete local layouts then passed
`ci-lab-bootstrap.cjs verify-oci` against the same LDR source SHA.

| Fixture candidate | Platform manifest SHA-256 | Verified bytes |
| --- | --- | ---: |
| MongoDB 7 | `b0a2eaadfed52aa4dab7b84d324f8d7ca3c6989793695aa9e05c81fe282642b0` | 301,361,480 |
| Redis 8 Alpine | `bf33e63600ae8240c9f8b553c8fae427550dae17042bc24b06bbe06d3057c9bc` | 42,967,311 |

The verified bytes cover manifest, config and all layers in a workspace
outside VPS3. They remain pending fixture approval, provenance review
and in-guest import/start tests. Both official Noble listings still ended
at `20261017`. UI and Full need a current signed image and reviewed
matching package closure before apply. LDR-08/09 still need an
independent KVM host, scoped R2 credentials, keys held separately and
a measured offsite restore. The same-host duration is rehearsal evidence.

### Archive recovery in a clean VPS3 guest

The scope uses VPS3 for local rehearsals. A synthetic two-file allowlist
was packed with `age` 1.2.1 using the exact archive implementation at
`20a64e7670aa9c863f192a00755708bd92e5beda`. The original synthetic
directory was removed before boot. The clean KVM guest used the historical
Ubuntu-signed Admission image, the shared lifecycle lock, a disposable
overlay and a read-only ISO. There was no NIC or host directory mount.
The guest ran the restore as a non-root user and checked both files
against SHA-256 digests recorded before packing. The first guest
completed in 178.11 seconds and its overlay and ISO were removed.

The confirmation run required separate nonce markers for the correct
restore and the wrong-identity rejection. It completed in 177.41 seconds
with both digests matched. The wrong identity exited 2 and its restore
directory stayed empty. The verified ciphertext was 1,173 bytes with
SHA-256 `e2a0b93ffa88a436e959a2e69b28a8062bc838cb0c98fb130e29717a60426c63`.
The runtime process check confirmed non-root QEMU, no NIC, no host
directory share and two read-only devices. The temporary key files, ISO
and QEMU disk files were removed. The duration covers guest boot,
verification and shutdown on VPS3.

The archive, recovery and R2 contract regression returned 25 PASS,
0 FAIL and 0 SKIP with real `age` and no provider access. This checkpoint
uses local synthetic media. It provides no offsite completion marker,
independent-host evidence or LDR-08/09 sign-off.

### Cloudflare R2 synthetic upload and readback · 2026-11-27 UTC

The owner approved one live synthetic test for repo `1414460988` and the
dedicated bucket `quangit-ci-lab-dr`. Source branch `ci/lab-disaster-recovery`
was at `8255ee0e1665e3b5d745f468efb45a6e965226a0`. The preflight on VPS3
(`quangpro`) verified two distinct approved root-only S3 configs for the
same lab destination. Node 22.23.4 used AWS SDK S3 3.1158.0 from a disposable
install with the pinned application lockfile and lifecycle hooks disabled.

The archive used `age` 1.2.1, one allowlisted 57-byte text fixture and a
disposable X25519 identity held outside VPS3. Backup ID
`r2-smoke-20261127T183516Z-0545f8f2ba87` binds the ciphertext and receipt
to the source SHA. The 835-byte ciphertext SHA-256 was
`73fa73f32b171c21e8dfcd46c92e261a0ebe4f5bd033bc2b33120a215cdc59b4`.

| Check | Observed result | Evidence SHA-256 |
| --- | --- | --- |
| `ci-lab-r2-cli.cjs stage ... --apply` | Exit 0, `uploaded-readback-only`, verified both objects with the restore key. 1,434 ms including CLI startup. | `c57f24c2823e607ec53a49d895174fe4ac7d7e13b26b4c5659f5c9701a9364a3` |
| `ci-lab-r2-cli.cjs fetch-staged ... --apply` | Exit 0, `downloaded-not-restored`, 606 ms including CLI startup. Ciphertext matched the original bytes and SHA-256. | `7732b3b5495ad44a5ee6bc8d1980b0b18c01bb65548471072e801b9926e6d4b9` |
| Provider negative checks on the same prefix | Duplicate create with the upload key returned HTTP 412. Conditional PUT with the restore key returned 403. `HEAD complete.json` returned 404. | `f367b465b753f64621705b239021b7dcc5b2ae9709cff11cbf0cc5c95ae3b436` (403/404 summary) |
| `ci-lab-archive.py restore` applied to the actual R2 readback copied from VPS3 to the separate Codex workspace | Exit 0, `verified-staging-only`, one 57-byte file. The wrong key returned exit 2 and created no file. | `4551c0a13feed9f1752f33d0d5ee250262276ca651187a31322b5cfb587947ae` (fixture) |
| `node --test test/unit/ci-lab-r2.test.js test/unit/ci-lab-r2-cli.test.js test/unit/ci-lab-recovery.test.js` with real `age` | 25 passed, 0 failed, 0 skipped. | `f2bfd7e89bf213d0090e121beb40a4173b449acafe2630e07abe45a48f1a739f` |

The initial locked install used the same path for both empty npm configs and
failed before install. Separate empty configs resolved it. The first CLI apply
exited before network access because the transferred archive kept the packer's
UID. After setting the disposable transfer files to root ownership, the CLI
accepted the same bytes and all provider checks passed.

The two test objects remain under the generated prefix. VPS3 supplied the
R2 download for this test. LDR-08/09 still require direct R2 reads after loss
of the old lab, independent key custody, a signed restore proof, a completion
marker and measured recovery of the required roles. The test did not activate
readiness, scheduling, retention or any production action.

### Staged-only observer denial and Ubuntu patch inputs · 2026-11-27 UTC

On VPS3, a disposable observer used publisher source from LDR commit
`ee084fd13ba4273853fecb8937a7c73e405e6770` and the pinned SDK S3 3.1158.0.
It wrote an initial signed `unknown` fixture report to a private directory,
then read the already staged synthetic backup with the lab restore key.
With `complete.json` absent, the publisher returned exit 2 and
`ldr_download_unconfirmed` after 721 ms. The initial report SHA-256
`f2d6adebcb648a9ec7fc93355c393cdc175d34f7a486af8b62af11b60f6219b0`
was unchanged. The denial log SHA-256 was
`2e75982f6716277f9487a781200669778860e86aaeddbe0d56384d7cdececdc6`.
The temporary observer signing key was removed. The test made read requests
to R2 and used no live observer service, timer or delivery route.

Both Ubuntu Noble cloud image listings still ended at `20261017`. VPS3
verified the signed release checksum manifest against its installed Ubuntu
cloud image keyring. Its signed AMD64 changelog entry bound the build to
October 17. At this checkpoint the image was 41 days old and the UI/Full
30-day review gate stayed closed. Separately, `gpgv` verified the official
`noble-security` InRelease with the expected Ubuntu Archive signer
`F6ECB3762474EDA9D21B7022871920D1991BC93C`. The signed publication time
was `2026-11-27T04:37:40Z` and the InRelease SHA-256 was
`a3849ffa5d069c5a6cc929dc55e1fd946aff6e3da4f97d88f20059b6b7d6d203`.
The signed package metadata is current. UI/Full still need a current
signed base and the matching reviewed package bundle. Independent observer
delivery and offsite restore acceptance remain open.

### Direct synthetic R2 download outside VPS3 · 2026-11-27 UTC

The separate Codex workspace made two bounded HTTPS GETs directly to the
approved lab bucket for `r2-smoke-20261127T183516Z-0545f8f2ba87`. It received
HTTP 200 for the 835-byte encrypted archive and the 279-byte receipt.
The approved restore credential stayed on VPS3 and minted two 180-second
links scoped to these exact objects. Only the encrypted link envelope reached
the workspace. The initial direct Node fetch timed out and the first signed
request returned 403. Using the workspace's HTTPS transport and the S3
unsigned-payload presigning convention resolved the request failure.
After the links expired, direct retries for both objects returned HTTP 403.

The downloaded archive matched SHA-256
`73fa73f32b171c21e8dfcd46c92e261a0ebe4f5bd033bc2b33120a215cdc59b4`.
`ci-lab-archive.py restore` exited 0 with `verified-staging-only`. The one
57-byte fixture matched SHA-256
`4551c0a13feed9f1752f33d0d5ee250262276ca651187a31322b5cfb587947ae`.
The workspace used the existing disposable test identity held outside VPS3.
The read used the existing synthetic objects and made no changes to R2.

This verifies direct provider download and staging outside the lab. VPS3
minted the read links before the test, and the separate workspace has no KVM
device. Full loss recovery still needs durable credentials available after
loss of VPS3, a compatible replacement environment, role-specific evidence,
measured RPO/RTO and signed completion. Readiness stays closed.

### VPS3 recovery preflight with signed age package · 2026-11-27 UTC

The current VPS3 host passed KVM API, RAM and disk checks, time sync and
HTTPS to the public dependencies. The first preflight exited 2 because
`age` was absent from `PATH`. The direct `security.ubuntu.com` fetch then
reset the connection. Ubuntu's official archive endpoint provided the same
Noble security pocket. `ci-lab-upstream.py` verified the archive-signing
fingerprint, signed index and the exact `age` package
`1.1.1-1ubuntu0.24.04.3` with SHA-256
`22ed034e16d8a7662d94dbb8d9f644f01284c6d87bc6b619903e38ba91125337`.
The package was extracted into a private test directory without a system
APT update or install.

With that temporary `PATH`, the networked preflight exited 0 and reported
`preflight-pass-not-readiness`. VPS3 had 16,015 MiB total, 13,871 MiB
available and 69 GiB free. The archive self-test ran 13 cases, including real
encryption and restore, loss of the plaintext source, corrupt input and a
wrong key. All 13 passed. Preflight JSON SHA-256 was
`d1ffa37c04f4ca7e09469741a7c119410405465aa222ce0eb6b82f7e2976b410`.
This establishes tooling on the existing lab. The independent host and
current signed guest base are still separate requirements.

### Noble base image age policy · 2026-11-28 UTC

The owner extended the signed Ubuntu Noble base-image age limit to 90
days for UI and Full CI offline rehearsals. The common patch validator
accepts an image at the 90-day boundary and rejects it after that time.
The source, image, role and bundle remain bound to the approval. The
14-day signed security metadata and review limits, version floors and
package-family checks still apply.

The official Noble index listed `release-20261017` as its newest dated
release. Its publication date meets the age requirement. A new
source-bound bundle and pinned patch review are required for an actual
UI or Full CI rehearsal using this release.
[Ubuntu Cloud Images](https://cloud-images.ubuntu.com/releases/noble/)

On the LDR branch, the seven Python patch-review tests passed. The
fixtures exercise both roles, the October release, both sides of the
age boundary, stale security metadata and an expired review.
`LDR_REQUIRE_AGE=true node --test --test-concurrency=1 test/unit/ci-lab-*.test.js`
passed 65/65 with Node.js 22 and real `age`. The TAP SHA-256 was
`596e9c79fab2346a338a804bf19b301b051cef43c87ccf28633c941d352ae341`.
Project static checks passed. LDR-08/09 and runner readiness remain gated
on independent recovery evidence.

### Lab prerequisites and observer validation · 2026-11-28 UTC

This checkpoint used the existing VPS3 for public package verification
and a separate disposable workspace for consumer testing. It did not
require independent R2 restore access.

#### P0-D · Signed Ubuntu package version comparison on VPS3

VPS3 verified the pinned Ubuntu Archive signer for the
`noble-security` InRelease dated 2026-11-28T02:50:56Z. Its SHA-256 was
`a83c54bdbd784a0914b6cc94236c0a0a991cbbf2f3463d204a6d0dd57934cedf`.
The exact main amd64 index was fetched via its signed SHA-256
`5c947649225178b587da69bd15724dff4d22d17d911f60abf7213534ea494a90`
and verified before parsing. The pinned cloud image signer verified the
`20261017` checksums and the published package manifest matched its
signed digest. The signed checksum for the image was
`04e8f2461a16a44e78a370284471f29616cdd9baf1893df25807b71f985b6c94`.

Comparing the 14 packages covered by patch review found eight version gaps.

| Package | October image | Signed security index |
| --- | --- | --- |
| `libc6`, `libc-bin` | `2.39-0ubuntu8.9` | `2.39-0ubuntu8.12` |
| `libelf1t64` | `0.190-1.1ubuntu0.1` | `0.190-1.1ubuntu0.2` |
| `libexpat1` | `2.6.1-2ubuntu0.6` | `2.6.1-2ubuntu0.7` |
| `liblzma5` | `5.6.1+really5.4.5-1ubuntu0.3` | `5.6.1+really5.4.5-1ubuntu0.4` |
| `libnss3` | `2:3.98-1ubuntu0.2` | `2:3.98-1ubuntu0.3` |
| `libpcre2-8-0` | `10.42-4ubuntu2.1` | `10.42-4ubuntu2.2` |
| `zlib1g` | `1:1.3.dfsg-3.1ubuntu2.2` | `1:1.3.dfsg-3.1ubuntu2.3` |

The comparison report SHA-256 was
`bffc4fe8350282f21b13cb91d025e3e6011c00401f86ba1dd73e11faf3e17faf`.
The signed public manifest supports a version comparison. A reviewed
patched base and role bundle still need the actual guest status export,
verified package closure and owner-pinned approval. The 90-day age policy
is on the LDR branch and in draft PR #483. The version gaps remain.
[Ubuntu Noble release](https://cloud-images.ubuntu.com/releases/noble/release-20261017/)
[Noble security index](https://security.ubuntu.com/ubuntu/dists/noble-security/)
[PR #483](https://github.com/issrsa/myapp/pull/483)

#### P0-E · Signed report, durable journal and actual Admin browser

A missing report reproduced a false advancement of the Task Center
adapter's last-success timestamp in the LDR checkout. Reconciliation now
records the failed attempt without renewing last success. The summary
exposes the observed checkpoint availability and its error reason.

The actual publisher signed a disposable offline report. The consumer
verified it, appended to a disposable journal, projected one blocked
restore observation into an isolated MongoDB replica and rendered it in
Task Center. Replay after restarting reconciliation left the task and event
counts stable. Chromium rendered the offline health card and its transition
to unknown on a stale report. A tampered signature also returned unknown,
and a user with just Task Center and job-read grants could neither see the
restore observation nor read System Health. Readiness stayed false.

`test/browser/ci-lab-observer.browser.test.js` returned one pass, zero
failures and zero skips using Node.js 22, Chromium, an isolated loopback
MongoDB replica and a disposable journal key. Opt in with
`LDR_BROWSER_MONGO_URI=mongodb://127.0.0.1:37164/app_ci` and the usual
isolated browser test environment. TAP SHA-256
`2b047ff517168f40a22973a47bc7cbdab7a6da9337e899d1e1d0829a619073a0`.
The related LDR and Task Center unit suites passed 130/130 with Node.js 22
and real `age`. The TAP SHA-256 was
`9c7f48dad37c1cda1d44987021f6f4b7e4bb1656b7bddcea31c40af6eae8765e`.
Static checks and the 768-file Test Registry passed.
The independent observer delivery, R2 complete marker and LDR-08/09
acceptance remain pending.
