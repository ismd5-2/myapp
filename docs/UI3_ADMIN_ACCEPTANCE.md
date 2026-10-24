# UI3 Admin acceptance inventory — 25/10/2026

Repository: isrsa/myapp. Baseline checked against GitHub origin/main, VPS2 source and production: b64e53ab7d5e0935bda55acba9dcbdc88436201e. Production container RELEASE_SHA matches; HTTPS home and /api/system/ready return 200, Mongo primary/ping and Redis PONG verified before changes. PR #176 is already closed without merge; #205 supersedes it. Concurrent Android worktrees are left intact.

This inventory records source findings, not blanket acceptance. Admin remains first, User/Wallet/Shop/Affiliate integration second, installed Addons last.

| Admin area | Source evidence | Remaining acceptance |
| --- | --- | --- |
| Database Explorer metadata | database-explorer.js: independent database/collection remote cursor pagers | Full permission/filter/error matrix |
| Database Workbench / Advisor | database-workbench.js: query and index stats remote pagers | Query/index actions, performance grants, full matrix |
| Database Documents | database-documents.js: manual cursor + infiniteTable; deleted snapshots use explicit More | Next priority: consolidate paging, abort, selection and CRUD regression |
| Database Governance approvals/audit | UI3-26: one remote cursor owner for the active table, 10 rows, 80%, signal/abort/retry/destroy | Current increment; evidence below |
| Governance backup posture | Existing bounded summary of latest 15 backup entries; total supplied separately | Not complete backup history; keep existing scope explicit |
| Docker Inventory | admin-docker inventory remote pager; existing ui3-docker-inventory browser test | Re-run complete visual/ACL/error matrix |
| Docker operations/build history | Independent remote pagers and existing cursor services | Permissions, realtime and operation regression |
| Admin Operations / Outbox | admin-operations.js remote cursor pager, socket invalidation and cleanup | Full error/retry, reader and operation matrix |
| Cron / nested run history | admin/system.js remote pagers | Full matrix and realtime during paging |
| Backups / DR | Admin system and operations bounded summaries/actions | Inventory API and restore permissions need dedicated audit |
| Security Defense | security-defense.js renders quarantine/event snapshots; no remote pager | Classify retention/caps, then server paging where appropriate |
| SLO / Capacity | slo-capacity.js metric and cluster snapshot tables | Bounded metric exception and node-list scale need verification |
| SEO | admin/seo.js draft/config/history and diagnostic results | Classify bounded history/diagnostics, run SEO business regression |
| Other Admin tables | UI3_TABLE_INVENTORY.md is a static candidate scan | Inspect current routes individually; presence of helper is not browser proof |

## UI3-26 — Database Governance

Approvals and sanitized audit lists move to the shared pager. The adjacent Documents header controls now wrap at 320px after the new matrix exposed horizontal overflow. Existing offset-as-string cursor API, scope checks, two-person approval, recent-auth, CSRF, transactional restore/audit and retention remain unchanged. No mutation or fixture records are sent to production. Manual Refresh and successful actions keep their existing refresh behavior; no new realtime event is advertised.

Acceptance uses disposable MongoDB on loopback port 37049, separate from other sessions' port 27017 fixture. New browser test seeds 27 approvals and 27 audit records and checks both lists, cursor page 2, vi/en, light/dark, 320/390/1280, safe text, denial for ordinary users, transient failure/retry and stale-response abort on tab switch. Existing DB4 browser and real-Mongo integration are regression gates. Fast CI and GitHub checks must pass before merge; runtime SHA/readiness/HTTPS/Mongo/Redis must be checked after deployment.

## Work still open

No UI3 completion claim for the whole Admin, non-Admin integration or internal Addon tables. Re-inventory installed production Addons and their versions when their stage starts; historical count 18 is not a current assertion. Production authenticated visual acceptance is separate from isolated Chromium fixtures. No Full CI.

Local evidence: new Chromium matrix 12/12 combinations PASS (1 test, no skip), targeted governance/documents/UI3 unit tests 33/33 PASS. Logs on VPS2: /tmp/ui3-gov27-browser.log and /tmp/ui3-gov27-unit.log. DB4 regression and Fast CI results are recorded in the release PR.

DB4 Chromium plus isolated transaction regression: 2/2 PASS (/tmp/ui3-gov27-regression.log). Fast CI: 51/51 PASS, repeated after integrating concurrent Android PR #209 (main a0d2c62), /tmp/ui3-gov27-rebased-fastci.log. No web/runtime behavior from that concurrent change overlaps this increment. Final GitHub and deployment evidence belongs to the release PR.
