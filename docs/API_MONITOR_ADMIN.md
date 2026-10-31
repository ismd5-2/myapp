# Admin API Monitoring & Control (Metronic v8.2.1)

Baseline: API4 SHA d3066c6f7b0c9b76054587958ebb829d3fbb11c6.
Feature branch: feat/admin-api-live-monitor-20261031. NOT production-deployed.

## Admin screen

Admin > Advanced System > API Monitoring and Control, at ?tab=core&coreTab=apiMonitor.
Permissions: api.read to view; api.write to change recording or endpoint availability. Existing Admin session, Admin Device Trust, CSRF, audit and per-action permission gates remain active.

The screen uses responsive Metronic cards, nav tabs, form switches, tables, full-catalog search, Metronic App.infiniteTable (80% scroll threshold, ten items per batch) and SweetAlert confirmation. The live table prepends new request rows without replacing existing rows or collapsing expanded details. Each detail panel has a Copy details button that copies its already-redacted JSON via App.copyText. It supports vi/en, dark/light and widths 320/390/1280.

## Live events

- Socket.IO api-monitor:start and api-monitor:finish events are delivered through the existing permission-scoped realtime and Redis cross-node channels.
- Events include normalized URL, method, status code, error message, latency, request ID, IP, actor, Origin/Referer origin, browser user-agent and node label.
- The current tab holds no more than 60 events in browser memory. Reloading the page clears the list.
- IP comes from Express req.ip and the existing trusted reverse proxy, not unvalidated forwarded headers. Query strings, request bodies, cookies and headers containing secrets are not recorded.
- Response previews are redacted, capped to 16 keys, three array elements and four nesting levels. Free-text string fields expose type and length rather than potentially sensitive values. Sensitive API families (auth, wallet, checkout, credentials, database) expose only data shape/keys, never raw values.
- The server does not keep a replay buffer when history is off.

## History OFF by default

- The Config record api_monitor_policy holds record=false and an array of disabled endpoint identifiers.
- With recording OFF, the response completion handler does not call the MongoDB history writer. Other pre-existing tracing/security/audit systems are unaffected by this toggle.
- With recording ON, sanitized records are inserted into apimonitorevents; TTL index retains them up to seven days. Turning OFF stops future writes but does not delete existing records; turning back ON can show unexpired records.
- The history endpoint uses a bounded ObjectId cursor (20 default, max 100) and never returns history while recording is OFF.

## Catalogue, disabling and protections

- First-party endpoints come from actual registered Express routes, with explicitly registered nested routers where needed. Unknown middleware-internal routes are not fabricated.
- Installed Addons contribute a POST /api/addons/<id>/run endpoint for each enabled installed package, and the generic dynamic Addon transport is distinguished from real named routes. Internal Addon actions behind /run are not separate HTTP endpoints.
- Automatic catalogue refresh: on Express startup with new first-party routes the authorized Admin browser receives api-monitor:catalog on Socket.IO reconnect and refetches /overview. The five-second Addon reconciler publishes a catalogue invalidation only when installed/updated/removed/disabled Addons change, including package digest and manifest version. A 30-second single-flight Mongo read remains as fallback. Events use api.read watching permissions, carrying only reason/timestamp.
- Live UI synchronization: api-monitor:catalog and api-monitor:config update existing Metronic rows in place, remove retired endpoints and append newly matching entries without losing search text, the 80-percent infinite-scroll view, existing DOM rows or switch state. New routes default enabled unless explicitly disabled; protected endpoints remain protected.
- First-party routes still require deployment/restart before discovery. Addon internal actions without their own HTTP paths are not guessed. Temporary Redis/socket disconnects resynchronize on reconnect.
- Each route is keyed by its HTTP method plus normalized path template; a disabled route returns HTTP 503 api_monitor.disabled while auth/security middleware remains in place.
- Admin cannot disable login, logout, registration, native authentication, health, readiness, CSRF bootstrap or the monitor itself; critical API management and load-balancer actions are protected.
- Endpoint switches are persisted in MongoDB and refreshed on every node with a bounded polling interval, avoiding cross-node drift.
- Stopping one API endpoint is not the same as disabling an installed Addon or revoking an API key.

## Backend URLs

- GET /api/admin/core/api-monitor/overview
- GET /api/admin/core/api-monitor/history?limit=20&before=<ObjectId>
- PATCH /api/admin/core/api-monitor/settings with JSON {record:true|false}
- PATCH /api/admin/core/api-monitor/routes with JSON {id:"GET /api/shop/products",enabled:false}

## Acceptance and remaining gates

- Unit: node --test test/unit/api-monitor.test.js.
- Isolated Mongo integration: API_MONITOR_TEST_MONGO_URI=mongodb://127.0.0.1:27017/app_ci_api_monitor_20261031 node --test test/integration/api-monitor-mongo.test.js.
- Verify source-based routes, permissions, sanitized previews, no history writes when OFF, persisted writes/TTL when ON, and HTTP 503 then HTTP 200 after restoring endpoint.
- Fast CI and deployment checks on the exact branch head. Browser signoff with an authorized Admin session and real multi-VPS Redis load verification are still needed before release.
- Heavy traffic can increase Socket.IO/Redis event volume. Never interpret this dashboard alone as a failover certification.
- Monitoring faults must not cause new production unavailability. Rollback needs no database migration.
