# Migration Phase 13 — Final QA and v1.0.0

- Audited critical Auth, 2FA, Settings, Admin, Config, Cron, Backup/Restore and Notification wiring.
- Removed unused legacy `public/admin` implementation.
- Fixed `.env.example` Mongo hostname mismatch.
- Added release-hygiene unit tests and critical-flow E2E structural tests.
- Versioned the application as `1.0.0`.
- `release:check` now protects version, single Admin implementation and Compose/env Mongo consistency.

## Deployment note

The sandbox cannot run Docker or install runtime dependencies from the network. On the target server, run `npm install`, `npm run release:check`, `npm run test:integration`, and `docker compose config` before production cutover.
