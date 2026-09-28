# Phase 10 — Admin v2, Audit Trail & Operations

- Replaced the monolithic inline Admin page script with `public/assets/js/admin.js` using event delegation and lazy tabs.
- Added operational Admin UI for users, typed configs, backups, cron jobs and audit history.
- Added `AuditLog` and a best-effort audit service. Audit failures are logged but never make the primary admin operation fail.
- Audited user updates, config create/update/delete, backup create/prune, and cron create/update/run/delete.
- Sensitive metadata keys (passwords, tokens, secrets, API keys, cookies, sessions, OTPs) are recursively redacted before persistence.
- Added cursor-paginated `/api/admin/audit` endpoint with action/resource/actor filters supported by the backend.
- Added Mongo indexes for audit history queries.
- Added frontend and audit regression tests and kept vi/en locale parity.
- Banking functionality remains excluded.
