# MongoDB Query, Aggregation and Index Workbench

## Scope
Admin Dashboard → Hệ thống nâng cao → Quản lý Database → select collection. Below DB2 documents is a Metronic 8.2.1 nav-line-tabs workbench with Query Builder, Aggregation and Index tabs (subject to grants). No arbitrary JavaScript/MongoDB command input. Existing Mongoose connection, vi/en UI and full Admin contextual guide.

## Grants and endpoints
- database.query.read: POST /api/admin/core/database-explorer/workbench/query and /aggregate. JSON DSL over POST, but strictly read-only on MongoDB; CSRF applies.
- database.index.read: GET /api/admin/core/database-explorer/workbench/indexes and POST /index/preview. Scoped preview returns the proposed ordered keys, estimated collection count, limit, and existing B-tree indexes ordered by the matching key specification or prefix. Requests with only keys still return the generated name.
- database.index.write: POST /index/create or /index/drop. Both require recentAuth (5 minutes), CSRF, an existing authenticated admin account, matching confirm field, and UI confirmation.
- DB3 privileges remain independent of DB1 database.read and DB2 database.documents.read. Database and collection are validated against MongoDB authorized database listings and current collections. UI can render DB3 without DB2 contents grant.

## Query/aggregation constraints
POST body: database, collection, conditions array of at most 4 entries (field, op, type, value), cursor and limit. Conditions are ANDed. Operators: eq, ne, gt, gte, lt, lte, in, exists, prefix. Types: string (100 chars max), finite number, boolean, ObjectId (24 hex) and strict ISO UTC Date. In accepts at most 10 values. Prefix is a literal, regex-escaped and anchored. Paths are at most 5 segments, 100 characters overall, alphanumeric with underscores/hyphens; prototype or secret field access is forbidden. No dollar operators, raw objects or arbitrary pipelines. Sorted by _id; maximum 20 results per server page with default 10, maxTimeMS 2000ms and bounded cursor. Results are passed through the DB2 secret masker, and shared infiniteTable loads at 80% scroll.

Aggregation takes metric count/sum/avg/min/max, optional groupBy and metricField and maximum 50 output groups. Backend alone compiles stages match → group → sort → limit. allowDiskUse false, maxTimeMS 2000. No lookup, out, merge, function, where, server-side JS, writes or arbitrary stages.

The Admin builder can send a conditions group with join and/or and up to 12 predicates overall. Two levels of nested groups are allowed below the root. Long and Decimal128 values are entered as strings to keep their precision. Explicit null checks exclude arrays containing null; a missing field uses its own operator. Optional result fields keep the complete _id, and custom sorting appends _id when needed for deterministic ties. Query Advisor accepts the same options when opened from Query Builder, and runs queryPlanner with the same first-page shape. In scroll mode, sorting by _id alone uses a cursor with a 15-minute lifetime. The cursor is authenticated and bound to the account, scope, filter, projection, order and limit. Numbered pages, legacy clients and other sorts use numeric offsets. Numbered pages retain the filtered total. A read returns at most 2 MiB of masked result rows. Each web process allows two active Workbench reads per account, and closing the client request aborts the MongoDB cursor and any in-progress count.

## Index guardrails
- Metadata view shows up to 100 index names, field directions, option flags and allocated bytes when MongoDB provides indexSizes. Key matches in preview are evidence to review alongside options and observed workload. An estimated document count is not a forecast of index size or performance.
- Create only standard B-tree nonunique, nonsparse and non-TTL indexes on collections up to 100000 documents. One to three field/direction pairs, direction +/-1; no special, text, geospatial, wildcard, partial or custom collation.
- Deterministic server-generated name db3_ + sha256 prefix of key spec. The operator must type the exact generated name; the UI invokes recent auth and an explicit confirmation.
- Drop only if name matches this deterministic specification and carries no unique/TTL/sparse/partial properties, never _id_, default or existing application indexes. Drop also requires typing the name and confirmation.
- A permanent AuditLog request record is committed before any change; failed pre-audit prevents mutation. Completion/failure is recorded in the same audit record where possible. MongoDB index DDL is not transactionally rolled back, so take an independent backup and assess production performance impact.
- Developer testing uses disposable MongoDB only; no production data writes.

## Acceptance
Unit: DSL rejection/typed filter/secret paths, permissions, safe index key rules.
Isolated real MongoDB: paginated filtered documents with masked secrets, grouped avg/count, safe index create/drop, _id_ protection, failed audit blocks creation.
Chromium: vi desktop 1280px, en mobile 390px, Metronic nav links, filtered results, stats/index views, no overflow/page errors.
Static/i18n guides, Fast CI on final head. Full CI only by explicit owner request.

## Next
DB4 covers wider backup, approvals, audit and disaster recovery. DB3 never provides free-form aggregation pipelines or unrestricted index management.

## UI3-28 metadata initialization

Explorer initializes collections only after valid database metadata, preserving explicit URL selection. Metadata Retry also initializes collections once. Cleanup is returned immediately and aborts pending metadata/collection loads on tab departure. Query/index-usage remote pagers and bounded index metadata retain their existing APIs and grants. See UI3_ADMIN_ACCEPTANCE.md for the fixture matrix, regression evidence and remaining production visual sign-off.
