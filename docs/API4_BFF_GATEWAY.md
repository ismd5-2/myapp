# API4 — BFF, Gateway Policy, Versioning and Multi-VPS Observability

Base: API3 production SHA 81b4f4907e7b7f4335c2f1aa94c8f9deb7d5e128.

## Architecture

Retain the existing Nginx reverse proxy + Express API and shared MongoDB/Redis services. API4 does NOT add a public forward proxy, a second gateway container, microservices, a second authentication mechanism or database migrations. The in-process BFF is centrally mounted through routers/index.js.

## Read-only BFF v1

All endpoints require the existing cookie/Bearer JWT session. Admin additionally requires Admin role/permission and Admin Device Trust verification.

| GET endpoint | Services reused | Returned data |
| --- | --- | --- |
| /api/bff/v1/meta | Static gateway manifest | BFF/Core version 1, no deprecation declared |
| /api/bff/v1/web/dashboard | Wallet, Commerce Cart, Affiliate, shared Addon catalog | Web/PWA /app uses one request; independent ok/unavailable sections, aggregate quantities, at most four enabled authorized addon cards |
| /api/bff/v1/web/bootstrap | Wallet and notification inbox | Allowlisted user id/displayName/role, wallet, latest 5 notifications and unread count |
| /api/bff/v1/mobile/bootstrap | Wallet, notifications, preferences | User summary, wallet, 10 latest notifications, effective notification channel preferences |
| /api/bff/v1/admin/overview | Health, failed CoreJobs and SLO | Health; job info only with jobs.read; capacity/SLO only with system.read |

These are aggregate views, not new sources of truth. All mutations remain in existing routes and retain CSRF/rate limits/idempotency. Legacy clients are not redirected.

## Gateway policy

- X-API-Version is optional; if supplied it must be 1 or the BFF returns HTTP 406. Response always includes X-API-Version: 1, Vary: X-API-Version and Cache-Control: private, no-store.
- BFF rate limit: 60/min per authenticated actor through existing selected Redis/shared store and global rate limit; optional existing RATE_LIMIT_FAIL_CLOSED flag.
- Existing X-Request-ID, tracing, security headers, CSRF, maintenance and reverse-proxy trust remain unchanged. No arbitrary URL/IP forwarding.
- No /api/core/v2 rollout or ungrounded deprecation/Sunset dates. Document client inventory and a supported overlap period before ever introducing breaking changes.

## Multi-VPS observability

SLO groups bffWeb, bffMobile and bffAdmin measure p50/p95/p99, availability, 429/5xx and throughput using existing bounded histograms, merged across nodes by clusterCapacity. Rolling deploy tolerates old node summaries missing new groups. Request RPS includes BFF. Metronic 8.2.1 SLO/Capacity panel shows/configures BFF groups with the existing responsive table/cards. No new monitoring dashboard.

Tracing/slow alerts sanitize route templates and avoid query strings/tokens. R8 HA/LB failover and true multi-VPS outages remain independently unverified; this release does not turn on a second production node.

## Test/rollback gate

Run API4 tests, existing SLO/cluster UI security regressions, exact-head Fast CI, GitHub Native/Credential CI and production health/readiness. Anonymous BFF must return 401; authenticated read-only smoke requires a valid user session to fully certify. Compare running SHA and Mongo/Redis health; monitor 429/5xx and SLOs.

No Full CI/load test without separate instruction; do not change maintenance mode. Database has no migration. Roll back application image/SHA without deleting database or user records. Preserve API3 rollback image. Prune only unused build cache if VPS1 disk pressure jeopardizes Docker build.

## Web/PWA dashboard consumer — core 1.67.0

The existing /app screen now calls /api/bff/v1/web/dashboard once per owned refresh instead of four HTTP endpoints. Each wallet/cart/affiliate/addons section returns {status: ok, data} or {status: unavailable, data: null}. A 2500ms source deadline preserves partial cards and never includes provider errors. A duplicate initial app:page-loaded event cannot restart the same mounted dashboard. Abort/generation guards remain in place. Shared addon catalog filtering preserves roles, entitlements, user enabled/pin preferences and safe fields in both the legacy API and BFF; no native APK source changes.

This reduces four dashboard requests to one per refresh; it does not claim a measured production latency percentage. Initial Socket.IO reconciliation may trigger one additional BFF refresh to close the connection gap; it must not be dropped merely to reduce a request count. Existing header notification reads remain independent. Affiliate account initialization uses its existing service behavior; no financial mutation is added.
