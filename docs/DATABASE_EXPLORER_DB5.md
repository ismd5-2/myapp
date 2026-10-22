# DB5 — Read-only MongoDB Query Advisor & Index Usage

## Scope
Admin → Advanced System → Database Explorer → select a database and collection → Metronic **Query Advisor (DB5)** tab inside DB3 Query/Index Workbench. Built on `isbase64/myapp` with vi/en keys, AJAX, and 80% automatic pagination.

DB5 does **not** overlap DB4's approval / backup workflows. DB4 remains awaiting separate authenticated production-browser acceptance by Work.

## API and permissions
- New independent grant `database.performance.read` does not follow automatically from DB1 metadata/DB2 write/DB3 index grants. Administrator access still requires effective permission and Admin authentication.
- `POST /api/admin/core/database-explorer/advisor/explain`: only the server-generated DB3 condition DSL `{database,collection,conditions:[...]}`, 1–4 conditions. Field names/types/values validated by DB3, 8KiB request cap, allowed database/collection. Returns `execution:"planner_only"`, normalized stage names, filtered actual index names, scan flags, bounded heuristic advice and `sampleDocumentsReturned:0`. Hard `maxTimeMS:1500` per MongoDB Explain and index metadata operation.
- `GET /api/admin/core/database-explorer/advisor/usage?database=...&collection=...&cursor=0&limit=10`: bounded 1–20 entries per response; up to 100 index names; nextCursor; per-node counters from `$indexStats` when available. Unavailable privileges are represented as `usageStatus:"unavailable"` and `accesses:null`, **never fabricated zeros**.
- HTTP no-store, Admin authentication/authorization, standard CSRF on POST. This endpoint cannot create/drop indexes, perform a document update, execute arbitrary aggregation or raw MongoDB commands. The frontend never interprets incoming JSON as HTML.
- No `executionStats`, MongoDB system profiler changes or cluster-wide currentOp access. Explain uses queryPlanner only; real matching documents are not fetched. MongoDB's planner might choose `_id_` for sort even if an index on a filter exists: report the real planner choice, do not imply otherwise.

## Interface
The DB5 tab reuses the Metronic Nav Tabs and typed condition builder from DB3; click **Analyze Query Planner** for reported plan stages, actual chosen indexes and optional review-only candidate fields. Candidate indexes are **not** automatically created; the operator must separately inspect the workload, selectivity, write amplification, disk capacity and independent backup. If still appropriate, use existing DB3 Index Management, including recent auth, preview and confirmation.

Index usage table is server-paginated with automatic load at approximately 80% scroll, and supports Refresh. Its counters are scoped to the current MongoDB node and may reset on restart; 0 uses observed is **not** proof an index can be dropped. The screen never claims a measured query latency or a cluster-wide rate.

## Failure modes
- HTTP 400 for malformed/empty conditions, unsafe paths, oversize or invalid cursor/limit.
- HTTP 401/403 for missing Admin role, independent grant or unauthorized target database.
- MongoDB indexStats may be permission denied or unsupported; return status unavailable, not a broken page or a fake zero. Other MongoDB failures propagate for diagnosis.
- Timeouts: narrow the filter or retry. QueryPlanner explains shapes, not real execution latency; do not draw performance conclusions solely from one plan.
- Do not run production DDL or restore as part of this feature's acceptance.

## Acceptance
Unit: permissions; typed DSL fail-close; nested plan parsing; sensitive path/index-name redaction; heuristic candidate bounds. Isolated MongoDB 8 replica set: index creation in fixture only, queryPlanner result matches actual chosen plan, zero returned matching documents, safe output, server pagination and no mutation. Chromium: vi desktop 1280px and en mobile 390px, tabs 4 anchors, queryPlanner Analyze, index usage table, no secret exposure/page errors/horizontal overflow. Static checks, vi/en locales and guide parity, full VPS2 Fast CI. **No Full CI unless requested**; DB5 Draft PR, no automatic merge/deploy. DB4 production Work acceptance stays separate.
