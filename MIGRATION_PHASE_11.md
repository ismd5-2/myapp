# Phase 11 — Migration Completeness & Release Workflow

- Audited the migrated non-banking feature set and recorded explicit DONE/PARTIAL/DEFERRED/EXCLUDED status in `MIGRATION_COMPLETENESS.md`.
- Added dynamic maintenance mode using Config (`maintenance`, `maintenance_retry_after`). Admins, admin APIs, logout, liveness and readiness remain available during maintenance.
- Added localized maintenance page/API behavior with HTTP 503 and Retry-After.
- Added maintenance regression tests.
- Added `CHANGELOG.md`, `RELEASE.md`, stronger `.gitignore`, semantic checkpoint version `0.11.0`, and `npm run release:check`.
- Git is now documented as source-of-truth; ZIP is a checkpoint/release artifact.
- Safe backup restore is deliberately deferred to Phase 12 rather than introducing a destructive restore path without dry-run/rollback protections.
- Final E2E/security QA remains Phase 13.
- Banking functionality remains excluded.
