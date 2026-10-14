# N5 — Public, account Profile and standalone Personal Profile

Issue [#45](https://github.com/isbase64/myapp/issues/45), 2026-10-14. Branch `codex/navigation-n5`, based on tested N3 `a53e14e6d8dc1eefa6e0419458f9c39b6e075bc8`; depends on [PR #52](https://github.com/isbase64/myapp/pull/52), still unmerged. N4 [PR #53](https://github.com/isbase64/myapp/pull/53) is a separate sibling phase and is not included here. Main/runtime remain N2 `728362d`.

Read N1 inventory, Issues #40/#41/#43, ROADMAP, NAVIGATION_N1_N8 and GLOBAL_AJAX_NAVIGATION before editing. N5 does not alter CSP production configuration, auth/CSRF/owner grants, SEO service, payment or publication protocol. VPS2 was offline; validation uses loopback-only isolated Mongo/browser containers on VPS1, without production databases or writable production volumes.

## Baseline and implementation

N1/N2 distinguish shells and actual scope. The standalone addon already returns full documents through host.view.document; it has no Metronic content target. Core Public/custom pages and account Profile already have eligible N2 fragments. N3 provides the common router, strict contract checks and history.

Account Profile tabs previously prevented normal anchor navigation, fetched a separate JSON section API and pushed their own history. They now use their existing SSR URLs as ordinary anchors consumed by N3. The server renders the selected tab and force-password security restrictions; the name draft guard and security identity reloads remain. The old profile-content mini-router is removed; legacy section API endpoints remain available.

Activity cleanup joins the N3 page lifecycle, aborts owned reads and releases socket handlers. Recovery-download timers/object URLs and Home reveal observers are disposed on managed departure. Security writes and cookie-changing reloads remain unchanged.

Personal Profile 1.0.4 declares `app-layout=standalone`, its server-derived CSP scope and `app-navigation-mode=native`. It loads a small standalone-navigation adapter instead of the full core scripts.js. The adapter exposes App.navigate/loadPage as **native-only** helpers, validates HTTP(S) URLs, honors replace, reads the shared theme preference and provides the existing Metronic page-loader feedback on explicitly marked page links. It does not fetch fragments, hydrate remote scripts, push history or replace a different shell. Ordinary anchors preserve browser behavior; pageshow clears departure feedback on Back/Forward.

The public/preview template uses editable core vi/en translations for interface labels; profile-authored content stays unchanged. App/Profile/Login links provide real transitions without importing a Protected toolbar into the public shell. Existing addon CSS, avatar, YouTube policy, preview noindex and public SEO transport remain.

## Route matrix

| Source → destination | Actual contract / scope | Navigation | Reason |
| --- | --- | --- | --- |
| Core / ↔ /p/:public-slug | Metronic appearance → appearance, v1 fragments | AJAX | Shared shell and compatible scope; source core-home applies only when no addon owns / |
| /p/:slug ↔ another compatible published page | Metronic appearance | AJAX | N3 handles normal/dynamic anchors, query/hash and history |
| /profile ↔ /profile?tab=security,notifications,activity | Metronic profile → profile | AJAX | Ordinary tab anchors and server-selected tab, common N3 contract/lifecycle |
| /app ↔ /profile | Metronic protected ↔ profile | Native | New document must apply its CSP/appearance resources |
| Core Public ↔ /profile or /app | appearance ↔ profile/protected | Native | Scope mismatch; guest retains login redirect |
| Standalone / ↔ /app or /profile | standalone appearance ↔ Metronic protected/profile | Native | Different shell and/or CSP; no cross-layout DOM mount |
| /share/personal-profile/:slug ↔ other standalone page | standalone appearance, full document | Native | Current addon has no fragment target/contract, even with equal CSP |
| /api/addons/personal-profile/preview → editor | standalone protected → Metronic appearance | Native | Private API-prefix document, owner/auth guard and preview noindex preserved |
| /addons/personal-profile ↔ compatible appearance pages | Metronic appearance | AJAX when contract succeeds | Existing N2/N3 behavior, including addon grants/paid access |
| Auth/OAuth/change-language/download/static/API | Existing native/resource transports | Native | No new enrollment, cookie/identity/security behavior remains |

Equal scope alone does not mean equal shell or valid fragments. Installing Personal Profile changes / from core Metronic home to the standalone document; both states are tested separately. No claim that every internal URL becomes AJAX.

## Validation and evidence

- Targeted unit tests exercise the real native-only adapter: unsafe programmatic URLs, resources, hash, replace, canceled/modifier anchors, storage-blocked/System theme and avoiding override/duplicate registration. Existing Profile, Personal Profile and N3 units remain.
- Real sessions/installed addon HTTP regression: 77 requests across vi/en, guest/admin/user, fragments vs documents, published pages, owner preview, guards, SEO headers, download/API/CSRF, forced-password and expired session. Personal Profile Mongo tests retain publication/version/owner/conflict/homepage checks.
- Real-server Chromium test: 320/390 × vi/en × light/dark; core Public compatible AJAX and history before installation, then installed standalone guest/authenticated transitions, Profile tabs/draft/activity listener counts, private-page login, CSP violations, theme, overflow and preview metadata.
- Screenshots: [320px](navigation-n5/320-en-dark-profile.png), [390px](navigation-n5/390-en-dark-profile.png), isolated fixture accounts only. Physical Android and hardware safe-area certification belong to N8.
- Final exact-head local/GitHub Fast CI and browser outcomes/run links are recorded in the PR. No Full CI. A missing test-cleanup method and click-before-paint in the initial browser fixture were corrected without dropping assertions.

## Release and rollback

No production install, migration, merge or deployment in N5. The checked-in addon example is version 1.0.4; installed immutable packages do not change just because source changes. A future approved rollout must include the matching core bootstrap asset and use the existing inspected addon-upgrade process, preserving user data and publication state. Do not overwrite installed package files manually.

Before merge, close the N5 PR. After an approved future release, revert N5 while retaining N3 and restore the previous immutable addon package through the supported upgrade/rollback workflow. Run targeted tests/Fast CI and normal approved health/readiness checks. No profile data, published documents, sessions or secrets need to be deleted. Cross-layout optimization/onboarding remains N6/N7; final staging/production acceptance remains N8.
