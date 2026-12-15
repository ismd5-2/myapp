# DB2 — MongoDB Document Editor (2026-10-22)

For the current table, masked detail drawer, paging, exact numeric fields and optional single-cell update, see [DB6](DATABASE_EXPLORER_DB6.md).

## Scope and UI
Admin Dashboard → Advanced System → Database Explorer retains DB1 metadata. Clicking a collection opens a Metronic document table with App.ui.remoteTable and its single shared App.infiniteTable 80% loader, masked JSON detail, create, field patch, single-document delete and snapshot history/restore, including recently deleted document IDs no longer visible in the table. Desktop/mobile and vi/en are supported; no tab-switch buttons or exposed MongoDB port. Arbitrary server-side queries, multi-update, collection drops, bulk deletes and administrative Mongo commands are **not** supported.

Select a document or choose View details to scroll to its masked preview beneath the table. Create document and Edit fields open Metronic dialogs with a field form and a JSON mode. The form supports text, multiline text, numbers, booleans, nulls, local date/time and ObjectId. Use Extended JSON for other BSON types and nested values. Editing starts with a blank change set. Existing field names are suggested and only the submitted changes and removals are sent. Recently deleted opens a separate dialog with its own scrolling and existing restore controls.

## Security & permissions
- `database.read`: DB1 database and collection metadata only. `database.documents.read`: document previews and snapshots history metadata. `database.write`: create, patch and restore. `database.delete`: delete one document with an explicit _id. These backend grants do not inherit automatically from `database.read`.
- All writes use existing auth, permissionEngine, CSRF protection, plus `recentAuth` (last five minutes). In UI, `App.ensureRecentAuth` and `App.confirm`; delete first requires retyping the exact EJSON id.
- System databases `admin/config/local` and system collections `system.*` are excluded. DB2 cannot mutate its own snapshots or audit logs. Target DB and collection are verified from MongoDB's authorized database listing and actual collection names.
- Only exact `_id` reads/writes; no user-supplied filter operators or arbitrary update expressions. Patches whitelist safe paths, exclude `_id`, prototype keys, secret fields, key collisions and nested secret updates. Full-document replacement is intentionally unavailable.
- The JSON preview uses the existing audit sanitizer to mask tokens/passwords/keys/cookies. The original document stays server-side. The editor writes only fields explicitly selected. A per-document SHA-256 revision prevents overwriting changes since the user read the row. On HTTP 409, reload and compare before retry.
- Maximum 64 KiB accepted document body for writes. List pages are 10 documents by default, max 20; bounded numeric cursor and MongoDB command timeout. `Cache-Control: no-store` for document APIs. EJSON representation preserves ObjectId/date types in server writes.
- MongoDB transactions are required for writes (replica set). Each write stores a pre-change image in `DatabaseDocumentRevision` with a 30-day TTL and a matching `AuditLog` record in the **same transaction**. A failed audit/snapshot aborts the document change. Audit metadata records IDs, operation, before/after revision and backup ID, **not raw data or secrets**.

## API
- GET `/api/admin/core/database-explorer/documents?database=&collection=&cursor=0&limit=10` — paged masked documents.
- GET `/api/admin/core/database-explorer/document?database=&collection=&id=<EJSON>` — one masked document.
- GET `/api/admin/core/database-explorer/recoverable?database=&collection=&cursor=0&limit=10` — paged recent deletion snapshots (ID and timestamp, without raw content).
- GET `/api/admin/core/database-explorer/history?database=&collection=&id=<EJSON>` — last 20 snapshot metadata.
- POST `/api/admin/core/database-explorer/document/create` — `{database, collection, document: {...}}`.
- POST `/api/admin/core/database-explorer/document/update` — `{database, collection, id: <EJSON>, revision, set: {...}, unset: ["path"]}`.
- POST `/api/admin/core/database-explorer/document/delete` — `{database, collection, id: <EJSON>, revision}`.
- POST `/api/admin/core/database-explorer/document/restore` — `{database, collection, id: <EJSON>, revision, backupId}`. Create snapshots (no preimage) cannot restore as a delete to bypass the delete grant.

## Operational caution & rollback
1. Before modifying financial, payment, identity, or other high-impact data, create and verify an independent MongoDB backup and follow the owning feature's business workflow instead of a direct DB edit.
2. Select the exact environment/database/collection and _id. Review masked JSON, modify only intended fields, confirm recent auth and mutation. Check returned revision, Audit logs and application health.
3. If a manual patch was wrong, reload the current record, open its snapshot history, select the previous snapshot and Restore (the current SHA must still match). A restore itself creates another snapshot + audit entry. If restore fails due to a conflict, stop and investigate—do not force overwrite.
4. Snapshots expire after 30 days. They are **not** replacements for whole-database backups or point-in-time recovery. A rollback of application code does **not** automatically restore modified data.
5. DB2 cannot write without MongoDB replica-set transactions; do not disable transaction/audit safeguards to work around standalone MongoDB.

## Acceptance
- Permission matrix: metadata-reader/document-reader/writer/deleter, unauthenticated and recent-auth-expired HTTP requests.
- Real disposable MongoDB replica-set tests: masked read, typed ObjectId, paged listing, patch preserving unspecified/secret fields, ID conflict and stale SHA 409, create/delete/restore, snapshot+audit atomic rollback on simulated audit failure.
- Chromium: Metronic collection drill-down, document details and protected fields in vi/en 1280/390, no horizontal overflow, no console errors.
- Syntax, static i18n/guide parity, release hygiene, Fast CI on the exact final commit. Never run Full CI without explicit request.

## Deferred
DB3: safe query builder/aggregation with strict guardrails and index maintenance. DB4: extended backup/approval/audit administration and long-term retention.

## UI3-27 — request lifecycle

Documents and recently deleted snapshots use independent remote cursor pagers, 10 items per request, 80% scroll, retry without cursor advance and AbortSignal. Closing the deleted-records dialog aborts its request and destroys its pager. Selecting another record or leaving the collection aborts the old history request; generation checks reject responses even if a request ignores abort. Leaving the collection returns cleanup immediately, including while the first page is pending. Refresh and successful mutations reload page one. Per-record history remains a bounded latest-20 summary, and existing manual-refresh behavior is retained; no new realtime subscription. APIs, grants, masking, CAS, confirmations and transactions are unchanged.
