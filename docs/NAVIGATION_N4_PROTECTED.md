# N4 — Protected navigation

Issue [#44](https://github.com/isbase64/myapp/issues/44), 2026-10-14. Branch `codex/navigation-n4` depends on N3 [PR #52](https://github.com/isbase64/myapp/pull/52), head `a53e14e6d8dc1eefa6e0419458f9c39b6e075bc8`. Main/production remain N2 `728362d7302048d7f5e8452dedb1ab3915d7d393`. N4-only review: [N3…N4](https://github.com/isbase64/myapp/compare/codex/navigation-n3...codex/navigation-n4). No automatic merge/deployment; no Full CI.

## Baseline and changes

The N1 inventory, N2 server contract and N3 router already provide delegated anchors, fail-closed fragment negotiation, loader, history and cleanup. N4 reuses these implementations and the existing Metronic 8.2.1 assets. No new router, dependencies, database migration or backend permission/payment/CSRF changes.

- Admin tabs now use App.navigate and the common history handler. Core subtab buttons preserve `tab=core&coreTab=…`; Shop tabs preserve user `tab` or Admin `shopTab`. Mobile Cart links open `/shop?tab=cart`.
- Admin module-owned GET/HEAD reads are aborted on cleanup and reject stale results. Writes retain their existing unknown-result behavior. Lazy Website/Core/Defense helpers dispose late instances.
- Deposits registers page cleanup. Mobile Dashboard aborts departed reads and ignores stale completions before releasing its new request batch.
- App.watchFormDraft/addNavigationGuard protect opted-in current UI drafts during managed navigation. Website Basic/SMTP/templates/announcement/login methods, SEO, Mobile App, Wallet adjustment, deposit forms, Shop product editor and Affiliate policies opt in. Use the existing translated discard prompt and SweetAlert2.
- Save checkpoints acknowledge submitted values without clearing newer edits. Product and policy controls are locked during their writes. Affiliate policy forms keep the revision they displayed when a background update arrives.
- Guard state is memory-only and page-scoped. It neither persists form contents nor changes receipt, pending idempotency keys, ledger, commissions or reauthentication. It does not promise recovery after closing or refreshing the browser.

## Route and interaction matrix

| Area | Routes / state | Checks |
| --- | --- | --- |
| Mobile | /app | user/admin shell, internal links, shared dashboard reads, repeated departure/return |
| Wallet | /wallet | balance/history; adjustment regression, owner realtime, reader, lost response retry |
| Deposits | /wallet/deposits; /admin?tab=deposits | create/settings/review; cancel, replay, reader and XSS-safe instructions |
| Shop / Cart | /shop?tab=catalog,cart,orders; /admin?tab=commerce&shopTab=products,orders | query-selected tabs and history; purchase/refund/private delivery/unknown result regressions |
| Affiliate | /affiliate; /admin?tab=affiliate | policy forms, revision preservation, cancellation, approval and settlement regression |
| Admin | /admin?tab=analytics,users,site,seo,core,health,mobileApp,addons | module readiness, same-document shell, deep link, reload, Back/Forward, granted reader |
| Website | /admin?tab=site → Basic; /admin?tab=seo | unsaved form cancel/confirm without losing values |
| Dynamic / footer | dynamic Wallet query/hash anchor; Home footer | delegated navigation retains document and shell |
| Expired login | revoked isolated AuthSession → /wallet | native login redirect; no authenticated error fragment mounted |

The real-server Chromium N4 test loops user routes and Admin routes at **320/390/1280 × vi/en × light/dark**. It asserts document and shell identity, content mounting, horizontal overflow, theme, module readiness and page errors. Additional cases exercise actual tab clicks, history, draft dialog, query/hash, reader 403, repeated socket subscriptions and expired session. Existing financial browser suites exercise real forms and replica-set transactions separately.

Screenshots use isolated fixture accounts: [320](navigation-n4/320-vi-dark-site.png), [390](navigation-n4/390-vi-dark-site.png), [1280](navigation-n4/1280-vi-dark-site.png). These viewport checks do not certify a physical Android device or its hardware safe-area inset.

## Native exceptions

The protected layout/CSP boundary remains authoritative. Footer Addons `/addons/manage` is appearance scope; Profile is profile scope. Both use the N2/N3 native fallback. Standalone addon/profile customization and cross-scope optimization belong to N5–N7. Authentication, cookie/session identity changes, language reloads, checkout cart-identity mismatch, API, downloads, OAuth, setup, external targets and incompatible/error/document responses retain their native behavior. Admin Addons tab within /admin is protected and eligible for fragments.

## Verification and rollback

Run targeted units and the existing Admin/Wallet/Deposits/Commerce/Affiliate browser tests on disposable `app_ci*` databases; Chromium and Mongo replica set use bounded test containers. N4 matrix uses the existing test-only rate-limit reset between independent cases and a writable temporary backup directory; production limits are unchanged. The first local regression attempt had a missing backup-directory fixture and a premature Deposits assertion; rerun with the correct fixture passed.

Run Fast CI on the exact committed N4 head. GitHub PR checks also include inherited N3 changes until #52 merges; distinguish that cumulative comparison from the N4-only diff. Final run URLs/counts are recorded in the PR. Do not treat skipped tests as PASS.

Rollback before merge: close the N4 PR; runtime is unchanged. After an explicitly approved future release: revert the N4 commit while retaining N3, then run targeted tests/Fast CI and the normal approved deployment/health/readiness process. There is no data migration to undo. Do not erase financial pending/replay records or deploy N3 implicitly as part of this rollback.
