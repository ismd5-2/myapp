# API2 — Pagination, filtering, sorting and field selection

Base: API1 merged SHA 474b8c34bf4295594101d690efd52d3f9a088f4f.
Branch: feat/api2-pagination-foundation-20261031; PR #274 stays Draft.

## Compatibility and security

- Retain legacy response structures, HTTP statuses, authentication, authorization, CSRF and default limits.
- New query parameters opt into bounded cursor paging; 1..100 per request. List queries use deterministic ObjectId ordering and limit+1 (numeric sequence for Wallet ledger).
- Only newest/oldest sorting is allowed where supported, using ObjectId indexes. No arbitrary Mongo sort/projection operators.
- Filters are exact enums or escaped prefix search. Field selection is explicitly allowlisted.
- Enforce ownership, role grants and record visibility. Never include the lookahead row in a page: a filtered-out Addon must not expose or duplicate the lookahead product.
- Always reset cursor when filter or sort changes.
- No database migrations, Wallet posting changes, Full CI or installed-Addon auto-upgrades.

## Endpoint matrix

| Endpoint | Existing client | API2 client |
| --- | --- | --- |
| GET /api/shop/orders | items,next; 20 default; before | limit=10, cursor, status=fulfilled/refunded, sort=newest/oldest; nextCursor,hasMore |
| GET /api/admin/commerce/orders | Existing admin gate and contract | Same new cursor/filter/sort with admin permission |
| GET /api/shop/products | Array (max 200), private delivery redacted | limit=10,cursor,kind=digital/service/addon,sort=newest/oldest; items,nextCursor,hasMore |
| GET /api/admin/commerce/products | Array, admin delivery fields | Same opt-in paging/filtering; authorized only |
| GET /api/shop/entitlements | Active entitlement array | limit=10,cursor; items,nextCursor,hasMore with owner filter |
| GET /api/wallet/transactions | items,next, numeric before sequence | limit=10,cursor=sequence adds nextCursor,hasMore |
| GET /api/admin/wallets/:userId/transactions | Existing admin actor details | Same numeric cursor, existing admin gate |
| GET /api/admin/wallets | page/limit/search, items,page,hasMore | mode=cursor,limit=10,cursor=ObjectId adds nextCursor |
| GET /api/core/v1/notifications | items,unread,nextCursor | limit=10,cursor,category=security/account/system/messages/addons; hasMore |
| GET /api/admin/core/jobs | page/limit/total, status/name | mode=cursor,limit=10,cursor,status/name; items,nextCursor,hasMore; omit payload/runToken |
| GET /api/core/v1/users | page/limit/total/items, scope/grant | mode=cursor,limit=10,sort,fields,q prefix filter; nextCursor,hasMore |

For first cursor page on Core Users, Admin Wallet directory and CoreJob use mode=cursor with no cursor. For next pages pass cursor=nextCursor. Order/Product/Entitlement and notification endpoints opt in with limit.

Core Users field selection allowlist: name, username, email, role, status, active, permissions. Always retain _id for cursor identity. No passwordHash, tokens or hidden fields. Prefix q maximum 100 chars is regex-escaped. Invalid/duplicate selections return HTTP 400.

## Already paginated modules and UI

- Webhook endpoints/deliveries, Cron, Email Outbox, API Management, Audit and several Addon sample modules already have cursor/page contracts; refer to docs/TABLE_PAGINATION_PHASE2.md for implementation evidence and remaining UI acceptance.
- First-party UI3 already provides Metronic 8.2.1 App.ui.remoteTable/App.infiniteTable with 80% scroll, 10-record batches, retry, abort/generation and cleanup on supported screens. API2 does not replace those components or load the entire dataset client-side.
- Running node scripts/audit-table-pagination.js on this snapshot identifies 36 candidate files. This is not a claim that every runtime table/Addon has completed manual acceptance.

## Testing

- Unit/HTTP: test/unit/api2-*.test.js, API1 compatibility, Wallet/Commerce/UI3/notification/CoreJob regression suites.
- Real Mongo: test/integration/api2-cursor-mongo.test.js with API2_TEST_MONGO_URI set to mongodb://127.0.0.1:27017/app_ci_api2_20261031. Strict allowlist, writes only dedicated fixture documents, deletes only its inserted fixture IDs, never drops database.
- Mongo suite covers ordering and owner isolation on 26+ orders, product type pagination, CoreJob redaction and notification category paging.
- Before release, confirm Mongo compound index creation for CoreJob status/_id and name/_id with the query planner, readiness/health, exact running SHA and client contract.
- No Full CI unless specifically requested.

## Honest boundary of API2

This PR implements API2 for the first-party endpoint families listed above, not all first-party/internal APIs and not the 18 installed Addons. A complete runtime inventory, real-browser acceptance across 320/390/1280, vi/en light/dark, dynamic Addon upgrades and Android Native tests remain separate work tracked by UI3/Issue #104. Never report those as complete without evidence.

PR remains Draft to prevent GitHub auto-merge/production deployment before explicit release approval.

## Cursor totals — core 1.67.0

Core Users cursor clients may send includeTotal=false to omit total and avoid countDocuments entirely; the default still returns the exact count, and legacy offset pages retain their old contract. Invalid boolean syntax or includeTotal=false without cursor mode returns400. Select fields and cursor metadata are documented by OpenAPI. Prefix search remains escaped and bounded; an index change requires real query planner evidence rather than guessing that a case-insensitive regex uses the existing index.
