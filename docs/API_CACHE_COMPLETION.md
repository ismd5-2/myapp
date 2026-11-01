# QUANGIT API/cache completion — 1.67.0

Requested as one combined follow-up to the two video review. Baseline main/production d688a0d304b315a6bf573c9a07488fb894646077 (1.66.0). Scope is QUANGIT; Leader Scanner and Android application sources are excluded.

## Changes and rationale

1. Bound Redis cache commands and the shared rate-limit/realtime transport with REDIS_COMMAND_TIMEOUT_MS (default1500, range100..10000), no offline command replay and bounded command queues. A half-open connection must not hold an HTTP request until TCP keepalive. Cache timeout retires both links and recovers automatically; L1 is reconciled before ready. Fallback loads cannot write unfenced L2 data. Shared rate-limit failures preserve the existing explicit fail-open/fail-closed policy rather than changing production policy globally.
2. Define expired-envelope compare-and-delete Lua; keep owner/revision fencing. No blind DEL that could delete a replacement entry.
3. Server-owned five-second cache samples, at most120 per process; cache:watch/cache:monitor via the existing Socket.IO connection. Snapshot HTTP is initial/resync only, with visibility/unmount/reconnect ownership, old-response rejection and node separation. cache.read + current verified Admin session are checked on subscription and delivery. History is deliberately bounded RAM; no new database retention or outbound notification channel.
4. Complete Core OpenAPI pagination/filtering and accepted202 response schema. Core Users includeTotal=false is cursor-only, omits countDocuments and preserves old/default count behavior.
5. Apply the BFF to the actual web/PWA /app dashboard, replacing four source requests per refresh with one. Independent card availability and 2500ms section deadlines prevent one stalled source hiding all other cards. Existing service authorization/entitlement filters and addon pin/enable ordering are shared, not duplicated. Initial socket reconciliation may make an extra refresh; it is retained to close a missed-update window.

6. Owner follow-up: unify monitoring/key management under Advanced System; actual response JSON, visible adjacent copy, category catalogue and retained/cursor history. See API_MONITOR_ADMIN.md.

## Acceptance and operational scope

- Unit regressions exercise timeout, old replies, projection/count behavior, BFF partial/hung sources, socket listener cleanup, hidden tabs, delayed HTTP/ACK, node changes and revocation.
- Real Redis/TCP proxy exercises a half-open link, local-only fallback, L1 recovery reconciliation and expired-envelope cleanup. Existing Redis owner/revision fencing, four-process1000-call collapse, killed owner recovery and public-only freshness remain gates.
- Real authenticated application Chromium covers vi/en ×light/dark ×320/390/1280, BFF cards and no legacy wallet/cart/affiliate requests; two server sample intervals without HTTP polling; ordinary user denied socket telemetry.
- Dedicated Mongo/Redis containers/databases only on VPS2, capped resources and loopback ports. Fast CI and exact-head GitHub checks are required. Detailed results and release identity belong to the release PR/receipt. No Full CI requested.

VPS2 acceptance on2026-11-01: Fast CI syntax/format/static/hygiene and1213unitPASS/0FAIL/0SKIP; real Redis9PASS/0FAIL/0SKIP, isolated Mongo4PASS/0FAIL/0SKIP and Chromium2PASS/0FAIL/0SKIP. The authenticated browser covers all12 locale/theme/viewport combinations, actual clipboard copy while details remain collapsed,23 unique cursor-history rows, embedded/legacy API management, addon role/entitlement parity and two cache socket intervals without HTTP polling. Lazy API-management translation keys are checked in the real application; the literal scanner now handles adjacent empty strings and matching quote pairs. Exact-head GitHub checks and production runtime identity remain separate release gates.

Follow-up compatibility browser3PASS/0FAIL/0SKIP also covers the mobile footer and all36Admin/22Core sections across12layouts. Legacy API navigation expects the canonical apiMonitor tab; the dashboard no longer adds a legacy addon-list read. Fast matrix cells reset only the fixture's in-memory limiter, preserving runtime rate limits. Mongo fixtures use nofile64000; the Mongo8 acceptance runner uses Ubuntu22.04 for its supported kernel.

## Addon/runtime boundary

Production metadata was read on2026-11-01:18 enabled addons, including File Manager1.4.0, Personal Notes2.5.0, Food Order1.12.0, AI Voice Studio1.2.1 and Website Crawler1.2.0. Installed packages are immutable. Core fixes apply through the common cache/auth/BFF/catalog layers without replacing customer packages. Runtime route declarations and bounded-query/worker indicators are inventory evidence, not a claim every provider mutation is idempotent.

Private user/permission/wallet data must not be put into stale public cache. No active public namespace currently requires switching on SWR merely to match a diagram. Only users currently opts into distributed cold-load locking; existing module-specific jobs and safe cache policies remain. New addon/provider capabilities, Redis Cluster and multi-VPS HA are separate changes requiring their own concrete acceptance, not prerequisites for these correctness fixes.

## Deployment and rollback

No Mongo migration, data deletion or required secret. Existing deployments pick up the1500ms Redis command default via Compose; see DEPLOYMENT.md. Keep normal CI→main→production pipeline and verify exact runtime SHA, version, health/readiness and authenticated dashboard/cache smoke. Roll back the application image/SHA and retain Mongo/Redis data; do not flush live caches or remove transactions as a rollback.
