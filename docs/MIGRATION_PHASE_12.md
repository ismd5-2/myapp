# Phase 12 — Production deployment + safe restore/rollback

- Backup format v2 uses MongoDB Extended JSON NDJSON to preserve BSON types.
- Legacy plain-JSON backups are inspect-only and cannot be destructively restored.
- Admin backup inspect and restore endpoints/UI added.
- Restore requires maintenance mode and exact backup-specific confirmation.
- A full pre-restore rollback backup is created before destructive database writes.
- Failed restore automatically attempts rollback and records structured logs.
- Maintenance remains enabled after successful restore until explicit admin verification.
- Production deployment/rollback guide for aaPanel + Nginx + Docker Compose added.
- Nginx WebSocket reverse-proxy example added.
- Docker production hardening expanded without exposing MongoDB.
