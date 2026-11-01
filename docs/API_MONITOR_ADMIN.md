# API monitoring & management — core 1.67.0

Canonical location: Admin → Advanced System → API & integrations → API monitoring & management (`?tab=core&coreTab=apiMonitor`). The previous `coreTab=api` link opens API keys & limits inside the unified view. One visible navigation entry replaces the two separate screens; existing backend management APIs, scopes, quota/account ownership and device-trust gates remain.

## Views and ownership

- Live: at most60 observed events, stable row nodes and expanded details, permission-scoped Socket.IO. In-progress means requests observed by this browser, not a cluster-wide queue depth. Reconnect clears stale pending identities and refreshes metadata.
- History: readable even with recording off. Cursor pagination loads10records at80% scroll through one App.ui.remoteTable owner; method/result/category and bounded escaped search filters reset the cursor. It aborts obsolete requests on filter/tab/departure and deduplicates record IDs. Dates can also be filtered through `from`/`to` API query parameters. A failed page can be retried without advancing the cursor.
- Catalogue: categories Authentication, Core, BFF, Commerce, Wallet, Affiliate, Notifications, Addons, Integrations, Admin, System and Other; search covers all registered routes and combines with the category filter. Each row retains method/path/source, protected/enabled state, detail/copy and confirmed endpoint switches. Only provable registered routes are controls; middleware-internal dynamic actions are not fabricated as HTTP endpoints.
- API keys & limits: lazy-loads the original API management component. Key issuance/rotation/revocation, scopes, quota and usage keep their existing APIs and checks. Telemetry metadata refresh never remounts a key form. Tab changes and late mounts dispose the old view.

## Actual response details and copy

The repository owner explicitly requested removal of response masking. New details retain the actual JSON serialized by Express, including string and sensitive field values, rather than `[redacted]` or string-length placeholders. The monitor observes the already serialized response to avoid serializing large objects twice. JSON is rendered through textContent and copied with App.copyText; Copy stays visible beside Details while collapsed and never toggles its expansion.

Diagnostic responses above256KiB are explicitly marked `truncated-json`, `truncated:true`, with totalBytes and a bounded text preview. This bounds telemetry memory and stored event size; it is not an Admin editor quota. Non-JSON responses retain their type rather than buffering binary streams. Already-masked historic records cannot recover original values. Actual request paths are shown without collecting query strings, request bodies, cookies, authorization headers or Set-Cookie. IP/actor/source metadata retains its existing behavior.

Actual values are delivered only through the existing api.read + verified Admin session/watch gates. History endpoints require api.read; recording/switch/key changes require api.write, CSRF and audit. Raw response values are not added to public sockets or ordinary logs. When recording is off, JSON snapshots are parsed only while an authorized monitor is watching locally or on a peer; bounded25second peer watch leases avoid carrying heavy raw payloads through Redis when nobody is watching. Hiding the view or opening key management releases its telemetry watch. No production credential or customer response is used as a fixture.

## Recording and persistence

Config `api_monitor_policy.record` defaults false. OFF stops future Mongo writes and does not retain a server replay array; existing saved rows remain readable until seven-day TTL expiry. ON stores bounded response records in apimonitorevents. Turning OFF does not delete old rows. API history reads are bounded to100maximum,10default, deterministic descending ObjectId cursor and2500ms Mongo query time. Category/method/result indexes support new records; legacy records are classified by route with the same precedence.

## Routes and protections

- GET `/api/admin/core/api-monitor/overview`
- GET `/api/admin/core/api-monitor/history?limit=10&cursor=<id>&method=GET&result=error&category=wallet&q=<text>`; `before` is a compatible alias and must agree with cursor when both are supplied.
- PATCH `/api/admin/core/api-monitor/settings` `{record:true|false}`
- PATCH `/api/admin/core/api-monitor/routes` `{id:"GET /api/shop/products",enabled:false}`

Login/auth, setup, health/readiness/CSRF, monitor itself and critical API-management/permission/load-balancer routes remain protected from disabling. API toggles are independent of addon activation or API-key revocation. Installed addon registry changes and Socket.IO reconnect refresh the route snapshot without discarding catalogue filters or active management forms.

## Validation and release

Unit/HTTP, isolated Mongo history paging/filtering/record-off readability, native browser copy/stable rows/80% catalogue and authenticated application locale/theme/viewport matrix are required. Reuse API and cache acceptance CI; run Fast CI and all triggered checks on the exact head before merge. Runtime SHA, health/readiness, authenticated production smoke and rollback image are release evidence. This is not Redis Cluster/HA certification; no Full CI is dispatched without the owner's separate request.
