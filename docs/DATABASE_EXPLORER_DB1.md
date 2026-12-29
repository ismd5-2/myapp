# Database Explorer — DB1 (2026-10-22)

For the current collection workspace and document controls, see [DB6](DATABASE_EXPLORER_DB6.md).

## Scope
Read-only MongoDB metadata explorer in Admin Dashboard → Hệ thống nâng cao → Quản lý Database. Separate from Database Health; no documents, arbitrary commands, writes, deletes, authentication credentials, or external MongoDB ports exposed. No new container, migration, environment variable or third-party UI dependency.

## Connection and authorization
- Uses the existing Mongoose MongoDB pool, so Docker Compose moves to another VPS only need valid existing connection configuration.
- Existing database.read permission applies to both endpoints under /api/admin/core/database-explorer/. All requests go through auth and admin middleware; responses use Cache-Control: no-store. System DBs admin, config, local are excluded.
- Attempts admin.listDatabases(authorizedDatabases:true) and falls back to the current application database only on code 13 permission denial; no arbitrary selection of unknown databases. /collections rechecks accessible database names.
- /databases?cursor=0&limit=30&q= returns authorized names and size when available. /collections?database=name&cursor=0&limit=20&q= returns collection metadata and first-page summary. Optional `type` accepts `all` (default), `collection`, `view` or `timeseries`. Optional `sort` accepts `asc` (default) or `desc` for name ordering. The filtered total and cursor refer to the sorted, visible list. Database statistics remain unfiltered. MongoDB views return their name and type without a collection statistics command.
- Cursor is a bounded numeric offset, search length 100 max, limit 1–50. Lists and stats have server time limits. collStats/dbStats denials result in null metrics rather than false zeros; connection outages return 503.
- Client creates DOM using textContent, never HTML from database names. Metronic 8.2.1 line-tabs/navigation, search, cards, tables, badges, loading spinner/retry. App.infiniteTable fetches more at the shared 80% threshold; cursor advances only after success. State and observers disposed on navigation; stale responses discarded on filter changes.
- Metadata for a database may itself be sensitive. database.read should be granted to trusted staff only. Frontend read-only mode does not constrain Mongo user credentials to read-only.

## Manual acceptance
1. Open /admin?tab=core&coreTab=explorer as Admin. Confirm read-only label and actual collections.
2. Switch vi/en and light/dark, mobile 390px and desktop 1280px; verify cards/table/nav fit.
3. Search database and collection, scroll to 80% and verify no duplicates/blank pages; Refresh.
4. Deep link to a valid database; test unknown / admin / config / local database return 403.
5. Test delegated role database.read and unauthorized role (403). Test listDatabases denied to verify own-db fallback.
6. Stop MongoDB in an isolated test deployment (never production) to verify 503; restore.
7. Verify no document contents or data mutations, new public ports, or secrets in URL/logs.

## Next phase
DB2 (document editor) is separate and requires additional review: dedicated write/delete grants, recent auth, CSRF, pre-write backup, confirmation/diff, audit and rollback. DB1 does not implement these.
