# API2 — Pagination, filtering and field-selection roadmap

Branch baseline: API1 merged commit `474b8c34bf4295594101d690efd52d3f9a088f4f`.
API2 works only in an isolated VPS2 worktree. This document covers the first increment; it does not certify all system list endpoints.

## API2-01: Shop orders cursor contract

Endpoints: `GET /api/shop/orders` and `GET /api/admin/commerce/orders`.
The existing authentication, ownership and admin-gate checks are unchanged.

- Legacy `GET /orders` still returns exactly `{items,next}` with a default limit of 20.
- Legacy `?before=<ObjectId>` continues to work and preserves the legacy response shape.
- Modern opt-in: `?limit=10&cursor=<ObjectId>&status=fulfilled`.
- Optional `limit` is an integer from 1 to 100; `cursor` and legacy `before` are valid Mongo ObjectIds.
- If both cursor names are present, they must match; invalid/ambiguous requests get HTTP 400.
- `status` filter is strictly `fulfilled` or `refunded`; Mongo query operators/objects are rejected.
- Modern response adds `nextCursor` and `hasMore` while retaining `next`, `items`.
- Ordering stays descending by `_id`, with `limit+1` to detect the next page. No client-specific field-selection change, no extra personal data.
- The same owner filter remains compulsory in user routes; admin routes still require middleware.admin.
- No changes to checkout, balances, refunds, transactions, indexes or data migrations.

Example:

```http
GET /api/shop/orders?limit=10&status=fulfilled
GET /api/shop/orders?limit=10&cursor=<nextCursor>
```

## Further API2 batches

1. Inventory all first-party list endpoints against `docs/TABLE_PAGINATION_PHASE2.md` and UI3 tables, distinguishing server pagination from client-side slicing and legacy compatibility paths.
2. Standardize `limit`, cursor naming and list metadata incrementally on modules with unbounded growth (transactions, jobs, audit history, notification inbox). Keep old responses and versioning contracts stable.
3. Introduce allowlisted filters, sorts and field selection per resource; avoid arbitrary Mongo field or aggregation access and never expose hidden fields by client projection.
4. Audit required compound indexes and measure query latency/plan on isolated MongoDB and VPS2; perform pagination tests with concurrent inserts and owner boundaries.
5. Tie the API to Metronic `App.ui.remoteTable`, 10 records per request and 80% infinite scroll, with abort/generation guards. Browser acceptance at 320/390/1280, vi/en and light/dark.
6. Do not claim full API2 completion until the inventory and all relevant runtime/Addon endpoints are individually accepted. Installed Addons do not automatically upgrade with core deployment.

## Gate

Unit regression, API2 targeted tests, Fast CI exact PR head, isolated Mongo/real UI smoke as appropriate. No Full CI unless explicitly requested. PR stays Draft until permission to publish API2.
