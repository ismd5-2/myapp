# N8 — Navigation acceptance, canary and rollback

> **Cập nhật 16/10/2026:** N8 đã merge/deploy qua PR #57 ngày 15/10. Nội dung dưới giữ snapshot baseline/candidate có ngày riêng; xem [Báo cáo nghiệm thu 16/10/2026](NAVIGATION_FINAL_ACCEPTANCE_20261016.md) cho nghiệm thu lại web và trạng thái triển khai mới. Android thật chưa được chứng nhận, theo dõi riêng theo định hướng ứng dụng native.

Issue [#48](https://github.com/isbase64/myapp/issues/48), Epic [#40](https://github.com/isbase64/myapp/issues/40). Branch codex/navigation-n8. Baseline main and deployed core: 700a635f551759fedb82101c556a1eb02ed7055f (N7). N8 adds diagnostics, regression coverage, handover and a narrow Metronic refresh compatibility fix. It does not replace the router, security policy, financial workflows, vendor assets or installed addons. At the time of this historical snapshot the candidate fix was not yet deployed; PR #57 later shipped it at 2c7a2b8. The production observations in this snapshot describe the N7 baseline.

## Dependencies and environment

| Phase | Merged PR | Merge SHA | Evidence |
| --- | --- | --- | --- |
| N1 | #50 | 1aac50110296954b6325360ec62d2966fe7721f8 | route inventory, 414 registrations, 46 example manifests; PR test/CI/runtime links |
| N2 | #51 | 728362d7302048d7f5e8452dedb1ab3915d7d393 | fragment contract, real-session/installed-addon HTTP probes; PR CI/deploy |
| N3 | #52 | a92c91bd92941f756baef9eee3844e8ea0828065 | real CSP, history, focus, races and lifecycle |
| N4 | #53 | d616419bad231cbab94891e93f52ea740822cf15 | Admin/user matrix, financial regression, drafts and grants |
| N5 | #54 | 19829bc0a58f52096fd14b003f02e28895e61a4b | public/profile, installed standalone, owner/SEO/history |
| N6 | #55 | 9595e0cf0391714fb3dd9c317e764bb160d7cdf2 | independent new addon, registry/revocation and resource cleanup |
| N7 | #56 | 700a635f551759fedb82101c556a1eb02ed7055f | 64 scope/shell pairs, faults/PWA; main CI 38607597171 and deploy 38607655503 PASS |

PRs and issues are linked in Epic #40. N1/N2 issue metadata was reconciled in N8 after checking their existing merge/CI/deployment evidence; their work was not reimplemented.

VPS2 (quangit) is offline. The permitted isolated alternative runs on VPS1: separate worktree, disposable app_ci_* Mongo, bounded containers (Mongo 512 MiB, Node/Chromium 640 MiB, one CPU each), no published test ports and no production DB/volume. Jobs run serially. Two unused older dangling build images were removed to recover disk; active images, the previous image and all production volumes were retained. VPS3 availability is not Android-device acceptance.

## Coverage matrix

| Area / route pair | Expected transport | Executable evidence |
| --- | --- | --- |
| Protected /app ↔ /wallet, /wallet/deposits, /shop?tab=cart/orders, /affiliate | AJAX, same document/chrome/socket | protected-navigation-n4.browser.test.js; N8 repeated-navigation test |
| Admin users/analytics/site/seo/core/health/mobileApp/addons | AJAX; server grants remain authoritative | N4 browser; delegated reader/revoked session cases |
| /profile and security/notifications/activity tabs | AJAX inside profile scope | navigation-n5.browser.test.js |
| Public/appearance Metronic ↔ authorized addon wrappers | AJAX when N2 contract matches | N5/N6/N7 browser suites |
| Protected ↔ Profile ↔ Appearance | native document across scopes | N7 16 directed pairs × four configurations |
| Metronic ↔ Personal Profile standalone (home/share/private preview) | native document across layouts | N5 installed-addon and N7 matrix |
| Guest/expired/forced-password/reader/owner/CSRF/401/403/404/maintenance | native error/auth as appropriate; never hydrate a denial | page-navigation-mongo.test.js and navigation unit/browser suites |
| OAuth/logout/API/download/external/modifier/hash-only links | existing native/resource behavior | N2 HTTP, N3 actual-CSP/browser and route-policy tests |
| Rapid/concurrent/slow/error/redirect/script failure | latest navigation wins; bounded loader; safe native fallback | N3/N7; Reload/Wait, scope spoof and executable marker rejection |
| Mobile footer, language/theme, keyboard/reduced motion | 4 tabs user / 5 admin; no overflow | N4: 320/390/1280 × vi/en × light/dark × user/admin; N3/N5/N7 complementary cases |
| Active service worker/offline/Retry/private cache exclusion | network-only private pages; offline document only | N7 actual worker target + page offline, not a mocked offline flag |
| Repeated navigation resources | same shell/socket, warmed resource budget | navigation-n8.browser.test.js, 120 navigation operations |
| Production guest routes and asset freshness | correct release SHA/content hashes/auth/CSP | scripts/navigation-smoke.js; public-browser-smoke.cjs |
| Rollback boundary | retained fixture session/data across current → N2 → current artifacts | rollback-drill.cjs and existing migration rollback gate tests |

The inventory enumerates route registrations; it is not a claim that every route has a browser test. Pair tests represent the four security/shell groups; business route cases above complement them. OAuth provider authentication, real payment/provider actions and every third-party addon are not replayed in QA.

## Finding and targeted correction

The first N8 resource run found eight additional body click delegates per four-route cycle: Metronic 8.2.1 KTApp.init registers the card-remove delegate unconditionally, and core called KTApp both through KTComponents.init and directly. Core now omits only that already-bootstrapped delegate registration during synchronous component refresh, keeps all per-element plugin initialization, restores KTUtil.on in finally and avoids the redundant second KTApp initialization. Vendor bundles are unchanged. The real-browser regression checks global window/document/body delegate counts and a new-card confirmation/cancellation exactly once after repeated navigation; unit coverage verifies vendor API restoration even when initialization throws.

The remaining diagnostic DOM growth came from ElementHandles returned by the test waitForSelector calls; the harness now disposes them before GC. An investigated Bootstrap cleanup was removed because measurements did not justify it. No broad component teardown is shipped, and resource limits were not relaxed.

## Repeated-navigation budget

The N8 browser test performs ten four-route cycles in each of three configurations: 320px vi/light user, 390px en/dark user, 1280px en/light admin. Two cycles warm the app; nine post-cycle GC samples include the second cycle as baseline. Every operation checks document identity, shell/socket identity, URL, loader completion and overflow.

At the same /app checkpoint, all socket event names/listener counts and window/document/body event-type counts must exactly match the warmed baseline. Post-GC documents may grow by at most 2, nodes 1500, DOM handlers 64 and JS heap 16 MiB. Evidence contains every sample and deltas. These are bounded smoke budgets over 120 operations, not proof that every browser/addon is leak-free or an unlimited endurance test. No production GC or memory instrumentation is used.

## Canary, cache and monitoring

Run from the matching checkout; set VERIFIED_RUNTIME_SHA to the exact approved full 40-hex runtime SHA. Baseline evidence was collected against 700a635 before the candidate compatibility fix. A candidate/deployed asset mismatch must fail rather than certify undeployed source:

```bash
node scripts/navigation-smoke.js https://quangit.pro "$VERIFIED_RUNTIME_SHA"
CHROME_PATH=/usr/bin/chromium node docs/navigation-n8/public-browser-smoke.cjs https://quangit.pro
```

The first command uses guest GETs only, refuses redirected asset responses, and fails for wrong health/readiness SHA, non-ready app, stale router/standalone/CSS/SW hashes, unbounded/immutable cache or broken guest guards. Unit tests exercise failed certification, including a redirect that must never be followed. It prints no cookies/tokens/body/user data.

The public browser canary visits home, login and guest /app redirect at 320/390/1280 × vi/en × light/dark. It checks homepage visible content/overflow, core login language/theme/overflow, JS errors and CSP; homepage language/theme attributes are recorded as observations because the installed package is older. Non-GET/HEAD browser requests are blocked; no login or form is submitted. Normal server access logs/analytics for guest GET traffic can still occur.

The protected Metronic container versions core asset URLs with the first 12 release SHA characters. The separate production login shell currently uses an unversioned core script URL: the canary records bounded-unversioned status, verifies its actual bytes/cache bound, and rejects any non-null wrong revision. This is not a promise of immediate invalidation of an already-fresh auth-page cache. Production proxy currently serves core JS/CSS with max-age=60; the Express default is 300 seconds. SW is no-cache/no-store. The probe enforces a maximum 300-second asset lifetime and verifies bytes with a cache-bypassing request. This does not invalidate an already-open tab or certify instantaneous replacement of an existing fresh browser cache. After deployment wait/revalidate a client, compare asset hashes and test Back/Forward/offline/Retry. The SW remains network-only for account/API/AJAX; never purge users' storage, login state or private data as a cache workaround.

Production homepage at the N7 baseline returns appearance HTML, canonical Link, no layout header and no standalone-navigation.js reference. It is an older installed package, whose version is not inferred from public HTML. Its links remain native; availability of core 1.0.5 example assets does not mean that installed package was upgraded. Package update/rollback requires the supported addon workflow and explicit operational acceptance, not overwriting immutable installed files.

Use existing HTTP request/error logs, browser console/CSP diagnostics, health/readiness and deploy job results. No new telemetry endpoint, polling loop, secret collection or background automation is introduced. A failed canary stops acceptance; preserve the URL/status/request ID and exact source/runtime SHA, with personal data removed.

## Rollout and rollback

N1–N7 were already approved and deployed before N8. Baseline production health/readiness and route/asset checks are read-only; no test users, test configuration or publication changes are made in production. N8 has no schema/env/dependency change. The candidate compatibility fix requires exact-head review/CI and the approved release pipeline before production certification; baseline production PASS is not evidence that this fix is deployed.

For a new approved release: run isolated targeted tests and Fast CI, require exact-head GitHub success, merge via the existing pipeline, confirm main CI/deploy, then check runtime SHA, health/readiness and guest canary. Keep N8 open until the required final human/device acceptance.

The normal deployment workflow accepts only the verified current main SHA. Dispatching an older SHA is not a rollback procedure: deploy.yml exits without deploying if SHA differs from origin/main. For a navigation rollback prepare a reviewed revert/fix PR against current main, preserve unrelated changes, run targeted/Fast CI, then deploy its new verified main SHA. If all N3–N7 must be removed, reason through dependency order N7 → N6 → N5/N4 → N3 and resolve the resulting source/docs carefully. Do not reset production Git manually or bypass the pipeline.

deploy.sh already stops the failed app and checks the previous artifact's migration manifest against actual migration history before automatic recovery. Partial/failed/newer/drifted migration histories must block old-source startup. Existing unit/real-Mongo migration rollback tests verify these refusal paths. Do not downgrade data/schema to force a health check through.

The isolated drill verifies identical N2/current migration artifacts, starts current → N2 → current core code against one disposable DB, and checks health/SHA, three authenticated routes with the same session, retained user/marker and exact script bytes on every leg. It does not inject a production deployment failure, validate every business workflow after rollback, or downgrade an installed addon. Pair any installed Personal Profile downgrade with its retained package revision and matching core assets through supported controls.

## Final device acceptance and limits

Physical Android/PWA/TWA is pending until a real device with permission is available or the owner records acceptance. Desktop Chromium mobile viewport/Android user agent is not a TWA certificate. No adb/device bridge was available in this environment.

On the owner's Android: open/reopen the installed PWA/TWA; check home → account → wallet/cart → addons → Admin (if authorized), back/forward and deep link refresh; confirm footer 4/5 tabs, keyboard/safe-area, vi/en and light/dark; test slow-load Wait/Reload and offline/Retry; verify return from external/download/auth flows and correct runtime SHA. Record device/browser/APK version, time, route pairs and PASS/FAIL without sharing session cookies or private data.

Historical closure gate: Issue #48 and Epic #40 were kept open while physical-device acceptance was pending. The 2026-10-16 web acceptance records the updated scope and tracks the unperformed Android device gate separately; it does not certify a physical PWA/TWA. No Full CI was requested or run. Final command results, durations, SHA and CI/PR links are recorded in the N8 PR and machine-readable evidence in navigation-n8/.

Android native và gate thiết bị thật được theo dõi riêng tại [#81](https://github.com/isbase64/myapp/issues/81); chưa có chứng nhận Android/PWA/TWA thật.
