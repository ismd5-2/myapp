# CI economy rollout

Base audit: 26 November 2026; repository ID 1414460988; baseline main 2c6576da700d9636ff71773e736501bd1d24b104.

Goal: reduce GitHub-hosted execution minutes without replacing exact-SHA admission or release evidence. Measure billed job minutes before claiming percentage savings.

## Phase 1 — safe reductions

- Preserve Fast checks, Native contract tests, exact-head required-suite polling, owner-only lab, release provenance and main SHA validation.
- Scope the Native Gradle steps out of presentation/docs-only PRs; scope the Assistant out of documentation/native-only PRs. Unknown, shared, dependency, locale, workflow and main/dispatch changes retain both contracts.
- Fail closed if checkout or scope computation fails. Keep the legacy named Native job; production requires the actual Kotlin test step to have succeeded.
- Target all task-center unit files for task domain changes; fall back to full unit tests for mixed core changes. The mandatory VPS3 full unit suite remains unchanged.
- Exit required-suite polling immediately on a verified terminal failure, while pending/missing/uncertain evidence still waits and blocks success.
- Avoid starting the Auto Merge runner for completion events without an attached PR. Retain completion subscriptions for now: removing them prematurely can strand PRs after a rerun or race old default-branch consumers.
- No test deletion; no production mutation in phase 1.

## Phase 2 — consolidate and relocate

Inventory workflow path conditions, job names, required-suite manifest and all consumers (including editor release). Consolidate UI5–UI9, security and operations; deduplicate identical commands by exact SHA and fixture. Move heavy integration/browser/full suites to isolated owner-only self-hosted runners after verifying identity, separate database, storage and credential boundaries. Replace hosted polling with a single event-driven admission gate only after migration of all legacy consumers. Do not delete tests without equivalent assertion-level coverage. Keep mobile/installer build and release contracts on affected changes. Benchmark cache and runner setup.

## Phase 3 — manage and release

Add test registry, risk and path metadata, duration/outcome history and cost dashboard (distinguish observed runner minutes from actual billed usage). Add economy/standard/full policies that never bypass mandatory security, financial, data, operation or release gates. Verify exact-head and exact-main evidence, smoke, rollback, no stale evidence or skipped required jobs, then review and deploy through existing production pipeline.

## Risk classes

P0: authentication/authorization, secret rotation, wallet/payment/idempotency, backup/restore/trash/retention, database/storage integrity, CI/release/rollback, task state/locks/journal/reconcile, incident/repair, API security and availability. Preserve all critical assertions and execute affected tests plus mandatory release checks.

P1: module contracts (Android, Assistant, addons, SEO, analytics, document studio, integrations, UI navigation). Run on relevant changes, on dedicated lab or release gates where applicable.

P2: visual/cosmetic, optional module and repeated presentation checks. Candidate for scheduled or manual lab testing; do not remove assertions without an audited equivalent. Examples include skeleton, theme and layout regressions. Tests touching permissions, financial operations or safety remain higher priority regardless of filename.

## Acceptance

Unknown or missing test evidence never grants merge/deploy. Confirm production remains unchanged before release. Report exact SHA, local regression results, hosted checks status, and real cost measurement limitations.


## Phase 2 implementation / migration record

- Consolidated five UI workflows into UI CI, three security workflows into Security CI, and five operations workflows into Operations CI. The 13 legacy files are retained as migration-only PR triggers on their own workflow paths (and existing explicit dispatch triggers, where present). This lets the old default-branch admission validate the cutover PR. Remove these compatibility files only after the new main gate is live and every consumer is audited.
- Preserve every original named security/operations job and its fixture/test commands. These jobs remain separate where environments differ; grouping alone does not guarantee a reduction in billed minutes.
- UI uses one hosted dependency installation, a standalone Mongo 7 fixture for UI5, and a separate replica fixture for UI6–UI9. The union removes 11 repeated replica file invocations when all affected groups are selected. No test files were deleted.
- Seven pure Chromium contracts are candidates for a dedicated isolated lab runner. Default hosted fallback runs them unless a successful lab job proved the same exact head. Set QUANGIT_UI_LAB_READY only after a separate quangit-ui-isolated runner has been provisioned and tested. Do not label the existing single shared lab runner without queue/capacity validation.
- Full CI adds an explicit isolated-lab backend, gated by QUANGIT_ISOLATED_FULL_CI_READY, owner, main ref, exact main SHA, non-production mode and a root-owned non-writable isolation marker. Default stays hosted. The dedicated quangit-full-ci-isolated runner must run inside a disposable VM with its own Docker daemon and no production mounts, network credentials or Docker host socket. Current quangpro-ci is not that runner. No registration or enabling has been done.
- Auto Merge now subscribes to only CI and the mandatory exact-head lab workflow. Because Fast still requires feature evidence before succeeding, these two completion events cover normal admission orderings. If a required suite fails and is rerun, rerun CI as well.
- Required suites check expected PR SHA and cache job API reads for consolidated workflow runs. Retain fail-fast polling until all legacy Fast consumers (including deployed Code Editor) can be migrated to event-based admission without bypassing required evidence. Full CI / deployment provenance remains unchanged.
- No merge, no production deployment and no production settings change. Billing minutes and end-to-end GitHub event delivery still need live acceptance on an approved PR; do not present local tests as hosted CI results.

### Safe activation / rollback

1. Keep both readiness variables absent/false. Review and run a cutover PR only with sufficient quota; this PR intentionally runs old and new suites once.
2. Confirm all required named jobs and exact PR/main SHA, including both UI fixtures and the mandatory lab release. Verify the new path matcher against real GitHub changed paths, job statuses and reruns.
3. Provision isolated runner slots separately (no production credentials or shared Docker). Validate fresh Mongo, wallet replica, Redis, real Chromium, package lock, file modes, capacity, cleanup and artifact limits. Enable UI lab first, then explicitly select the Full CI backend. Never activate both flags based solely on static tests.
4. Roll back routing by clearing the relevant readiness variable; do not suppress the named gate or mark skipped tests as success. Revert the consolidated commit if compatibility breaks, keeping main on the existing known-good release process.
5. In phase 3, replace polling only after a compatibility migration that preserves old Code Editor and merge-gate behavior; validate branch protection rules, then delete migration-only workflows and measure billed minutes.

## Phase 3 implementation / acceptance notes

- A production-safe static Test Registry lives in ops/ci-test-registry.json (test sources are excluded from the production image). Run node scripts/ci-test-registry.js to refresh after adding or removing tests; CI checks drift. Classification is conservative and advisory, unknown is P0; it is never a permission to remove a required check. Exact gate selection remains the required-suite manifest.
- Update Management exposes read-only registry search/filter/pagination and CI Cost Monitor. The host uses the canonical repository ID and read-only Actions metadata, no log or credentials. Hosted/self-hosted/unknown elapsed minutes are separate. The latest five non-skipped completed runs are a bounded sample; earlier attempts and missing jobs are not inferred. Observed monthly totals are persisted by repository ID + run ID + attempt, with TTL 90 days, and are not GitHub billing data.
- Optional CI_ECONOMY_AUTO_SAMPLE=true uses the existing Task Center reconciliation cycle; at most one previously unmeasured completed attempt is sampled every five minutes per reconciler. Default OFF pending host/API capacity acceptance. On-demand reports work independently. Alert text describes observed usage/reference thresholds, not official quota or charges. Do not treat an incomplete monthly count as remaining quota.
- Economy is default; ci-standard requests all unit tests in Fast CI; full-ci-required also requires the existing exact-head Full CI gate. Labels must be present when CI starts; if added later, rerun CI. Auto Merge requires the actual added step to succeed when either label is present. No label relaxes any gate.
- GitHub Actions task adapter tracks the latest 30 run records and attempt-specific identities, projects status through the existing registry/journal, does not expose cancellation/retry/dispatch privileges. Unavailable provider data is reported as unavailable, never synthesized as success. Older attempts not observed by this bounded scan cannot be reconstructed automatically.
- The UI and Full CI isolated-runner options from phase 2 remain OFF. The existing quangpro-ci account must not receive Docker access; a dedicated VM and runner registration, network isolation and quota/capacity test are needed. Connector does not expose runner registration/branch-protection/billing administration; no runner registration or settings mutation was performed.
- Do not remove legacy workflows or the Fast polling admission step on this candidate. The current default-branch merger and deployed editor still consume that contract. To finish event-driven cutover: (1) audit manual/automatic merge paths and branch rules, (2) deploy a dedicated trusted exact-head admission check that waits via completion events, (3) require that check in branch protection and editor, (4) test stale SHA, missing/skipped job, rerun, draft, fork, and release evidence, (5) only then remove polling and legacy files. Until then fail-fast polling stays fail-closed. This is an explicit cutover blocker, not a completed migration.
- Phase 3 does not open or merge a PR, dispatch workflows, enable readiness flags, or deploy. Local tests/isolated Mongo acceptance are not GitHub end-to-end CI or production validation. Measure billed usage from official account billing after the authorized cutover.

## Cutover hardening follow-up

- Added CI Admission Shadow, a trusted default-branch, read-only evaluation workflow. It cannot merge, dispatch workflows, publish status or modify repository settings. With QUANGIT_ADMISSION_SHADOW_READY unset, completion events do not start its runner. Owner manual dispatch on main can assess a PR by number after an authorized cutover.
- Shadow validates the canonical private repository, owner/same repository non-editor PR, exact Fast head and branch, latest attempts, actual native/Assistant steps when relevant, required feature suite paths (including old names of renamed files), mandatory real lab steps and Standard/Full evidence. It rejects incomplete paginated catalogs, skipped required steps, a newer cancelled attempt, and changed head/base/profile during evaluation.
- This is deliberately not yet a required merge check. Existing Fast polling and Code Editor contracts remain in place. First compare shadow and actual admission across completion orderings and reruns, then design a required status/check covering every merge path (including editor). Branch protection/rulesets and runner registration could not be inspected with the connected API. Do not set the shadow readiness flag until the extra measurement runner cost is acceptable. Do not disable polling or delete migration workflows on the basis of shadow readiness alone.
- Targeted checks now fall back to all unit tests whenever any changed core JS file lacks a complete feature mapping, even if other changed files selected tests. This prevents unrelated mapped changes from masking unclassified core code. No test assertions were removed.
- Current lab preflight observed 7.8 GiB RAM, about 4.9 GiB available, 77 GB free disk, QEMU and /dev/kvm. This is not evidence of a dedicated registered runner or sufficient concurrent capacity. Provision a disposable VM with its own daemon, verify network/credential/storage isolation and register its restricted runner separately before enabling any readiness flag.

- Corrected Auto Merge event routing to use the stable workflow path rather than the dynamic Lab CI run name; actual GitHub API records demonstrate the name contains the SHA. Added exact expected head to feature checks and a final REST snapshot comparison for head/base/labels/eligibility. This narrows race windows but does not replace repository branch protection.

## GitHub Free private cutover preparation

- New optional exact-head feature-admission job inside CI routes polling to a dedicated ephemeral KVM guest. A single admission_backend output snapshots the routing decision; hosted polling stays default. The whole CI workflow cannot conclude success until the selected gate passes. Isolated mode requires the canonical private repository, same-repository owner PR, and dedicated guest marker. Strict evidence checks include complete file/run/job inventories, renamed paths, actual run attempts, and unique named successful jobs.
- Isolated UI now requires a VM role marker rather than the shared quangpro host identity. Full CI rejects unavailable isolated requests instead of starting a hosted full regression, and validates the guest role before running the tests. Android Agent Gradle cache is read-only for PRs; only trusted main dispatch can write. Existing tests and production evidence contracts stay intact.
- See docs/CI_ISOLATED_RUNNERS.md for provisioning, ephemeral registration and rollback. GitHub Free private repositories cannot enforce all administrator merge paths through branch protection. Keep the existing production gate; no public visibility change or paid plan is needed.
- All three runner routing variables remain disabled/unset pending real registration, isolation and workload acceptance. Do not remove the legacy workflows. No main merge or production deploy in this phase.


## Mandatory pre-activation phase — Lab Disaster Recovery (LDR)

The new [Lab Disaster Recovery plan](CI_LAB_DISASTER_RECOVERY.md) is a blocking
dependency of official isolated runner routing, not a post-cutover enhancement.
Assume complete loss of quangpro and all local data. LDR-01..09 cover inventory,
portable bootstrap, runner/fixture recipes, independent encrypted R2 backups,
restore/migration, retention/cache, Task Center, clean-host disaster drill and
owner sign-off. Proposed RPO/RTO targets must be measured.

Updated sequence: finish candidate lifecycle/queue and LDR implementation
without enabling any readiness flag; prove offsite backup and restore plus
role-specific fresh-host tests and lab-loss fail-closed behavior; obtain owner
sign-off; activate Admission, UI and Full CI one at a time; finish
event-driven admission, then remove the 13 compatibility workflows and measure
actual billing. Existing shared lab and production gates remain unchanged.
Keep all four new readiness flags unset/false until the relevant acceptance
and mandatory LDR gate pass. No manual administrative merge protection is
implied on GitHub Free private repositories.

This plan addition is documentation only. It creates no R2 backup, enables no
retention, registers no runner and does not merge or deploy.

## CI completion candidate / LDR separation

Owner direction: finish the CI workstream first; Lab Disaster Recovery
implementation is handled separately. LDR-09 remains mandatory before
official runner activation. See [CI cutover checklist](CI_CUTOVER_CHECKLIST.md)
for the current candidate, concrete remaining operations and 13-workflow
retirement audit.

Candidate adds short-lived exact-PR/head/base/run/attempt runner reservation,
actual assigned-runner verification, strict evidence for hosted/isolated
admission, and attempt-aware editor evidence without broadening merge authority.
All new automatic routing requires QUANGIT_LAB_DR_READY and the role flag;
Admission also requires a valid lease. No setting is changed by the planner.
Missing lease defaults to hosted, but loss after reservation still needs
cancel/rerun; no autonomous queue watchdog or official cutover yet. LDR code,
backup and restore are not implemented here. Keep existing production and
legacy compatibility gates until the checklist and separate recovery gate pass.
