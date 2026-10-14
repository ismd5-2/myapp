# N7 — Safe transitions across shell and CSP

Issue [#47](https://github.com/isbase64/myapp/issues/47), PR [#56](https://github.com/isbase64/myapp/pull/56). Owner approved merging N3–N7 on 2026-10-15. Dependencies #52–#55 are integrated in order with merge commits; exact-head checks and final merge/runtime evidence are recorded in PR #56. No Full CI or automatic installed-package update. Earlier acceptance used main N2 728362d as its baseline.

## Decision and route pairs

Keep separate documents and CSP policies. No unified App Shell migration is proposed, so no architecture ADR/migration is introduced. Route names do not authorize hydration: the actual response must satisfy the N2 version/type/target/layout/scope contract.

| From → To | Protected Metronic (/app, /admin, /wallet, /shop) | Profile Metronic (/profile) | Appearance Metronic (/addons/manage, /addons/:id, Public pages) | Appearance standalone (Personal Profile /, /share/personal-profile/:slug) |
| --- | --- | --- | --- | --- |
| Protected Metronic | AJAX when contract valid | native | native | native |
| Profile Metronic | native | AJAX when contract valid | native | native |
| Appearance Metronic | native | native | AJAX when contract valid | native |
| Appearance standalone | native | native | native | native |

The private Personal Profile preview remains a standalone document served through an authorized API route; it always stays native even though its CSP is protected. API/resources, download/attachment, auth/OAuth/logout/change-language, short redirects and external URLs retain their existing transports. Same-document hashes remain browser scroll/history behavior.

Do not copy HTML or execute response scripts across CSP scopes or shell layouts. The active document scope/layout are captured once at bootstrap; later DOM meta edits cannot authorize another scope. No change to securityHeaders, nonce policy, permissions, session cookies, CSRF or service worker caching is made.

## Before / after

| Trigger | Before | N7 |
| --- | --- | --- |
| AJAX response requires native fallback | finally hid the loader while document navigation was still pending | selected full-page loader stays visible behind the old document until native departure |
| Explicit App.navigate(..., {native:true}) | bypassed page draft guards | same-origin page commands await existing N4/Profile guards; stale confirmations cannot navigate |
| Native anchor | browser transport, inconsistent departure feedback | browser still owns navigation/cancellation/modifiers/targets; safe page links gain departure feedback |
| Back/Forward restores a document | departure state could remain | pageshow resets native loading, keeping browser history ownership |
| Standalone example loader | spinner-only feedback | Personal Profile 1.0.5 follows Website → Basic Metronic/Skeleton, translated slow-loading actions |
| Unsafe programmatic URL | native path could receive non-HTTP or credential URLs | routeUrl rejects unsafe scheme/credential destinations before native assignment |

Same-shell AJAX keeps header/sidebar/mobile footer instances and Metronic state. Native transitions are still full reloads. The old document stays painted while navigation is pending; browser-owned network error pages and first paint of a new document are outside the departing page's control. This change does not promise zero white pixels or 100% AJAX across the domain.

## Loader, forms and accessibility

- Reuse existing Website → Basic loader selection and translated 12-second Reload/Wait actions. AJAX feedback remains scoped to content; native page feedback uses the selected full-page variant.
- Do not keep a loader over attachments, external URLs or API/resource actions. Do not intercept POST or replace provider/auth redirects with fragment requests.
- Keep actual native anchors with the browser; defer feedback until other click handlers have had a chance to cancel. Download/new-tab/modifier/contenteditable/Metronic toggle exclusions remain.
- Explicit same-origin native page commands use the existing guard registry and latest-confirmation generation. No receipt/idempotency/financial state is erased, replayed or rewritten.
- Native Back/Forward, focus and scroll remain browser-owned. AJAX retains the N3 heading/hash focus, history and scroll restoration within document limits.
- Browser smoke exercises keyboard activation, reduced motion, mobile Android user agent, vi/en, light/dark, and both loader choices. Chromium PWA/offline checks do not certify a physical Android TWA/APK; that device/release acceptance remains an N8 gate.

## Acceptance

The real-server test installs the independently trusted navigation sample and official Personal Profile against disposable Mongo. It tests 16 directed shell/scope pairs at each of vi/en × 390/1280, with both themes/loaders represented. It records actual AJAX/native outcomes, boot identity, persistent chrome, meta scope/layout, theme/language, viewport overflow and CSP violations.

Controlled faults cover wrong-scope HTML with an executable marker that must never mount, failed network, redirected response, and a held GET that produces the translated timeout/Wait action without duplicate requests. A MutationObserver captures the actual departure DOM before document replacement, asserting the full-page loader and rejecting forged DOM; native navigation remains owned by Chromium. Service worker bypass is used only for deterministic network-fault instrumentation; the separate offline test uses the real active worker.

PWA smoke verifies network-only account navigation falls back to the cached offline document and that no app/profile/wallet/API response was cached. Real guest redirects, regular-user 403 and expired sessions preserve guards. Existing N3 browser coverage verifies hash/focus/scroll/history/lifecycle/script failures, and N4/N5/N6 regressions cover protected forms and installed addons.

Commands/evidence: test/browser/navigation-n7.browser.test.js, navigation-n3.browser.test.js, protected-navigation-n4.browser.test.js, navigation-n5.browser.test.js, navigation-n6.browser.test.js; navigation and protected draft unit tests; cumulative Fast CI from main. Final PASS/FAIL, durations, exact head and GitHub CI links are recorded in the N7 PR. Tests use resource-limited containers, test keys/database and loopback only.

Verified on the N7 candidate: 24 targeted units PASS; 64/64 route pairs PASS (12 AJAX, 52 native), including both fault/PWA subtests. N3/N4/N5 browser and N2 real-installed-addon HTTP regressions PASS; N6 browser PASS (61.44s) after waiting for the loader to finish before real locator clicks. This test-only adjustment retains all cleanup, socket, permission/revocation and guard assertions. Evidence: [machine-readable matrix](navigation-n7/matrix.json) and [390px Vietnamese slow-network state](navigation-n7/390-vi-slow.png). GitHub exact-head Fast and credential-browser status are separate gates recorded in the PR.

## Rollout / rollback

Merge approved dependencies before N7. Deploy only through the approved pipeline on tested main; no automatic architecture deployment, migration or installed-package replacement.

The core native helper remains compatible with older installed Personal Profile packages; the additional loader variants require separately approving the 1.0.5 package upgrade after the matching core assets are deployed. Installed package code/digest stays immutable until an explicit addon update.

Revert the N7 feature commit to restore earlier loader/native behavior while retaining N4/N5/N6 dependencies. If the standalone 1.0.5 package was installed, use the addon manager's retained 1.0.4 revision together with the matching core rollback. Keep existing backup/data/owner/CSP policies. Never remove the scope validation to work around a loading issue.
