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
