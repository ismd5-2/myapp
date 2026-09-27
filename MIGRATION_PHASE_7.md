# Phase 7 - Production hardening and audit

## Added
- Security headers middleware without a new dependency.
- In-memory scoped rate limiting for authentication and sensitive auth flows.
- Shared validation helpers for text, integers, enums, ObjectIds and safe regex search.
- `/api/system/health` liveness and `/api/system/ready` readiness endpoints.
- Docker healthchecks for Node and MongoDB; app waits for healthy MongoDB.
- Backup retention (`BACKUP_RETENTION_COUNT`, default 14) and manual admin prune endpoint.
- `npm run check` static project sanity check.

## Improved
- CSRF is skipped for explicit Bearer/API-key requests when no auth cookie is present; browser cookie flows remain protected.
- Admin search escapes regular-expression input and admin mutations validate IDs/enums/text.
- Self-admin protection also covers status and login permission.
- Backup exports MongoDB with a cursor instead of loading whole collections into RAM.
- Failed partial backups are removed; `.env` is excluded from source archives.
- Cron jobs use an atomic running lock to reduce duplicate execution and validate daily HH:MM schedules.
- Request logging no longer records query strings, preventing reset/verification tokens from leaking into logs.
- Request completion debug logs include status and duration using the same request ID.
- Removed stale `package-lock.json`: it predated Nodemailer/QRCode/Socket.IO and was no longer a truthful lock. Docker continues using `npm install`; generate a fresh lock on a networked development/server environment later.

## Notes
- The in-memory rate limiter is appropriate for the current single Node container. If the app is scaled to multiple Node replicas, replace it with a shared Redis-backed limiter.
- Health endpoints intentionally expose only minimal state and no secrets/database details.
