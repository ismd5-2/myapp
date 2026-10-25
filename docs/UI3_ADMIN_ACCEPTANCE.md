# UI3 Admin acceptance inventory — 25/10/2026

Repository: isrsa/myapp. Baseline checked against GitHub origin/main, VPS2 source and production: b64e53ab7d5e0935bda55acba9dcbdc88436201e. Production container RELEASE_SHA matches; HTTPS home and /api/system/ready return 200, Mongo primary/ping and Redis PONG verified before changes. PR #176 is already closed without merge; #205 supersedes it. Concurrent Android worktrees are left intact.

This inventory records source findings, not blanket acceptance. Admin remains first, User/Wallet/Shop/Affiliate integration second, installed Addons last.

| Admin area | Source evidence | Remaining acceptance |
| --- | --- | --- |
| Database Explorer metadata | UI3-28: metadata-before-collections, explicit URL scope, retry and immediate teardown | Fixture matrix recorded below; production visual sign-off separate |
| Database Workbench / Advisor | UI3-28: query/index-usage paging matrix plus existing DB3/DB5 regression | Fixture acceptance; production visual sign-off separate |
| Database Documents | UI3-27: documents/recoverable use remote cursor pagers, history abort + selection epoch | Isolated matrix and CRUD regression in UI3-27; production visual sign-off remains separate |
| Database Governance approvals/audit | UI3-26: one remote cursor owner for the active table, 10 rows, 80%, signal/abort/retry/destroy | Released via #210; fixture evidence below, production visual separate |
| Governance backup posture | Existing bounded summary of latest 15 backup entries; total supplied separately | Not complete backup history; keep existing scope explicit |
| Docker Inventory | UI3-29: single initial load, summary acknowledgement lifecycle, cursor filters | Fixture matrix below; production visual acceptance separate |
| Docker operations/build history | UI3-29: independent remote pagers, owner-scoped history and narrow heading | Fixture matrix plus D4 business regression; production visual separate |
| Admin Operations / Outbox | UI3-30 Outbox immediate teardown, detail cancellation and grant-aware menus | Outbox fixture evidence below; UI3-31 monitor/diagnostics fixture acceptance below; production visual separate |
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

## UI3-27 — Database Documents and deleted snapshots

Baseline GitHub/main and production 9fc58f5 confirmed before work. Both lists use App.ui.remoteTable cursor paging (10 items, 80%, signal, retry, destroy). Detail selection has an independent epoch/AbortController; stale history cannot append to a different record or a closed panel. Cleanup is returned immediately rather than waiting for the first page, so collection/page changes can abort pending loads. Existing backend, secret masking, read/write/delete grants, recent auth, EJSON IDs, CAS and transactional mutations are retained. Per-record history stays latest-20 bounded; explicit refresh remains, not realtime. Disposable loopback Mongo port 37029 only; no production fixture writes. Next Admin priority is Explorer/Workbench acceptance, including initial metadata requests with an explicit database in the URL. No Full CI.

UI3-27 local evidence: Chromium 12/12 vi/en × light/dark × 320/390/1280 combinations PASS, 27 document and 27 deleted-snapshot fixtures, page 2, retry, stale detail/deleted response rejection, cancellation on Admin tab teardown and read-only access (1 test, 0 skip). Existing DB2 browser and Mongo permission/CRUD/CAS/restore/audit rollback checks PASS (3 tests, 0 skip). Targeted units 37/37 and Fast CI 45/45 PASS. Logs /tmp/ui3-documents27-matrix-final.log, /tmp/ui3-documents27-final-browser-mongo.log (the earlier cross-page harness was corrected to use the real Admin tab teardown), /tmp/ui3-documents27-unit.log and /tmp/ui3-documents27-fastci.log.

Existing owner-run Full CI 40126915754 on baseline 9fc58f5 failed in Affiliate browser, Docker D4 browser and two Android UI3 browser fixture-URI assertions (27017 vs 27018). These files and business modules are unchanged here; this increment does not certify overall Full CI or release evidence, and does not dispatch it. Failures remain tracked separately from the Documents fixture acceptance.

## UI3-28 — Explorer initialization and Workbench acceptance

Baseline GitHub/main and production 3464b2b confirmed. Explicit database URLs previously allowed a collection request with an uninitialized query scope, followed by a duplicate reload. Collections now initialize once after the first valid metadata response, including Retry after a failed metadata page. Explorer returns teardown immediately so an in-flight initial metadata request can be aborted; late metadata cannot trigger a collection request after departure. Existing endpoints, limits (collections 20, query/index usage 10), permissions, masking and mutation logic remain unchanged. The desktop Workbench regression activates its real query handler directly to avoid pointer hit-testing races when Documents above it auto-appends during scroll. No physical-device click certification.

Acceptance uses dedicated Mongo port 37039 for Explorer/DB3 and 37059 for DB5, separate from the other session fixture on 27017. Chromium matrix covers vi/en, light/dark, 320/390/1280, 27 collections and records, 14 index entries, explicit URL scope, metadata error/retry, query/usage next pages, metadata-reader isolation and initial-request teardown. Existing DB3 query/aggregation/index CRUD/audit and DB5 planner/index-usage regression are separate gates. Lists retain explicit refresh behavior; no new realtime event. Next Admin priority: Docker Inventory/operations acceptance. No Full CI.

The baseline four browser failures mentioned under UI3-27 were addressed separately in merged PR #219 at 3464b2b. This is a source repair fact, not a claim that Full CI has passed on every newer commit.

UI3-28 local evidence: the final Explorer/Workbench Chromium matrix and existing DB3 browser + isolated transaction/index regression PASS 3/3, no skip (/tmp/ui3-explorer28-final-browser-mongo.log). Matrix covers all 12 language/theme/viewport combinations, valid initialized scopes, server pages, Retry and initial-request abort/late-response rejection. Related Explorer/Workbench/Advisor/UI3 units PASS 39/39 (/tmp/ui3-explorer28-unit.log). DB5 Chromium + real-Mongo planner/index-usage regression PASS 2/2, no skip (/tmp/ui3-explorer28-advisor-regression.log); local Fast CI PASS 45/45 (/tmp/ui3-explorer28-fastci.log). Final GitHub/runtime evidence is recorded in the release PR.

## UI3-29 — Docker inventory and history lifecycle · 2026-10-25

Baseline main/VPS2/production 1b159d3 verified. Remove duplicate initial inventory reload; unchanged watch acknowledgements update summary without resetting the pager, and transient watch busy no longer marks a healthy host offline. Operation history heading wraps on narrow screens. All three existing cursor owners, APIs, owner-scoped history, grants and mutation safeguards remain intact. Dedicated Mongo fixture port 37069 and Chromium vi/en × light/dark × 320/390/1280, related Docker regressions and Fast CI are release gates; final evidence recorded in release PR. Next Admin priority: Admin Operations / Outbox. Production authenticated visual acceptance remains separate. No Full CI.


UI3-29 ACL boundary: preserve the current outer core route system.read gate plus docker.read for delegated inventory readers; websocket inventory and operation/build services retain strict admin-role checks. A docker.read-only delegated fixture returned403 before the test was aligned with these existing gates. No ACL widening is included in this increment. Authenticated production visual acceptance remains open.

UI3-29 local evidence: final Chromium fixture matrix PASS12/12 combinations (1 test, 0skip), including three server cursors, filters/search,503/Retry on all three pagers, real Socket.IO invalidation delivery, summary-only subscription, busy acknowledgement, three pending signals aborted and late results rejected. Owner history excludes foreign rows; delegated reader HTTP200/history403 and ordinary user403 preserved. Log: /tmp/ui3-docker29-accepted-matrix.log. Existing D4 Chromium business regression PASS1/1 (vi1280/light + en390/dark, /tmp/ui3-docker29-final-browser.log; that earlier combined run exposed the reader fixture missing its existing system.read grant, corrected in the final matrix). Related Docker/UI3 units PASS71/71,0skip (/tmp/ui3-docker29-unit.log). Mobile screenshot review led to min-width history columns with table-local horizontal scrolling, not compressed words. Final FastCI/GitHub/runtime evidence belongs to release PR.

## UI3-30 — Outbox paging/detail lifecycle · 2026-10-25

Baseline GitHub/main, VPS2 and production7c6b66b verified; no active UI3 PR/deploy. Outbox returns cleanup before the initial page resolves and cancels old detail requests on selection, modal close and teardown. Reader actions reflect email.write without changing server ACL. Existing remoteTable cursor10/80%, permission-scoped email:outbox/reconnect refresh, encrypted payload handling and backend delivery/lease/audit rules stay intact. Acceptance uses dedicated Mongo37079 and local SMTP transport fixture only; no production messages/data. Next Admin: Operations diagnostics/monitor acceptance, then Cron/Backups. No FullCI; authenticated production visual acceptance remains separate.


UI3-30 detail transitions: selecting another message while the previous modal is closing waits for hidden.bs.modal and checks the current detail generation before reopening. Teardown waits for Bootstrap transition events before disposing the instance/removing its DOM. Empty lists have a translated placeholder. The fixture activates real menu handlers directly and waits for Bootstrap transition readiness; it is not physical-device hit-testing certification.

UI3-30 final local evidence: Chromium full12/12 vi/en ×light/dark ×320/390/1280 PASS (1test,0skip; /tmp/ui3-outbox30-complete-matrix.log),27 encrypted fixture messages, cursor80%,503/Retry, real permission-scoped Socket.IO invalidation, XSS text-only details, stale detail rejection, abort on selection/close/departure, close/reopen transition and initial-load teardown. Actual UI handlers exercise cancel/delete confirmation refusal and success, retry and one send through a local mocked SMTP transport; Mongo status/payload erasure and reader/outsider API denial with valid CSRF checked. Empty UI checked. Related Outbox/Audit browser regression PASS1/1 (/tmp/ui3-outbox30-final-browser.log; its old action harness race is superseded by the final full-matrix result). Targeted email/UI3/guide units47/47 PASS,0skip (/tmp/ui3-outbox30-unit-final.log); guide checker16System+20Advanced PASS. Fixture screenshots reviewed at320/1280. Earlier failures included Bootstrap transition/reload timing in the harness and exposed the modal-close/reopen issue fixed here; no failures hidden as skips. Final FastCI/GitHub/runtime evidence is recorded in release PR.

## UI3-31 — Operations monitor/diagnostics lifecycle · 2026-10-25

Baseline main/VPS2/production7548013 verified, no overlapping UI3 PR/deploy. Operations returns teardown immediately; snapshot Retry/reconnect, read cancellation, socket-before-HTTP ordering and grant-aware controls retain existing APIs/settings/audit. Monitor is one latest snapshot; Preflight is a fixed set of environment/storage/Mongo/setup/updater/SMTP checks, not growing history, so no fake cursor/infinite pager is introduced. Isolated Mongo37089 and controlled health/backup probes only. Production authenticated visual acceptance remains separate. Next Admin: Cron/Backups. No FullCI. Production storage963MB at baseline requires the existing deploy storage gate; no global manual prune/volume deletion.


UI3-31 local evidence: full Chromium12/12 vi/en ×light/dark ×320/390/1280 PASS (1test,0skip; /tmp/ui3-monitor31-browser.log), actual Mongo settings save and diagnostic attachment API, reader/outsider HTTP ACL with valid CSRF, fixed Preflight check count, text-safe socket rendering, preserving edited thresholds,503/Retry, socket-newer-than-HTTP ordering, pending monitor/preflight abort and initial-load teardown/late-result rejection. Health disk/memory and backup probes are controlled fixtures; certificate stays localhost HTTP development mode, not live production certificate acceptance. No production writes/test alerts. Snapshot/preflight are bounded exceptions, not server-pagination claims. Targeted health/Outbox/UI3/guide/i18n regression and FastCI results follow in release PR.

Capacity recovery before merge: production baseline free963MB. Verified unused UI3-28 build artifact image8a5edee… with RELEASE_SHA943dff1 and no referencing container. Removed only that replaced UI3-owned image and its six exact-ID BuildKit records (r5oovzeb1ieav9swvl1ytq786,wvixmb0ohibd8c4jwy7gsgiym,0wv6599oemmdowtvokmxzfduh,69lp1rhrxeqmvxrfgnk8u8jd6,hw4162390esf7517nv6mrnjbb,yv6fh7z4h6gresfy5p2l3pzjr). Read-only filter selection was validated before pruning; no global prune/volume deletion. Free space2.4GB, current7548013 healthy and previous rollback7c6b66b retained. Keep the existing deploy storage gate.
