# DB4 — Backup posture, two-person document restoration and audit

## Scope
Admin → Advanced System → Database Explorer → choose a database and collection. Metronic v8.2.1 sub-tabs: Backup & retention, Restore approvals, Audit trail. vi/en and auto-paged 80% infinite scrolling. DB1–DB3 remain intact.

## Existing backup subsystem is reused
Full application backups, offsite upload, checksum/manifests, verification by restoring into an isolated MongoDB, checkpoint-before-full-restore, maintenance and system-task tracking already exist in Admin Backups. DB4 only shows a **read-only** inventory of up to 15 local backup IDs and sizes, total count, last verification and snapshot/approval retention. It does NOT create or restore whole-database backups. Operators must verify independent backup validity via the existing Admin Backups module.

## Controlled document restoration
1. Verify current environment, target collection, document EJSON ID and a valid DB2 pre-change snapshot. Important data requires an independent full backup.
2. From DB2 Document History use Request approval to prefill document ID, backup snapshot ID and current SHA revision, or manually enter these fields. Provide a reason of 12–240 characters; HTML/secret key-value pairs are rejected.
3. Server verifies the exact database/collection, snapshot ID, preimage, expiry and current document SHA, then persists a pending request **and pre-approval audit atomically in a MongoDB transaction**.
4. A different account with governance.approve may approve or reject. Self-approval is rejected and each transition has an audit entry in the same DB transaction.
5. An executor with governance.execute **and database.write**, recent auth and CSRF confirms the request. The restore transaction checks the current revision and commits the new document revision, rollback snapshot, audit and completed approval together. A conditional approval update verifies that the approval is still valid and unused.
6. A stale document returns 409 and marks the request failed without changing the document. If storage fails, inspect the approval before retrying. An approved request can still be executed after a confirmed rollback; an executed request cannot be replayed. Reconcile any legacy request that remains executing from an older release.

Statuses: pending → approved/rejected → executed/failed. Records from older releases may still show executing. A request expires after 24 hours or sooner with source snapshot expiration. Approval evidence TTL is 90 days, while original document snapshots expire after 30 days. Existing full-backup retention policy is unchanged. MongoDB TTL deletions are asynchronous.

**Compatibility:** DB4 adds a *separate governed restore path*. Existing DB2 direct restore remains available for legacy use. DB4 does NOT enforce two-person approval on all edits, restores or DB3 index changes. Enforcing a global approval policy should be a separate policy migration with break-glass recovery.

## API and independent grants
- database.governance.read: GET /api/admin/core/database-explorer/governance/overview, /approvals and /audit, all scoped to an authorized database and collection, with bounded pagination and sanitized output. Backup inventory additionally requires backups.read.
- database.governance.request: POST /api/admin/core/database-explorer/governance/request with database, collection, EJSON id, backupId, revision, reason; recent auth + CSRF.
- database.governance.approve: POST /approve or /reject with approvalId; different actor + recent auth + CSRF.
- database.governance.execute: POST /execute with approvalId, also requires database.write; recent auth + CSRF + transactional single-use claim + DB2 revision check.
- All Admin endpoints require authentication. No raw snapshot images or secret fields in approval/audit lists. The DB4 approval collection is protected from direct DB2/DB3 mutation. System MongoDB databases and collections remain protected.

## Operations and incident handling
403: missing independent grant, expired reauthentication or same requester and approver. 409: snapshot/request expired, already used or live revision differs — stop, inspect live document + audit and create a new request only after impact review. Unavailable replica-set transaction: do not bypass atomic audit. Crash during executing: reconcile DB2 document revision, snapshots and audit before further action. No automatic replay.

## Acceptance criteria
Unit: grants and input validation. Isolated MongoDB replica set: safe snapshot request, audit-failure rollback, separate author/reviewer, approved single-use execution, stale revision blocking, preserved secrets never disclosed in metadata. Chromium: vi desktop 1280px/en mobile 390px, Metronic tabs/backup/approval/audit and DB2 snapshot form prefill; no horizontal overflow/uncaught JS errors. Static/i18n/Admin guides, Fast CI, no Full CI. Authenticated production Work browser sign-off deferred. Never mutate production MongoDB during deployment smoke.

## UI3-26 list lifecycle

Approval and audit tables use App.ui.remoteTable cursor paging, 10 rows per request and 80% scroll. A failed page offers Retry without advancing the cursor; tab changes abort and discard stale responses. Refresh reloads approvals. These lists retain explicit refresh/reopen behavior, not realtime subscriptions. Backup posture remains a bounded latest-15 summary. See UI3_ADMIN_ACCEPTANCE.md for evidence and remaining work.
