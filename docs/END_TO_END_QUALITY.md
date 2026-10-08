# R5 — End-to-End Quality & Browser Security

Policy update 2026-10-09: Full CI is owner-requested only. R5 Full CI below is historical acceptance under the previous policy; no automatic PR/label/schedule regression run remains.

Core 1.45.0, 2026-10-08. Reuse the existing browser/integration suite; no second test app, queue, storage system or polling loop. The matrix is prioritized scenario coverage, not every combination of every feature/browser/device/provider.

## Acceptance matrix

| Journey | Executable evidence | Boundary checked |
| --- | --- | --- |
| Login / register / email verification / forgot / reset | `test/browser/r5-user-journeys.test.js`; `test/integration/core-auth-delivery-mongo.test.js` | Real browser forms, database state, normalized 401/403/400, single-use token, mobile verification/reset; mail delivery doubled, no real email |
| 2FA / passkey / approval | `test/browser/passkeys.test.js`, `test/browser/login-methods.test.js`; `test/integration/login-security-mongo.test.js`, `test/integration/passkeys-mongo.test.js` | Browser virtual authenticator, challenge/redirect/remember, server authorization; provider doubles are not live OAuth |
| Profile / activity / session replacement | `test/browser/r5-user-journeys.test.js`; `test/integration/session-policy-mongo.test.js`, `test/integration/core-access-mongo.test.js` | Cancel keeps unsaved name, AJAX security tabs under strict CSP, three activity-tab cycles remove listeners, one reconnect resync, separate contexts/account names, old browser returns to login |
| Admin grants / deep links | `test/browser/admin-modularization.test.js`, `test/browser/credentials.test.js`; R5 browser | Delegated readers, navigation, 403 envelope, custom code cannot survive a document transition into admin |
| Outbox | R5 browser | Queued fixture, detail content rendered as text, malicious HTML inert, cancel delete sends zero mutation, departing tab removes socket listener and modal; no real delivery in browser smoke |
| Backup / recovery | `test/browser/disaster-recovery-admin.test.js`; `test/integration/core-backup-mongo.test.js`, `test/integration/disaster-recovery-mongo.test.js` | UI access/mobile, real isolated backup roundtrip and corrupted artifact refusal; does not certify offsite DR or production recovery |
| Addon install / update / rollback | `test/browser/addon-governance-admin.test.js`; `test/integration/addon-governance-mongo.test.js` | Browser governance UI plus actual disposable ZIP install/update/fail/rollback integration; no automatic updates to production addons |
| Public addon share | `test/browser/r5-public-share.test.js`; `test/integration/personal-profile-mongo.test.js` | Actual addon renderer, public publication vs private draft, desktop/mobile overflow, allowed YouTube embed, report-only script candidate retained |
| Site Studio | `test/browser/studio.test.js`; `test/integration/core-studio-mongo.test.js` | Save/preview/publish, cancel either confirmation, private drafts, opaque script sandbox and delegated reader |
| Locale / theme / CSP | R5 browser; `test/browser/release-smoke-matrix.test.js`, `test/browser/csp-hardening.test.js` | vi/en, 1440px/390px, light/dark/system live OS changes, browser JS errors, inline event handler blocked on profile |

All new browser tests require a disposable loopback `app_ci` MongoDB and use their own database names. Use the Full CI workflow with `full-ci-required` for this release; it executes all browser/integration files, not only source-content assertions. Local command:

```sh
NODE_ENV=test MONGO_URI=mongodb://127.0.0.1:27017/app_ci \
PASSKEY_BROWSER_BIN=/path/to/chromium \
node --test --test-concurrency=1 test/browser/r5-*.test.js
```

Existing CI environment also supplies test JWT/TOTP keys and Redis. Never point these tests at production MongoDB. Chromium evidence is not Firefox/Safari/native-device certification. Device width is a browser emulation, not a physical Android test.

## Changes and security scope

- Account fragment scripts moved to `public/js/profile-*.js`. Server-rendered data remains in markup; text uses `App.t` and the managed vi/en dictionaries, including the previously inline social-link messages. DOMContentLoaded initialization still supports initial documents and AJAX fragments.
- `/profile` now enforces nonce-based script CSP, with no script `unsafe-inline` or `unsafe-eval` and `script-src-attr 'none'`. Account scripts no longer need to borrow a later response nonce. No generic DOM nonce injection authorizes untrusted/user markup.
- Core public documents receive a nonce for legitimate bootstrap scripts and the same nonce in their strict report-only candidate. Public/custom/addon/share compatibility remains enforced with its existing policy; candidate reports do not block legitimate custom JavaScript or approved embeds. Do not globally flip public CSP to strict without evidence for those pages/packages.
- `X-App-CSP-Scope` and the original document meta distinguish `protected` (admin/auth/API), `profile` and `appearance`. AJAX navigation crossing these scopes performs a full document load. Fetch-response CSP alone cannot replace the current document's policy; an appearance script must not remain active inside admin.
- Verification page bootstrap/confirmation scripts carry the request nonce and load core configuration/i18n before App. System theme preserves the chosen mode before Metronic resolves its effective color, restores it after initialization and follows OS changes live.
- Profile confirms unsaved display-name loss before leaving a tab/page; cancellation sends no request. This does not persist password/2FA secrets as drafts. Session revocation still forces logout. Browser close/reload remains the browser's normal behavior.
- Outbox actions use toast feedback. Late details cannot recreate a modal after view cleanup; the owned modal and subscriptions are disposed on leaving the tab. Email HTML is displayed as text.

## Release identity and remaining boundaries

Implementation test evidence belongs to its tested commit. Production readiness still requires the exact deployed SHA/version, Fast CI, this release's Full CI before merge, successful deploy and health/readiness/provider smoke. A previous R4 or R2 certificate cannot certify 1.45.0. Post-deploy certification may remain `awaiting_evidence` under the normal CI cadence until the new production browser/evidence run finishes.

R3 offsite/key-escrow/clean-host DR remains BLOCKED. No load-balancer production scaling and no R6/R7/R8 implementation occur in R5. Live third-party OAuth user journeys require configured test accounts; browser doubles do not certify real provider login.
