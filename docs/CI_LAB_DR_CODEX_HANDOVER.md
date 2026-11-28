# QUANGIT — Lab Disaster Recovery: Codex handover, execution plan and progress

**Date:** 2026-11-27 ICT. **Status:** active implementation candidate; NOT accepted for cutover.
**Audience:** a fresh Codex session with no previous ChatGPT conversation or access to its tools.
This file is the single entry point for continuation. It supplements, never supersedes, the mandatory acceptance and safety contract in CI_LAB_DISASTER_RECOVERY.md. Later measured evidence supersedes older progress statements, not safety requirements.

## Repository transfer · 2026-11-28 UTC

The current private repository is `ismd5-1/myapp`, ID `1414460988`, owner
ID `362346202`. GitHub confirmed main at
`899f5d84c765e59d494a8bebb79fb8ffd1dea6e2` and the existing LDR branch
at `478c00178cb9651d13eb7faa756549c077467379` before this update. The
portable lifecycle checks the new identity before registration and
derives its guest registration URL from the same repository pin.

The existing read-only VPS3 credential returned HTTP 404 for the new
repository. CI host preflight requires access granted under the current
owner. Local checks passed 12 Python lifecycle cases and 66 Node LDR and
lifecycle cases using real age. The 768-file registry matched. The Node
TAP SHA-256 was
`0089bd2502a23bab3088a9c58e0c3dfe6282407f82c9b2133b3ba1a1a3c7e9c3`.
The independent restore and cutover gates still apply.

## Noble base image age policy · 2026-11-28 UTC

The owner set a 90-day maximum for the signed Noble base image used in
UI and Full CI offline rehearsals. Release `20261017` meets the date limit
as of November 28. A current exact bundle and an owner-pinned patch review
with signed security metadata and verified package floors are still required.
Readiness stays closed pending LDR-08/09 acceptance.
[Policy and evidence](CI_LAB_DR_IMPLEMENTATION.md#noble-base-image-age-policy--2026-11-28-utc)

The signed package manifest and current Ubuntu Security index showed eight
version gaps for the October base. The observer-to-consumer test passed
with a durable journal, real MongoDB and Chromium. A missing, expired or
tampered report leaves the last successful reconciliation timestamp intact.
[Prerequisite audit and browser evidence](CI_LAB_DR_IMPLEMENTATION.md#lab-prerequisites-and-observer-validation--2026-11-28-utc)

## Current continuation checkpoint · 2026-11-27 ICT

GitHub resolves repository ID `1414460988` to private `issrsa/myapp`, owner ID `361655344`. The continuation started at `f547aba16a4b22b3dd5e353134ccd631c8b7c8af` on `ci/lab-disaster-recovery`. Main was `e041a9bcd58177173b77551a782db97fd1edf71f`. The CI workstream stays on its own branch. CI-F11 still requires independent LDR-09 evidence before CI cutover can advance.

| Task | Current verified scope | Next dependency |
| --- | --- | --- |
| P0-A | Full authenticated checkout and clean-tree verifier passed. Baseline registry 765 entries and scoped LDR 58/58 with real age. | Exact-head required GitHub jobs during the approved drill. |
| P0-B | Real offline assembly and repeat verification of UI 26, UI/native 30 and Full 31 packages on the signed-image status snapshot. Four native executables extracted and hash-verified. | Fresh patched base, reviewed role lock and guest/browser/native/runtime tests. |
| P0-C | Shared lifecycle lock, late capacity/UID recheck, protected QEMU workspace and bounded serial reads. Real snapshot export matched the earlier digest. Offline Admission passed in 237.97 seconds. Both overlays were removed. | Connected guest and independent replacement host proof. |
| P0-D | Offline patch-review gate binds role, source, image, status, bundle and signed Noble security metadata. The date is checked against the signed release changelog entry for the image. | Fresh signed image, owner-approved security floors, vendor provenance and OCI content. |
| P0-E | Private mTLS endpoint, exact acknowledgement, request/catalog deadlines and observer lock recovery after process death. | Independent machine, certificate custody and rotation, live readback/report distribution, browser and MongoDB. |
| P0-F | Clean-tree source/registry verification and read-only VPS inventory. Asset and cache decisions are listed in the implementation checkpoint. | Owner classification of unresolved worktrees/data and independently accessible approved cache/archive inputs. |

See the [implementation checkpoint](CI_LAB_DR_IMPLEMENTATION.md#p0-continuation--2026-11-27-ict) for commands, failures, evidence and coordinated CI dependencies. Keep readiness closed. The `20261017` image and bundle receipts below are historical rehearsal inputs. A current patch review is required for UI or Full CI apply.

The [source and image recheck](CI_LAB_DR_IMPLEMENTATION.md#source-and-image-recheck--2026-11-27-ict) verified the LDR branch at `13265827a9febe4cd265c73951e38b3a49e27f25` and its 767-file Test Registry. At that checkpoint the newest dated Noble release exceeded the 30-day limit then in effect. LDR-08/09 still require independent restore and recovery evidence.

VPS3 now meets the UI and Full capacity thresholds for a single guest. Admission passed after re-fetching its historical signed image and pinned tools. Both portable database OCI layout candidates passed byte verification. See the [post-upgrade rehearsal](CI_LAB_DR_IMPLEMENTATION.md#vps3-post-upgrade-admission-and-oci-rehearsal).

The current scope uses VPS3 for disposable local recovery rehearsals because a separate KVM host is unavailable. Follow the [same-host rehearsal instructions](CI_LAB_DR_RUNBOOK.md#6-final-independent-drill-and-acceptance). Independent LDR-08/09 acceptance remains open.

The approved Cloudflare R2 synthetic test passed with separate credentials
on VPS3 on 2026-11-27 UTC. The bytes downloaded from R2 decrypted in a separate
workspace. The independent drill still needs direct R2 access from a clean
recovery host, durable key custody and a signed restore proof. See the
[provider checkpoint](CI_LAB_DR_IMPLEMENTATION.md#cloudflare-r2-synthetic-upload-and-readback--2026-11-27-utc).

The VPS3 observer rehearsal refused the real staged R2 object without a
completion marker and preserved the prior signed report. Ubuntu security
metadata was current, and the newest signed image exceeded the 30-day window
then in effect. [Observer and patch-input evidence](CI_LAB_DR_IMPLEMENTATION.md#staged-only-observer-denial-and-ubuntu-patch-inputs--2026-11-27-utc)

A separate workspace also downloaded the synthetic archive directly from R2
and restored the fixture. VPS3 issued the short-lived object-scoped links, so
durable recovery access after VPS3 loss still needs to be proven.
[Direct download evidence](CI_LAB_DR_IMPLEMENTATION.md#direct-synthetic-r2-download-outside-vps3--2026-11-27-utc)

## 1. Identity, source and task

The owner is maintaining QuangIT, a private application repository with Node.js, MongoDB, Redis, admin UI and GitHub Actions, including isolated runner lifecycle, shared lab/builder services and production deployment. The objective is to survive COMPLETE loss of the old lab VPS, including disks, local worktrees, runner credentials, guests, services, fixtures and caches. Rebuild from GitHub plus independently accessible approved offsite material. No dependency on the lost host, its DNS, credentials, Docker daemon or data.

- Canonical repository at handover: issbase64/myapp; immutable GitHub repository ID 1414460988. Owner/repo name has changed in the past; verify ID and access, not an old name. Private GitHub Free remains a constraint; do not claim enforceable branch protection.
- Work ONLY on ci/lab-disaster-recovery or a separately named non-main candidate based on it, after verifying remote head. Implementation checkpoint 23b9c6ad5eb519720f740c8a4f9da0ba3f90d550. Documentation-only commits after this checkpoint are expected. Main observed 2c6576da700d9636ff71773e736501bd1d24b104. Recheck both; never reset, rebase or overwrite remote changes automatically.
- CI completion candidate 7ded67fcb7ae57c0f834bdd485737291bbfaf8b0: only two documentation changes synchronized into LDR earlier. Do not merge branches merely to synchronize. Admission lifecycle has separate evidence, not proof of LDR.
- Owner requested maximum technical completion possible without a new VPS or R2 credential, preserving all gates and no acceptance absent evidence. Latest work: clean-image dpkg snapshot, dependency solver, archive re-fetch. NEXT: integrate the minimal role bundle, harden general QEMU guest probe/lifecycle locking, implement reviewed security patch policy, then test within resources.
- No main merge, production deploy, live runner registration, readiness update, service/timer activation or destructive retention has been performed in LDR. Owner approval covered the one synthetic R2 test. This handover grants no additional runtime authorization.

### Read in this order

1. This file (current progress, priorities, decisions and constraints).
2. docs/CI_LAB_DISASTER_RECOVERY.md (LDR-01..09 acceptance; read completely).
3. docs/CI_LAB_DR_IMPLEMENTATION.md (append-only chronology; read latest entries first, then relevant older sections; historical blocked statements may have been superseded).
4. docs/CI_LAB_DR_RUNBOOK.md (operator commands, schema, security model and limitations).
5. ops/ci-lab-closure-candidates-observed.json and other observed input manifests; inspect actual implementation and test files before changing interfaces.
6. Existing CI/Admission lifecycle and required-check contracts in the checkout. Identify current repository workflows, policy, source verification, task-center registry and deployment guards by searching rather than guessing. Do not weaken upstream CI gates.

## 2. Non-negotiable safety / operational boundaries

- Keep QUANGIT_ADMISSION_RUNNER_READY, QUANGIT_UI_LAB_READY, QUANGIT_ISOLATED_FULL_CI_READY, QUANGIT_ADMISSION_SHADOW_READY and QUANGIT_LAB_DR_READY absent/false. Do NOT write any readiness variable, fake evidence, disable required checks, force merge or trigger deployment. Read-only recheck where authorized; historical LDR runs did not continuously re-read all remote flags.
- All LDR outputs must remain fail-closed; readinessAuthorized:false is not a successful cutover. Dry-run, unit, synthetic, same-host VM, solver and actual independent-host acceptance are distinct evidence levels. A local signature proves integrity of a report, not truth of an unverified claim. Exact-head job evidence must come from the actual intended commit.
- Production EC2 is out of bounds: do not connect, change data, restart, install, deploy, copy credentials or run experiments there. No production credentials, database dump, host socket, or R2 credentials. Existing quangpro runner services, fixtures, volumes and unrelated worktrees are protected; no stop/delete/cleanup to make RAM available. Never stop a service or remove data because a test requires more capacity.
- Do not paste secrets into chat, Git, logs, shell argv, evidence or archives. Private key paths are examples only. Fresh runner registration keys, age recovery identity, restore proof key, heartbeat signing key, observer signing key and mTLS keys have separate custody. Old runner .runner/.credentials, cloud-init seeds, SSH keys, .env, raw logs, snapshots of VM memory and production data are prohibited.
- Verify owner-only directory/file, no symlinks/hardlinks, bounded size, exact hashes, immutable inputs, atomic publication, lock ownership, and teardown. No arbitrary shell via Admin. No scripts from untrusted retrieval. Honor command execution denials; do not bypass restrictions.
- One managed guest per host; serialize with existing Admission lifecycle lock and recheck capacity before boot. No host Docker for Admission/UI/Full CI guests; Full CI uses guest-only daemon. No host filesystem mounts; no NIC for offline probes; connected lifecycle needs its separate reviewed restricted egress contract.
- Scope tests narrowly until whole repository/required suite readiness and quota/capacity are reviewed. Do not spend GitHub Actions quota indiscriminately. Never claim all tests pass from scoped LDR results. No force push, no deletion of branches, no stale runner deletion except explicit managed ownership proof.
- If environment lacks connector, SSH, checkout or lab credentials, report blocker and continue source/test work locally. Never invent remote command results or assume historical paths are present. Do not substitute production or alter live services to obtain evidence.

## 3. Infrastructure map and latest measured capacity

quangpro is existing lab (VPS3), not independent disaster replacement. Production migrated to EC2; do not touch. VPS2 is unrelated test/build APK unless separately authorized. Historical Desktop Commander access was used in ChatGPT; Codex does not inherit it. Use only actual authorized lab access available in Codex. Never search for stored tokens or reuse production auth to clone.

Latest host observation after solver and scoped regression: Ubuntu 24.04.5 LTS x86_64; 6 vCPU previously observed, 7951 MiB total RAM, 5054 MiB available, 60 GiB free. No swap. RAM is volatile; some probes were marginally above 5120, later below. Existing two runners and shared Mongo fixture active:
- actions.runner.ismd5-myapp.quangit-builder-quangpro.service
- actions.runner.ismd5-myapp.quangpro-ci-01.service
- quangit-ci-mongo-fixture.service

Names include old owner; do not hardcode for portable recovery. Admission VM service quangit-ci-admission-vm.service was inactive; lifecycle lock path /var/lib/quangit-ci-admission/lifecycle/lock; existing lifecycle directory had only lock at last export. Existing VM root /var/lib/quangit-ci-admission/vm. Preserve existing base/ISO/seed and services; never reuse old seed or registration material. QEMU dedicated probe UID/GID 64931 is a temporary candidate, check unused before each execution, do not create a persistent user without review. KVM API 12 and HTTPS/NTP previously passed. Host Node 24.22.2, Python 3.12.3, QEMU 8.2.2 observed (not guaranteed live).

| Role | vCPU | Guest RAM MiB | Reserved host RAM MiB | Available threshold MiB | Free disk GiB |
|---|---:|---:|---:|---:|---:|
| Admission | 2 | 2048 | 2048 | 4096 | 20 |
| UI | 2 | 3072 | 2048 | 5120 | 30 |
| Full CI | 4 | 6144 | 2048 | 8192 | 50 |
| Shared | 2 | 4096 | 2048 | 6144 | 30 |
| Builder | 4 | 4096 | 2048 | 6144 | 40 |

Never reduce thresholds. Full CI cannot fit 7951 MiB total even with all host services stopped. Prefer independent x86_64 VPS with KVM/nested virtualization, 12 GiB RAM minimum suggested, 16 GiB preferred, 4–8 vCPU, 100+ GB SSD; verify provider terms, nested virtualization and capacity. This is a recommendation, not purchased infrastructure.

### Historical private rehearsal locations (optional, disposable)

These directories are on quangpro, not GitHub, not available in Codex by default, not a disaster backup, and not authoritative if missing. Only read the specific approved public artifacts/evidence. Do not read raw logs/keys/production data or blindly copy entire trees.

| Path | Purpose |
|---|---|
| /tmp/quangit-ldr2.omDPa1 | selected committed source/test blob rehearsal, not whole checkout |
| /tmp/quangit-ldr.KFKl3U/age-tool/usr/bin | temporary age 1.1.1 verified package, not host installation |
| /tmp/quangit-ldr-guest.NPfZwZ | signed Ubuntu image and public browser/Docker inputs |
| /tmp/quangit-ldr-ui.aVBvOx | old 70-deb browser bundle and observed lock; **not** final bundle |
| /tmp/quangit-ldr-native.eef2Yp | four native packages, extracted binary pins, vendor metadata |
| /tmp/quangit-ldr-closure.KWxyJk | earlier signed repository fetch receipts; temporary raw image not a backup |
| /tmp/quangit-ldr-status.tYRJJZ/base-status | actual exported clean guest dpkg status |
| /tmp/quangit-ldr-status.tYRJJZ/receipt.json | same-host export receipt; overlay removed |
| /tmp/quangit-ldr-archive-fetch.Z03gFn/verified | four freshly downloaded pinned archives |
| /tmp/quangit-ldr-actual-closure.TNlrHg | three actual solver candidate sets and evidence |
| /tmp/quangit-ldr-minimal-fetch.6F43fv/out/verified | 26 re-fetched signed Ubuntu packages |
| /tmp/quangit-ldr-index.4k8kIN | signed Ubuntu indexes used for 26 package provenance |

Selected files were transferred with GitHub connector and hashes checked. Direct private git ls-remote from lab once failed with exit 128. No authenticated complete checkout or full tree/registry regeneration was obtained. If Codex has a complete clone, use that to resolve this blocker. All evidence is dated; verify availability before use. Do not commit the raw dpkg status, raw images, logs or archives automatically.

## 4. Progress, acceptance levels and remaining scope

Do not assign arbitrary completion percentages or label the overall project done. The following separates implementation evidence and required acceptance. No LDR work package is fully accepted for independent disaster recovery.

| ID | Candidate implementation / verified evidence | Remaining mandatory acceptance |
|---|---|---|
| LDR-01 inventory | Read-only scoped inventory, cached remote refs, role and asset policy. Latest historical 54 worktrees, 21 dirty, 13 unknown, 20 without verified HEAD, 4 untracked-positive; cached refs contain HEAD 6 / not 25 / unknown 23; overlapping counts; 12 containers, 34 volumes, 7 relevant services. | Owner classifications and required dependency graph; authenticate remote ref audit and classify unpushed work; fixture ownership, persistence, permitted data, restore checks. |
| LDR-02 portable bootstrap | preflight, exact checkout contract, pin verifier, toolchain extraction/repeat verification; real offline Admission guest with public tools; clean image snapshot; four archives re-fetched; three solver candidates passed. | Minimal bundle integration, patch compliance, guest isolation hardening, fully approved lock and clean-host idempotent bootstrap; portable host configuration and real source/registry validation. |
| LDR-03 runners/fixtures | 5 role capacity recipes; UI package/browser/native verifier, Full CI guest Docker helper; preflight real input hashes; native binaries obtained; no UI/Full CI runtime yet. | Actual UI browser/native CRUD, Docker daemon/OCI fixture lifecycle; shared/builder portable provisioning, unique runner identity, exact-head jobs for all 5 roles; teardown/revoke and safe fallback. |
| LDR-04 offsite | Approved lab bucket stage and readback passed with real R2 and separate S3 keys. R2 rejected a duplicate conditional create and denied writes with the restore key. Signed complete-marker contracts have mock coverage. | Direct independent readback and restore with durable key custody, signed proof and complete marker. Live interrupted/retry and observer paths remain pending. |
| LDR-05 restore | The ciphertext read back from R2 decrypted to the verified synthetic file on a separate workspace. The wrong key was rejected and produced no output. | Fresh-host recovery from offsite only, publication/migration/rollback, fresh runner identity and stale identity cleanup under ownership proof. |
| LDR-06 lifecycle | Advisory catalog/retention and scheduled daily/prechange local state/retry tests. | Live schedules, tested backup age/RPO, cache mirror policy/cost/budget and protected last good point. Retention deletion remains disabled until separate approval. |
| LDR-07 observability | Signed independent report consumer, Task Center adapter, Admin health UI, heartbeat emitter/collector, mTLS loopback tests, observer cycle + 5 reference systemd units. | Independent host deployment, secure report delivery, service setup and key rotation, real DB/UI integration, actual offsite health, independent lab-loss/stale/replay handling, scheduler readback budget. |
| LDR-08 drill | Same-host isolated offline guest and component evidence only. | New independent clean host; GitHub + offsite only, all mandatory exact-head CI and roles, complete test registry, positive/negative jobs, fallback, deregister/teardown, measured recovery time. |
| LDR-09 cutover | Original acceptance contract + runbook + this handover. | RPO/RTO measured, explicit owner sign-off, actual offsite restore and LDR-08 accepted; separate per-role activation. BLOCKED. |

Recovery targets (not measured): RPO 0 for successfully pushed tracked source assuming GitHub available; <=24h approved mutable assets plus verified pre-change snapshot. RTO <=2h bootstrap/Admission; <=4h all roles on compatible clean VPS with owner access and network. Separate signed evidence and actual timings; 63.15s snapshot export is not RTO. Cache D disposable; A canonical source; B rebuildable pin; C approved persistent synthetic data/config/evidence only; E prohibited secrets. Original plan defines the full classification.

## 5. Source map and contracts

Read current files for exact CLI/fields; this table is a navigation aid, not authority to bypass validators.

| Code / artifact | Responsibility / already tested behavior |
|---|---|
| scripts/ci-lab-inventory.py | scoped read-only worktree/service inventory, cached refs not remote truth |
| scripts/ci-lab-dr.py | preflight, exact repo/SHA, staged hash/role/allowlist verification; rejects unsafe paths/links/extra data |
| scripts/ci-lab-archive.py | bounded UTF-8 allowlisted ZIP, age X25519 encrypt/decrypt, manifest/hash/receipt; local-only until offsite; 16 MiB/file, 64 MiB payload, 500 files, no binary dumps |
| scripts/ci-lab-policy.cjs | advisory role plan and retention catalog; 7 daily/4 weekly/3 monthly proposal; no delete authority |
| scripts/ci-lab-bootstrap.cjs | clean exact source/registry, actual pin file bytes; OCI/Compose fixture recipe, loopback-only, no start |
| scripts/ci-lab-toolchain.py | safe pinned archive extraction, content-addressed private prefix, repeat verification, no execution/registration |
| scripts/ci-lab-archive-fetch.py | HTTPS exact archive origins/hash, bounded redirects/bytes/time, atomic verified output; 4 real downloads |
| scripts/ci-lab-upstream.py | fixed Mongo/Redis/Docker/Ubuntu base/updates/security repos, reviewed key fingerprints, signed index size/hash, exact pins, bounded downloads, no host APT install |
| scripts/ci-lab-base-status.py | signed-image offline guest dpkg status, existing Admission lifecycle flock, root-owned media/workspace, nonce/hash/serial export, cleanup |
| scripts/ci-lab-closure.py | APT simulation with explicit hashed dpkg status and exact deb set, isolated configuration, no host install/state, rejects removal/unpinned resolution |
| scripts/ci-lab-guest-probe.py | offline disposable Admission/UI/Full CI VM, capacity check, signed image/tools, serial markers, no registration; **old general probe still needs hardening** |
| scripts/ci-lab-ui-inputs.py | browser archive + exact package set metadata/hash, safe ZIP extraction |
| scripts/ci-lab-native-fixture.py | four verified native executables, UI-only non-root isolated guest, loopback child sockets, synthetic Mongo insert/find and Redis set/get; runtime not yet run |
| scripts/ci-lab-guest-docker.py | Full CI-only offline package simulation/install, disposable nonce marker, private daemon/socket, no bridge/iptables, server/Compose smoke, own daemon cleanup; not yet executed inside guest |
| scripts/ci-lab-r2.cjs, ci-lab-r2-cli.cjs | explicit lab-only R2 client, conditional stage/no overwrite, separate readback, independently signed proof/complete marker; no delete; mock tests |
| scripts/ci-lab-scheduled.cjs | explicit daily/prechange backup plan/journal, private exclusive lock, budget, retries reuse encrypted bytes, uploaded-readback-only status |
| services/labDisasterRecovery.js | signed bounded report and freshness, read-only health/task projections |
| services/tasks/adapters/labDr.js | six supplemental lab.dr.* task types; stable IDs and source versions; no arbitrary command |
| services/systemHealth.js; admin-assets/js/system-health.js | LDR health integration opt-in; not live UI/DB tested |
| scripts/ci-lab-observer-publish.cjs | independently read verified backup points, separate Ed25519 report key, atomic report.json; no caller success |
| scripts/ci-lab-heartbeat.cjs | lab Ed25519 emitter and collector, timestamp <=5m, pinned lab ID/key, separate observer/restore trust anchors, replay watermark, missing/stale = Unknown |
| scripts/ci-lab-heartbeat-transport.cjs | TLS1.3 mTLS, pinned client cert SHA256, server CA/hostname check, private bind, fixed POST, 8 KiB limit, atomic inbox; loopback tests only |
| scripts/ci-lab-observer-cycle.cjs | one-shot lab sender or observer collector/publisher, explicit enabled and --apply, disjoint paths/lock |
| ops/ldr-systemd/ | five reference units, dedicated non-root service, enable markers, timers 60s after completion; systemd-analyze verify passed; NOT installed |
| scripts/ci-fast.js; ops/ci-test-registry.json; test/unit/ci-lab-*.test.js; scripts/ci-lab-*.test.py | scoped CI/test wiring; registry manifest 765 paths, manually amended, not regenerated on full clone |
| ops/ci-lab-inputs-observed.json | public tool/Ubuntu/OCI observations, old partial lock |
| ops/ci-lab-browser-packages-observed.json | historical 70-deb bundle; conflicting upgrade set |
| ops/ci-lab-native-binaries-observed.json | signed package and binary observations |
| ops/ci-lab-docker-packages-observed.json; ops/ci-lab-docker-packages-signed-observed.json | Docker five package pins, later signed index match |
| ops/ci-lab-upstream-pins-observed.json | earlier 10 package re-fetch and signed image manifest evidence |
| ops/ci-lab-closure-candidates-observed.json | latest 35 unique pins, 3 role profiles, clean guest status receipt, toolchain receipt and differing omitted base versions |

### Recovery/storage contract

Candidate fixed R2 bucket quangit-ci-lab-dr (not approved/created by LDR) and prefix lab-dr/v1/1414460988/<sourceSha>/<backupId>/; backup.age, receipt.json, complete.json. Stage conditional create, 412 only idempotent identical readback, uploaded-readback-only is not a recovery point. Independent restore proof key pinned separately; actual independent host restore, ciphertext/readback/hash/manifest/fixture checks and exact identity before complete marker. No Delete implementation or destructive retention. Upload token actual capability may still include delete; inspect scope with owner. Age private recovery identity remains independent/offline; only public recipient belongs on backup host. Never upload blind worktrees or volumes. Report 15-minute freshness; heartbeat 5-minute freshness. Unknown on missing/stale/error; never infer physical shutdown or runner readiness from liveness alone. Real R2 catalog readback may exceed 180s cycle service timeout; design budget/cadence or separate bounded refresh without fabricating fresh evidence.

## 6. Latest reproducibility and evidence details

Image Ubuntu Noble x86_64 cloud release 20261017:
- URL https://cloud-images.ubuntu.com/releases/noble/release-20261017/ubuntu-24.04-server-cloudimg-amd64.img
- SHA256 04e8f2461a16a44e78a370284471f29616cdd9baf1893df25807b71f985b6c94; signed SHA256SUMS verified with installed Ubuntu cloudimage keyring, fingerprint D2EB44626FDDC30B513D5BB71A5D6C4C7DB87C81.
- Export actual 664 installed package entries, 679953 bytes, SHA256 451a1e0514c959eb18ee94501a025f7728fea601502274ab6a86a67870305cf6; guest boot and shutdown 63.15s, no independent host, no readiness. Recreate snapshot on clean image; do not use host dpkg status.
- Base manifest SHA256 78d7da6ab1556daa6c0f685bf4e0e3da36395f170e8fad411d7ba032f14d08c2 is a separate signed image package list, not dpkg status.
- Original 70 UI deb / 75 Full CI set FAIL: base systemd family 255.4-1ubuntu8.18 conflicts with libsystemd0 255.4-1ubuntu8.19. Do not force, downgrade or update one family member alone.
- Minimal candidates exclude already-installed packages rather than indiscriminately upgrading them: UI 26, UI + native vendor package dependencies 30, Full CI 31. All APT solver PASS, zero upgrades/removals. 35 unique packages (26 Ubuntu + 4 Mongo/Redis + 5 Docker). 26 Ubuntu pins re-fetched from signed Noble base (16) and Noble Updates (10), actual 33.31s. 9 vendor packages from prior signed upstream receipt. This is not proof of patch compliance or install/runtime, and candidate role integration has not yet been done. Native package dependency test is not runtime validation of extracted executables. Solver returns snapshotProvenanceVerified:false; separate same-host export receipt is the provenance observation. No independent host proof.
- Ubuntu archive signing key F6ECB3762474EDA9D21B7022871920D1991BC93C. Immutable Noble base historical metadata is allowed ONLY for that release pocket; updates/security 14-day age + Valid-Until check. MongoDB key 4B0752C1BCA238C0B4EE14DC41DE058A4E7DCA05; Redis key 54318FA4052D1E61A6B6F7BB5F4349D6BF53AA0C (independent key trust review still pending); Docker key 9DC858229FC7DD38854AE2D88D81803C0EBFCD88. Keyrings not committed; owner reviews trusted vendor channels. Never substitute keys fetched alongside unknown packages without independent trust review.

Public tool archives re-fetched and matched pinned hashes:
| Item | Version | SHA256 |
|---|---|---|
| Runner | 2.338.2 | baebf204307bac6193480852732f0aba2ae97b6c5597c244f4d5558390147c40 |
| Node | 22.23.5 | cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8 |
| gh | 2.106.0 | a476449fa9625413c54a3734eded62e9e480e49f421ff08e7f3b3879c059a033 |
| Chrome Headless Shell | 154.0.8037.57 | 5a6979d0ab7cf952ea575d35164e7bdce4872b2ced8f8a215c8f8e8eda00ee09 |

Native executables: mongod 8.0.38, mongosh 2.14.3, redis-server/redis-cli 8.12.0 (6:8.12.0-1rl1~noble1). Exact executable SHA256 and package identity in native manifest. OCI observations mongo:8 digest e16e606f792ea89d2b4907b54e5e31eb86a7a23e27231dce3a982cc8f2d73cd2, redis:8-alpine 71885d8cc6e42f2bc0aa2eb853bfc4be200b5108a46ac50e117ae1df0531fb80; local RepoDigests only, not verified portable OCI/architecture proof or runtime. Docker CE/CLI 5:29.9.2-1~ubuntu.24.04~noble, containerd.io 2.4.2-3~ubuntu.24.04~noble, buildx 0.38.1, compose 5.7.0. Exact package versions/digests in observed files; do not select latest silently.

Prior actual same-host Admission guest boot: signed Ubuntu + exact archives, unregistered non-root runner, Node/gh/Runner.Listener version checks, no NIC or host mount, no old runner identity, nonce marker/QEMU exit, ~227.44s. Later cleanup/probe versions changed; not a full regression or acceptance of current general probe. Actual separate Admission registration evidence in CI candidate PR473 head beb3366a7d8ff924d4da2ede5fa9c758cabaebdb, run 45876868737 job 140106050699 (historical; verify if accessible), not LDR independent evidence.

Latest scoped test command on copied source set, with isolated age PATH:
    LDR_REQUIRE_AGE=true node --test test/unit/ci-lab-*.test.js
Result: 58/58 Node tests, 0 failure, 0 skip; 151 component checks including nested Python/policy checks, not 151 additional independent suites. Prettier wrapper check passed. Registry manifest 765 paths. No complete checkout, full mandatory CI, real R2 SDK network, real application DB/UI, independent host, live observer timers, UI guest boot, Full CI boot or OCI runtime certified. Older test totals in implementation chronology are historical. No gate writes.

## 7. Prioritized continuation backlog with acceptance criteria

Use these IDs to update progress after each actual implementation. P0 tasks do not require new VPS or R2 credential. P1 tasks may run only when capacity and authorization permit. P2 needs external prerequisites. Do not skip P0 to run connected or credentialed operations.

### P0-A — verify source and establish executable baseline (first)
- Verify GitHub repository ID, branch head, main and clean worktree. If Codex starts in a detached checkout, create a non-main continuation branch from verified LDR head or work in existing branch according to owner workflow. Preserve unrelated changes. Inspect current diff vs LDR checkpoint; do not duplicate already-completed work.
- Read source map; run scoped tests with real age if available, test Python wrappers and Prettier. On full checkout regenerate Test Registry with repository's actual generator and compare 765 paths; record added/removed and required suites, not manually assert count. Run relevant source/registry verification against real tracked tree before dependency install; don't let ignored node_modules/cache invalidate clean-source contract. Check CI script/package commands from repo, no guessed npm command.
- Acceptance: exact SHA and test command, pass/fail/skip, environment and scope recorded; dirty/unavailable repo is a blocker, never overwrite. No workflow dispatch required.

### P0-B — deterministic minimal role bundle builder and approved-lock interface
- Implement a planner/materializer using latest candidate manifest and signed upstream receipt. Select 26 UI debs; 30 profile is dependency comparison for vendor native packages, not permission to install native services; Full CI profile 31 = same 26 + 5 Docker. Do not apply the old 70-deb set. Split UI deb bundle from Docker 5 (or reviewed dependency closure) for existing guest helpers. Native binary extraction should use exact verified .debs, extract only required regular executables, check executable hashes, no maintainer scripts/host installs. No mixed-version duplicate package, unsafe links, extra files, arbitrary source URL or old credentials.
- Bind manifest to exact source SHA, repository ID, image SHA, dpkg status SHA, role and upstream signed receipt; construct strict consumer-specific schemas rather than copying extra observed fields blindly. Existing browser manifest schema has browserVersion/browserSha256/packages with file/package/version/arch/sha256/bytes. Docker helper expects package source/depends additionally; read exact validator. Toolchain lock includes inputs runner/node/gh/browser; verifier accepts optional other entries, strict archive fetch checks exact set. Rebind reviewed pins deliberately; never claim a historical SHA is current head or auto-approve lock.
- Plan-only must not write or fetch. Explicit approved operator apply may fetch reviewed public artifacts into owner-only fresh directory; atomic/idempotent verification, budget, safe retries and tamper detection. Candidate output clearly distinguished from approved runtime lock; manual owner trust/patch approval remains required. Consider separate approval receipt with key/role/source/image/closure hashes and reviewed versions, but don't invent signatures or credentials.
- Feed actual hashed snapshot and exact assembled bytes to ci-lab-closure.py; reject failures, downgrade/removal/unpinned package, version or role mismatch; no host dpkg state. Verify actual assembled minimal package set, not only original candidate manifest.
- Acceptance: unit negative tests (wrong role/head/image/status, missing/extra/tampered package, wrong trust anchor, duplicate versions, partial publish/retry); real candidate re-materialization + isolated APT solver; no install or readiness. Record exact hashes and separate approval pending.

### P0-C — harden general guest probe before UI/Full CI runtime
- Inspect scripts/ci-lab-guest-probe.py, ci-lab-base-status.py and ci-admission-lifecycle.py. Reuse/refactor common helper rather than diverging. Current base-status exporter holds existing Admission lifecycle flock and root-owned directory; general guest probe still only checks process table and capacity, has UID race and hands QEMU ownership of its workspace; root reads serial/log before ownership reclamation. Treat as security blocker.
- Shared lifecycle lock: use safe O_NOFOLLOW fd, regular/owner/mode/nlink checks, nonblocking flock, existing journal/overlay/service checks, keep lock through preparation/boot/teardown, fail on missing/unreviewed lifecycle layout; portable fresh host provision its own reviewed compatible lock without modifying existing state. Recheck capacity/UID and active slot at launch. Audit other runner/VM paths; same lock only protects cooperating processes.
- Workspace root-owned 0700/0710 with dedicated UID group traversal only; base/seed/ISO root-owned read-only, precreate explicitly writable disk/serial files, no root follow of guest-writable paths. Use fd-based O_NOFOLLOW/O_NONBLOCK and fstat regular/nlink/size/owner validation, bounded reads/writes, no overwrite existing artifact, safe ownership reclaim before processing evidence. Avoid arbitrary guest supplied output or paths, no device/network/mount additions. Audit cleanup_workspace and base-status exporter for link/race and interrupt behavior too. Ensure subprocess timeout/interrupt kill/wait, no orphan QEMU/UID process; cleanup only own disposable workspace and preserve bounded evidence. Do not remove old lock or journal automatically.
- Tests: lock held, pending journal, active service, symlink/hardlink, foreign owner, unexpected log size, capacity loss after preflight, UID collision, interrupted boot, bad/missing nonce, role-specific proof, failed cleanup. Test host actions via mocks unless safe isolated actual probe.
- Acceptance: current exact code passes targeted regression; real safe Admission/offline proof rerun if capacity and authorized access permit. No runtime UI until this step and bundle/patch review meet prerequisites.

### P0-D — security-patch and dependency lifecycle policy
- Review Ubuntu signed image date, current supported version/patch sources and related package families. Candidate minimal set retains base versions solely for reproducible solver, NOT a patch compliance decision. Prefer fresh signed supported image or complete coherent pinned security upgrade closure; compare image and status digest and rebuild all dependent bundles. Do not pin historical known vulnerable image indefinitely, blindly upgrade libc/systemd, disable signature/expiry checks, or select mutable latest.
- Verify archive upstream trust vs pinned hash (runner/Node/gh/browser). Pin reviewed release/version with source/signature or explicit provenance limitations. Independently validate Redis vendor key and redistributability. Review Docker/OCI architecture/manifests; use exact platform-specific immutable image digests and verified content; optional licensed mirror/budget, no host pull/run without permission. Design offline OCI fixture input contract and tests without live credentials.
- Provide reproducible update proposal/diff, reason, security review, required smoke tests, rollback to known valid approved prior input only if security policy permits, separate owner approval. Keep network/time/size budgets.
- Acceptance: tests of stale/expired metadata, key mismatch, revoked/untrusted/changed version, coherent package family, image or SHA change invalidates closure. Actual solver on reviewed base; never label patch compliance without security evidence.

### P0-E — complete remaining independent observer / transport engineering
- Review existing mTLS code and five reference units; separate sender vs receiver credentials/CA, certificate rotation/revocation procedure, allowed private endpoint and hostname/pin, strict config, bounded total body/request/deadline/connections, exact ack and anti-replay. Preserve collector watermark and fail closed on corrupted state, time skew, stale report. Evaluate equal timestamp/conflicting heartbeat, timeout and partial inbox failures. Unknown is correct on loss; no automatic readiness or caller success.
- Design signed report read-only distribution to production consumer without copying signing key, exposing credentials, deploying or touching production now. Test collector->publisher->consumer/Task Center including empty catalog, stale report, observer unavailable, invalid signature, repeated delivery, restart and failed backup reads. Plan real DB/UI integration on synthetic lab data when capacity available. Durable state/lock recovery requires reviewed procedure.
- Scheduler: verify units statically, disabled config by default, explicit per-role enable markers; no service install/start. Consider separate bounded catalog refresh vs 60s liveness cycle so sequential R2 reads (<=10 points) cannot cause false online or indefinitely delay status. Add explicit timeout and state error behavior; no fabricated timestamps. Backup scheduler and observer cadence separate. Keep retention advisory; no delete.
- Acceptance: local ephemeral certificate/loopback and synthetic file integration with negative paths; systemd-analyze verify; cross-host and real R2 explicitly pending.

### P0-F — finish source, inventory and cache policy without secrets
- Read-only inventory owner classification A-E, protected unknown/unpushed asset list (counts/metadata only), dependency graph role->fixture/service->source->restore action, report cached refs vs authenticated remote reachability. Never archive dirty/untracked or unknown data automatically. Identify fixture owners and allowlist approval gaps. No raw worktree content/volume export.
- Verify source SHA/tree/registry real clone and private GitHub Free limits, keep independent release/Admission gates. Plan GitHub-independent approved-ref encrypted bundle only if owner asks. Design digest-keyed optional cache/mirror with cost/budget and no reliance on cache. Age/package acquisition and full bootstrap repeatability.
- Acceptance: owner-readable classified inventory with explicit unresolved owners, remote ref proof or blocker, reproducible rebuild plan and no mutation.

### P1-A — actual offline UI / native fixture (only if safe capacity)
Requires P0-B/C/D (including approved lock where required), 2 CPU, >=5120 MiB available, >=30 GiB free, one slot. Do not wait by spinning or stop services; if marginal return BLOCKED. Use exact approved image/toolchain/minimal bundle and native binaries. Browser sandbox stays enabled (no --no-sandbox), non-root, no exposed debugger, offline guest no host mounts/docker. Check Chrome version and actual DOM, Mongo/Redis executable versions, synthetic loopback CRUD, child socket ownership, stop own processes, separate nonce markers, guest exit and overlay teardown. If native library missing, update reviewed closure, never install host packages or relax isolation. Record timings and exact source/input hashes. This is same-host evidence only.

### P1-B — Full CI / shared / builder runtime
Full CI impossible on current total RAM: wait for compatible host. Build same reviewed image, guest-only Docker + offline local Unix socket/data root; validate daemon/Compose, verified OCI fixture images, ephemeral loopback DB/Redis, run actual container tests and teardown, no host mounts/socket. Shared/builder recipe actual capacity and portable identity/path/fixture setup; no use of existing runner identity or service changes. Actual CI job registration requires owner-approved fresh credentials and exact-head lifecycle, revoke/remove only owned record, teardown. Do not dispatch full workflow without scope/capacity/quota review. Test admission fallback and failure/cancel stale proof blocks release. No gate activation.

### P2-A — owner-approved offsite and backup lifecycle
Requires dedicated isolated R2 destination, scope/budget, separate upload and read-only restore credentials, independent age recovery and restore proof keys, approved asset classification. No credential in chat/Git. Start with small synthetic approved fixture, actual age pack/stage/readback, restore from R2 on independent host without old lab, verify per-file/fixture/identity, sign restore proof and publish complete marker only after actual evidence. Test bad/wrong/missing object, wrong key, partial/conflicting retry, interrupted restore, stale marker, last good point retained. No destructive retention until separate explicit authorization. Daily/prechange scheduling, audit and cost/age measurements; prove RPO. Do not infer success from mocked R2.

### P2-B — independent control plane and loss drill
Requires independent host/network and owner-approved key custody. Install only reviewed service code under dedicated non-root identity on intended hosts, actual mTLS delivery and certificate rotation, independent signed report remains visible during lab loss; timers enabled only separately approved. Real Task Center/Admin health using approved synthetic context. Simulate lab loss without stopping current lab or touching production (use isolation/replacement, no original-host dependency). Real backup catalog and readback cadence, stale/expired proof unknown/warning. Demonstrate no reliance on old host.

### P2-C — LDR-08/09 acceptance and separate cutover
Recover entirely from clean independent host, GitHub + approved offsite materials; verify exact tree, test registry, all mandatory suite and all 5 roles, fresh job identities and teardown/revocation, positive/negative tests, lost-host fallback, no production impact. Measure RPO/RTO and actual costs, document evidence IDs/versions/elapsed time, owner reviews waived noncritical assets only. No waiver mandatory gates. Owner sign-off and separate explicit activation one role at a time (Admission first), shadow/event-driven paths and equivalent required evidence before removing legacy CI compatibility workflows. Do not merge/deploy from this handover.

## 8. Execution checklist / reporting convention

For each session: verify branch/head/main and authorized environment; read next P0 task and actual code; implement narrow coherent changes with tests; run relevant checks; validate source/test blob identity; record actual results and blockers; commit/push only LDR branch; update this handover progress section or append dated checkpoint to implementation/runbook; no history rewrite. If no auth or capacity, finish offline portion and report exact blocker. Do not promise background work or certify unrun tests.

Recommended scoped commands from actual checkout (verify dependencies and scripts first):

    git status --short --branch
    git rev-parse HEAD
    git diff --check
    python3 -B scripts/ci-lab-base-status.test.py
    python3 -B scripts/ci-lab-archive-fetch.test.py
    python3 -B scripts/ci-lab-upstream.test.py
    python3 -B scripts/ci-lab-closure.test.py
    python3 -B scripts/ci-lab-guest-probe.test.py
    python3 -B scripts/ci-lab-ui-inputs.test.py
    python3 -B scripts/ci-lab-native-fixture.test.py
    python3 -B scripts/ci-lab-guest-docker.test.py
    LDR_REQUIRE_AGE=true node --test test/unit/ci-lab-*.test.js

Use real age in PATH for encryption roundtrip; if absent report skip/blocker, do not weaken test. Use project-local Prettier and actual CI registry generator, no unreviewed downloads/install in host. Use runbook for explicit plan-only CLI examples. Do not use --apply without corresponding safe prerequisites; never run production commands from this document.

Every status entry includes: date UTC/ICT, repo ID, branch and exact SHA, task ID, source/test changes, evidence level (unit/synthetic/same-host/independent), actual command/environment/result, pass/fail/skip, artifact hashes or sanitized evidence IDs, limitations, next action, gate status, main unchanged/changed (explain). If a check failed, record it; do not silently discard. Never report inferred percentages as acceptance.

### Initial continuation ledger

| Task | State at implementation checkpoint |
|---|---|
| P0-A | PARTIAL: scoped 58/58; full authenticated checkout/registry pending |
| P0-B | NEXT: 3 real solver candidates exist, integration/approved lock pending |
| P0-C | NEXT: base-status exporter hardened locally; general guest probe not yet hardened |
| P0-D | NEXT: verified candidate pin bytes, patch compliance/trust review pending |
| P0-E | PARTIAL: mTLS loopback + cycle + reference units, remaining hardening and integration |
| P0-F | PARTIAL: inventory/counts and advisory policy, actual classification/source/remote audit pending |
| P1-A | BLOCKED last observation RAM 5054 < 5120 MiB and P0 prerequisites |
| P1-B | BLOCKED capacity / real role proof and owner credentials |
| P2-A | BLOCKED owner R2/key/classification approvals |
| P2-B | BLOCKED independent control plane/network/key custody |
| P2-C | BLOCKED all mandatory independent evidence and owner sign-off |

## 9. Owner decisions and requested handoff

The owner approved one synthetic upload/readback in the dedicated R2 bucket. Recurring R2 use and budget, durable age/restore/observer/heartbeat/mTLS custody, persistent asset allowlist and retention, independent VPS/network, exact patched image/lock, runner activation and production deployment need separate approval. No credential values are needed for P0 work. Verify task-specific scope when the owner provides access.

Ready-to-paste Codex task:
"Read docs/CI_LAB_DR_CODEX_HANDOVER.md, CI_LAB_DISASTER_RECOVERY.md, CI_LAB_DR_IMPLEMENTATION.md, CI_LAB_DR_RUNBOOK.md and referenced source/evidence. Verify actual LDR head and repository ID. Continue P0-A through P0-F, prioritizing minimal dependency bundle integration, shared lifecycle lock and QEMU workspace hardening, security patch policy, then remaining observer/scheduler/source/inventory work. Finish as much as possible without a new VPS or R2 credential. Work on non-main branch, run targeted tests and real safe checks only when all gates pass, update implementation evidence and progress, commit/push to LDR candidate. Do not use production, stop existing resources, register runners, install timers, activate readiness, merge main, deploy, or certify independent DR without evidence. If blocked, document exact reason and complete other independent tasks."

**Final reminder:** A new Codex session must not rely on the old chat or temporary workspace. The GitHub source and documented acceptance contracts are the handover; reproduce public inputs from pins and independently verify every required evidence item. All readiness gates stay closed until owner-approved LDR-08/09 acceptance.
