# QuangIT UTC v2.0 — progress report

## Production progress rollout

| Source | What Task Center can display |
|---|---|
| Backup upload, offsite upload, Storage, data import | Bytes, files or rows received or processed in the current phase |
| Backup Host, manual backup, restore checks, Local/R2/Media trash | Confirmed lifecycle phase or outcome. Scheduled retention counts the items in each attempted batch. |
| GitHub Actions and CI Coordinator | Workflow and runner state, observed GitHub job counts and current step numbers in the task drawer |
| Update Management and Code Editor | Host release or rollback phase and the verified conclusion from the original operation |
| Database | Exported collections from the current transaction, or import phase and committed result |
| VPS/Fleet, Docker, Android and Email Batch | VPS weighted steps, Docker state, Android device or run counts, and email totals |
| Repair and incident recovery | Repair phases and post-repair verification. |
| Nginx Manager | Host capacity, queue, apply and package phases from native receipts. |
| Storage lifecycle | Files checked, copied or deleted and target verification for activation and rollback. |
| Cron, CoreJob and optional Lab DR | Native lifecycle and domain phases where present. Lab DR uses signed observer progress when enabled. |

To review the former GitHub lease errors, run `node scripts/task-github-reconcile.js --limit=10` in a runtime with the mounted read-only host command available. Use the reported `next` value as `--after=<id>` to continue. The default dry-run reads each exact GitHub attempt and reports proposed states. `--apply` adds a compare-and-set fence, uses the backup writer guard, and changes only rows with the specified legacy lease error and matching source identity. It does not dispatch or retry a GitHub workflow, and it does not replay task notifications.

Baseline repository: `main` at `cad334cea80de240ed7d282de6d6ed32316f1b03` (tree `359bb110531e99047573ea63371f532be65af9a4`). Work branch: `arena/f8358afc-myapp`. No production topology or isolated lab environment is attached to this checkout.

## TC ledger

| TC | Status | Evidence / current limit |
|---|---|---|
| TC1 | PARTIAL — static-only | `config/task-coverage.json` enumerates all 110 planned IDs; validation now checks 127 resolved source paths, all 1,479 activity source references, and reports the single absent `deploy.sh` reference shared by UP01–UP11. Runtime call-graph, host/workflow identity, DB topology and lab verification remain blocked. |
| TC2 | IN PROGRESS — core foundation | Additive models, state machine, registry, version-aware native projection, cursor read API, domain-aware RBAC, event timeline, steps, redaction and v1 facade compatibility are implemented. Unit suite passes locally; migration rehearsal, restart/restore, rolling-version and lab failure-injection proof remain unrun. |
| TC3 | BLOCKED — adapter descriptors only | Host/local/R2 restore and trash adapters explicitly unavailable; no host mount, isolated backup fixture or authorized object-storage environment. Existing backup routes/native safeguards are untouched. |
| TC4 | BLOCKED — adapter descriptors only | Update/GitHub Actions adapters disabled; no authenticated webhook fixture, deploy journal mount or authorized lab node. |
| TC5 | BLOCKED — adapter descriptors only | Database/storage adapters disabled; no isolated Mongo/object-store fixtures. No DB mutation routes added. |
| TC6 | BLOCKED — adapter descriptors only | Docker/VPS/Nginx adapters disabled; no authorized lab nodes. |
| TC7 | BLOCKED — adapter descriptors only | Repair/security adapters disabled; no isolated native run/approval fixtures. |
| TC8 | PARTIAL — native projections only | CoreJob and CronRun observational projections plus existing SystemTask wrapper integration. Other application adapters disabled. |
| TC9 | PARTIAL — V2 UI/API foundation | Scoped list/filter/pagination, detail/timeline/steps/relations, safe archive, read-only coverage/stuck/analytics/lock insights, diagnostics JSON/ZIP and realtime delta UI/API are wired into System Tasks. EX01 header monitor is now wired into the Admin navbar. Dialog labeling/focus and pressed/controls states are improved; mobile/accessibility review and database-backed browser evidence remain incomplete. |
| TC10 | BLOCKED — journal foundation only | Optional HMAC append journal is fail-closed and reports operator assertion; actual external-volume separation, restart/DB-restore replay and runbook cannot be verified here. |
| TC11 | IN PROGRESS — baseline controls | Scoped authorization, redaction, bounded pagination, safe actions and read-only locks implemented. Role matrix, 100k load, multi-node, performance/security scans not run. |
| TC12 | PARTIAL — monitor, settings, and preview-only notification foundation | EX01 header monitor uses scoped summary/list APIs and the shared reference-counted realtime client. The permission-gated Settings panel saves only allow-listed retention/cooldown defaults; stored values are normalized, task protections stay on, and notifications plus auto-purge remain forced off. A gated preview endpoint returns fixed placeholder data only (`previewOnly`, `sent: false`, no provider and no receipt); it does not read task data. Provider-backed delivery, retention enforcement, backfill, and purge remain disabled. Browser acceptance is blocked by the missing disposable DB/browser environment. |
| TC13 | PARTIAL — bounded read-only holder/lease inspector | Relation graph validation, task detail/timeline/steps/relations and bounded lock/job lease observations are available. The inspector shows holder, native status, lease state/expiry, node and last slot for available OperationLock/CoreJob rows; it reports waiter telemetry unavailable instead of inferring it. Other native lock adapters and force-unlock remain absent. |
| TC14 | PARTIAL — static manifest/detector UI and fixtures | 110-entry static coverage manifest, coverage summary/detail UI and read-only stuck detector exist. Unit fixtures now cover committed/staged/untracked changed-entry detection and ensure a slow task with fresh heartbeats is not reported stuck. Runtime call-graph/CI acceptance and production detector accuracy remain unverified. No automatic action. |
| TC15 | PARTIAL — bounded read-only functions/UI and ZIP export | Analytics summary has scoped count/duration fixtures. Diagnostics ZIP contains only re-sanitized projection JSON plus a fixed README, with 512 KiB JSON and 768 KiB ZIP caps; it is generated in memory on each authorized request, audited before send, and returned no-store with `Expires: 0`. There is no server-side artifact to expire; downloaded copies are recipient-managed. Full load/accuracy and database-backed browser/export evidence remain incomplete. |
| TC16 | BLOCKED — full acceptance incomplete; gated release authorized | User explicitly authorized PR merge and the existing gated production deployment pipeline. PR #471 may proceed only through exact-head Fast CI, selected feature suites, and VPS3 lab gates; post-merge main CI and exact-SHA VPS3 validation must also pass before production deploy. No gates may be bypassed and unrun acceptance remains unpassed. |

## AC ledger

- `AC01`: PARTIAL — exactly 110 IDs and 1,479 source references are statically inventoried; 127 resolved checkout paths exist and one `deploy.sh` ref remains unresolved across UP01–UP11. This is not call-graph/runtime proof.
- `AC02–AC14`: NOT RUN. Limited core/projector and redaction unit tests are added; native integration and lab behavior unverified.
- `AC15–AC16`: NOT RUN. No 100k dataset or baseline/performance report.
- `AC17`: NOT RUN. Mobile/browser acceptance not run.
- `AC18`: PARTIAL — legacy endpoint/facade kept and additive migration added; migration rerun/rollback binary tests not run.
- `AC19–AC20`: NOT RUN. No CI URL or isolated lab evidence.
- `AC21–AC35`: NOT RUN except implementation foundations noted above; do not interpret source presence as acceptance.

## Evidence in this branch

- `config/task-coverage.json` — static TC1 coverage inventory.
- `docs/unified-task-center/architecture.md` — architecture, safety and trust-boundary notes.
- `scripts/task-coverage-check.js`, `scripts/task-reconcile-check.js`, `scripts/task-journal-verify.js` — static/dry-run diagnostic tools; coverage changed-entry collection is tested against committed, staged, and untracked fixture files.
- `services/tasks/diagnosticsArchive.js` — bounded in-memory sanitized ZIP export; no persistent archive storage or cacheable download URL.
- Current branch: `arena/f8358afc-myapp`, based on `cad334cea80de240ed7d282de6d6ed32316f1b03`; implementation and documentation commits are pushed and PR #471 is open. Only exact-head checks count for merge. Required PR suites and VPS3 validation must complete successfully; earlier-head runs are stale.

## Local validation snapshot — 2026-11-26 UTC

- `npm run test:unit` — **1916 tests: 1853 passed, 63 skipped, 0 failed**. Coverage includes ZIP readback/sanitization/size caps, source-path baseline pinning, staged/unstaged/untracked coverage fixtures, and slow-but-heartbeating task exclusion.
- `npm run test:e2e` — **2/2 passed**. `npm run format:check`, `npm run check:static` (locale parity: **7570 keys**), `npm run check:deploy`, `npm run release:hygiene`, JSON parsing, changed-file JavaScript syntax checks and `git diff --check` — passed. After revising the Task Center user guide in both locales, `npm run check:static` and targeted Admin-guide/i18n/Task-Center UI tests passed (**19/19**); acceptance remains blocked where runtime fixtures are missing.
- `npm run task:coverage-check` and `npm run task:coverage-check:changed` — passed; 110/110 static inventory entries (13 missing, 83 partial, 14 blocked), 127 resolved paths present, 1,479 references audited, one absent `deploy.sh` reference affecting UP01–UP11, and no unaccounted or missing-resolved paths. `auditCompleteness: partial-static-only`, `runtimeVerified: false`, no changed-entry gaps. The changed-file check includes committed, staged, unstaged, and untracked files and has a temporary Git-fixture test.
- `npm run task:reconcile-check` remained configuration-only, with `actionTaken: false`; journal is not configured and its external-volume trust boundary is unverified.
- `test/browser/ui3-system-tasks.browser.test.js` and `test/browser/ui3-tasks.browser.test.js` — **2 skipped, 0 failed** because `MONGO_URI` and `UI3_TASKS_MONGO_URI` were not provided. No local MongoDB executable/listener was found, so browser/database, migration, restart and DB-restore rehearsal are not validated.
- `npm run test:integration` — **145 tests: 6 passed, 11 failed, 128 skipped**. The failures came from integration fixtures asserting that dedicated disposable Mongo URIs were present; actual URIs were empty. This is blocked fixture setup, not a passing integration result. No DB-backed acceptance can be claimed.
- Local test results do not satisfy the exact-head AC lab/CI gates. The user explicitly authorized PR merge and the repository's existing production deployment pipeline, constrained to all required exact-head and post-merge CI/lab gates. No local deployment action was taken; do not bypass gates or claim incomplete acceptance as passed.

## Blocking inputs for full TC3–TC16 acceptance

1. A designated isolated lab DB matching the target Mongo topology and test database URI.
2. The host control volume/journal mount mapping and operator confirmation that it is outside DB restore/deploy rollback scope; no secret material is needed in chat.
3. Authorized fixture/isolated resources for backup Local/R2, GitHub webhook/Actions, Docker/VPS, database restore/import, storage and native repair/security operations.
4. Full test/CI environment, browser account/role fixtures, and multi-node test topology.
5. The user explicitly authorized the existing gated production pipeline after PR merge. Require exact-head Fast CI, all selected feature suites, and PR VPS3 validation; after merge require successful main CI and the full exact-SHA VPS3 release lab before `deploy.yml` may deploy. If any required job is failed, skipped, missing, stale, or on a different SHA, stop; do not manually merge or deploy around the gate. This authorization does not make any remaining TC/AC acceptance pass.
