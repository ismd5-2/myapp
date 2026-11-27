# Lab Disaster Recovery (LDR) — mandatory CI cutover gate

Status: plan only, 2026-11-27 ICT. Source baseline ci/admission-lifecycle
(6d45b8aef7492742f622b44d6f6980b437085a6e), repository ID 1414460988,
private issbase64/myapp. No runner readiness activation, backup upload, secret
export, production change, merge or deployment is authorized by this plan.

## 1. Objective and recovery contract

Complete loss of the lab VPS, its local disks, users, running VMs, caches and
runner registrations must not cause permanent loss of tests, CI tooling or
essential fixtures. A replacement host must be able to start from a clean OS,
GitHub and independently accessible offsite recovery materials. No SSH, DNS,
Docker service, database, key file or API service on the lost host may be
needed. GitHub Free/private remains supported. Production deployment and
exact-SHA evidence gates remain independent and fail closed.

Proposed targets, to be measured rather than assumed:
- RPO 0 for code and committed tests after successful remote push, assuming
  GitHub remains available; unpushed work is not protected by this alone.
- RPO <=24 hours for approved mutable lab configuration/essential fixture data,
  plus a verified snapshot before infrastructure changes. Critical changes
  require push or offsite backup before being marked complete.
- RTO <=2 hours for bootstrap and admission availability; <=4 hours for
  rebuilding and validating all supported runner roles, measured on a clean
  compatible VPS with the necessary owner credentials and network available.
  If hardware or package retrieval makes these targets unattainable, report
  measured time and approve revised targets before cutover.
- Disposable VM overlays, caches and synthetic ephemeral test databases have
  no durability requirement unless an explicit test fixture owner says otherwise.
  Never infer successful recovery from a manifest or dry-run alone.

## 2. Read-only inventory snapshot

Observed on quangpro 2026-11-27 ICT: Ubuntu 24.04.5 LTS x86_64, 6 vCPU,
7951 MiB RAM, about 5126 MiB available, 74 GiB reported free disk. These are
point-in-time observations, not a capacity reservation. Admission lifecycle
status: inactive, no overlay, no journal. Existing runner services and
quangit-ci-mongo-fixture.service are enabled. Their service names still
contain an earlier repository owner; do not hardcode these names in recovery.
Desktop Commander, Docker and lab standalone certificate renewal also appear
in service inventory.

| Observed location / asset | Approximate size | Recovery disposition |
| --- | --- | --- |
| GitHub candidate: 744 Test Registry paths | tracked source | exact commit + registry validation |
| /opt/quangit-ci | 203 MiB | reproducible toolchains + version/checksum manifest |
| /srv/quangit-ci | 3.9 GiB | inspect/classify approved configuration, evidence and fixtures; no blind archive |
| /var/lib/quangit-ci-admission | 2.3 GiB | reproducible base/ISO, proxy, cloud-init templates, lifecycle; exclude keys and transient state |
| /home/quangit-runner/browsers | 263 MiB | pinned browser download and checksum; optional cache |
| /home/quangit-runner/ci-lifecycle-validation.lKpdum | 241 MiB | tracked source is rebuildable; logs only if explicitly retained |
| /srv/quangit-repo-ci-fix-20261124 | 151 MiB | audit branch/commit/untracked state before classifying; no automatic upload |
| Docker lab containers and volumes | not measured | inventory per fixture, rebuild disposable fixtures; logical backup only for approved persistent data |

Current Docker inventory includes shared Mongo/Redis test fixtures and older
standalone/phase16 test environments, including unhealthy/restarting services.
Their presence does not prove they are required or restorable. Do not stop,
repair, export or delete those resources as part of planning. Inspect
configuration and ownership separately, without reading secrets. No claim
that every local test, pending patch or data file is already protected.

## 3. Recovery asset classification

A — canonical GitHub: tests, workflow definitions, lockfiles, required-suite
manifest, Test Registry, bootstrap/lifecycle/fixture recipes, configuration
schemas and redacted templates. Pin repository ID, private status, commit/tree
SHA, tool version and checksum. Push intended changes to a reviewed private
branch; classify untracked work before backing up. Keep an encrypted offsite
Git bundle of approved refs if GitHub-independent source recovery is required;
never include unknown refs, working-tree secrets or hooks.

B — rebuildable inputs: Ubuntu cloud image, toolchain packages, official
Actions runner and CLI, Node 22, browser, Mongo/Redis/Docker images, Gradle
and build tools. Pin digest/checksum, provenance URL, OS release and compatibility
matrix. Prefer verified upstream retrieval; optionally mirror permitted
immutable inputs in private GHCR or R2 when needed for availability. Check
license and redistributability. Rebuild the guest base from a patched image;
a copied old image is not a security update strategy.

C — essential persistent lab-only data: approved fixture schemas and synthetic
datasets, redacted service definitions, user/group mapping, test evidence and
handover records, backup catalog, recovery manifests, approved non-secret
lab-specific patches. Use an explicit allowlist and per-asset owner; logical
database export with consistency checks, not a live volume tar. Never include
production data by default. Classify before upload.

D — disposable: working directories, node_modules, npm/Gradle/browser cache,
Docker layers, expired logs, VM overlays and transient test databases. Rebuild
or use optional digest-keyed caches. Cache loss must not block recovery.

E — prohibited in normal snapshots: PATs, API keys, runner .credentials and
.runner identity, private SSH keys, .env, cloud-init secrets, credential
helpers, Docker auth, production database dumps, recovery decryption keys,
agent tokens, SSH known-host bindings to the old machine, raw diagnostic logs
that may carry secrets, running VM memory/snapshots or post-job overlay disks.
Use new credentials/keys and rotate old ones. If an essential secret needs
escrow, require a separate owner-approved secrets store and explicit policy;
never put it in ordinary Lab backup or the same R2 bucket.

## 4. Work packages and acceptance

| ID | Deliverable | Required acceptance |
| --- | --- | --- |
| LDR-01 | Lab inventory and dependency graph | Every required service, fixture, test root, worktree, build input and host dependency has classification, owner, source, restore action and validation; report untracked files without exposing their content. |
| LDR-02 | Portable bootstrap and preflight | Fresh Ubuntu x86_64; check KVM/nested virtualization, kernel, disk, RAM, time, outbound DNS/TLS and packages. Dry-run, version/checksum checks, idempotent rerun, no existing-resource overwrite. Hostnames/paths/ports/UIDs configurable; fixture bindings loopback-only. |
| LDR-03 | Portable runner and fixture recipes | Reproduce shared lab and builder runner configurations and dedicated Admission/UI/Full CI guests with unique credentials, role markers, resource limits, restricted egress and fresh fixture DBs. Remove hard dependencies on old quangpro paths/hostname safely, preserving exact-head release requirements. Validate host vs guest Docker boundaries. |
| LDR-04 | Offsite backup contract | Separate private R2 bucket or isolated prefix/account policy; manifest version, repo ID, source SHA, backup ID, UTC creation, per-file SHA-256, size, role, consistent fixture metadata and encryption metadata. Secret scanning, allowlist, encrypted archive and independent key custody. Verify uploaded object integrity and successful restore download before publishing complete marker. |
| LDR-05 | Restore and migration | Dry-run selection and capacity plan; reject traversal, unsafe symlinks, corrupted archive, wrong repo/SHA or incomplete manifest. Restore into staging, validate hashes, then atomic publish where applicable. Never import old runner registration or production credentials; recover with new identities, revoke stale credentials and remove only verified stale runner records. Roll back/clean up a failed restore safely. |
| LDR-06 | Backup lifecycle and cache | Daily approved backup plus pre-change snapshot, retention proposal 7 daily/4 weekly/3 monthly, last verified good recovery point protected, no automated destructive retention until separately approved. Backup/restore credentials separated; restore read-only; retention deletion separately authorized. Cache by lock/digest/toolchain, optional GHCR/R2 with budget limits; clean build always works. |
| LDR-07 | Task Center and Admin observability | New lab backup, restore, migration, preflight, runner recovery and DR drill task kinds. Idempotency keys, durable state, progress, retry/error categories, audit and sanitized logs. Monitor offsite backup age, integrity, expiry dates, restore results and capacity; no raw tokens, arbitrary shell or secret export via UI. Lab-offline status remains visible without depending on the failed host. |
| LDR-08 | Fresh-host disaster drill | Recover from GitHub + offsite storage without access to original VPS or its disk. Validate exact tree, registry, all mandatory test suites, fixture checks and each supported runner role. Real non-main GitHub job, ephemeral deregistration and disk teardown; demonstrate fallback with lab unavailable, failed/cancelled/stale evidence blocks merge/deploy. |
| LDR-09 | Runbook, sign-off and cutover | Owner-readable bootstrap/recovery procedure, offline copy of essential instructions, access recovery, RPO/RTO measurement, evidence IDs, rollback, cost and known limits. Approve per-role capacity and DR evidence before enabling any new routing. |

## 5. Backup and restore security / failure model

Use client-side authenticated encryption (reviewed tool such as age with an
owner-held recovery key, or equivalent) for approved private archives.
No secret values in repository, logs or command-line arguments. Store key
and access recovery instructions independently of the failed VPS and backup
bucket. Verify both local ciphertext integrity and decrypted manifest/file
hashes. Keep offsite data separate from the existing production backup flow;
never reuse production R2 access keys or overwrite production objects.
Select concrete bucket, retention and budget only after owner approval.
R2 availability, bucket credentials and external network are assumptions;
test restoration independently. If R2 unavailable, report degraded backup
state; do not silently mark an upload successful. No retention/delete
automation during planning.

Failure cases: complete VPS loss; expired access token; no KVM or insufficient
RAM; unavailable upstream dependency; interrupted upload/download; corrupted or
missing manifest/object; wrong repository/commit; stale runner registration;
duplicate recovery request; interrupted bootstrap; backup key unavailable.
Require explicit failure state, preserved valid recovery point, safe retry and
no production side effects. No force override of CI or deployment gates.

## 6. Activation dependency and rollout order

1. Freeze all new readiness flags at absent/false: QUANGIT_ADMISSION_RUNNER_READY,
   QUANGIT_UI_LAB_READY, QUANGIT_ISOLATED_FULL_CI_READY and
   QUANGIT_ADMISSION_SHADOW_READY. Existing runner and production behavior
   unchanged. A GitHub Free private repo lacks enforceable branch protection;
   do not claim an internal gate prevents all administrative merges.
2. Implement LDR-01..07 and finish existing Admission lifecycle registration
   and queue/availability logic in parallel on non-main candidates. Owner
   credentials are needed only for authorized live backup/registration tests.
3. Prepare and validate the other roles without activation. Perform LDR-08
   from a clean compatible host or nested-KVM VM. A guest inside the old lab
   is only a simulation; the strongest acceptance uses an independent host.
   No quota-consuming full workflow dispatch without scope/capacity review.
4. LDR-09 mandatory: actual offsite backup and restore, verified source and
   fixtures, role-specific fresh-host proof, measured RPO/RTO, positive and
   negative CI evidence, fail-closed lab-loss behavior. Document any waived
   noncritical data with owner approval; no waiver of mandatory safety gates.
5. Only then, with explicit owner approval, activate one proven role at a
   time (Admission first), then UI and Full CI. Queue admission must not
   choose an unavailable ephemeral runner or leave a stale readiness flag.
   Hosted fallback for ordinary PRs must retain full required evidence;
   unavailable mandatory shared lab release evidence must block deployment.
6. Finish shadow/event-driven migration covering Code Editor and other merge
   paths; remove 13 legacy compatibility workflows only after equivalent
   evidence is proven and trusted main consumers are migrated. Measure actual
   billed minutes and recovery cost. Main merge/deploy remains a separate
   authorized step.

## 7. Minimum owner decisions before implementation/live operations

- Confirm the lab-only R2 storage destination and separate scoped credentials,
  offsite encryption key custody and recovery access method.
- Confirm which persistent fixtures or unpushed lab work are essential, and
  proposed retention/budget. No blanket snapshot of /srv, /home or Docker.
- Provide a clean compatible VPS for independent drill, or approve a limited
  simulation as interim evidence (not final independent-host sign-off).
- Reissue runner credentials for the replacement machine; no copying old
  registrations or production secrets. Do not paste tokens into chat.

Planning acceptance: this document and the CI/runner runbooks agree on the
mandatory pre-activation gate. Implementation, offsite backup/restore, key
custody, fresh-host proof and actual savings remain pending until independently
verified.
