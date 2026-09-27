# QuangIT production deployment (aaPanel + Docker Compose)

## Source of truth

Use a private Git repository and immutable tags. ZIP files are release artifacts, not the primary history.

Recommended flow on `/www/wwwroot/quangit.pro`:

```bash
git fetch --tags
git checkout <release-tag>
npm install
npm run release:check
docker compose build --pull
docker compose up -d
docker compose ps
curl -fsS http://127.0.0.1:3000/api/system/ready
```

Do not deploy when `release:check` fails. Keep `.env` outside Git and never copy secrets into Dockerfile/source.

## aaPanel / Nginx

Keep aaPanel SSL enabled for `quangit.pro`. Reverse proxy HTTPS traffic to `http://127.0.0.1:3000`; do not expose MongoDB publicly. WebSocket upgrade headers are required for Socket.IO. See `deploy/nginx.quangit.conf.example` for the proxy block to adapt inside aaPanel's generated vhost.

## Persistent data

Docker Compose uses `mongodb_data` for MongoDB and `backups_data` for application backups. `docker compose down` keeps named volumes; **never use `docker compose down -v` in production** unless permanent data deletion is intended.

Before host migration, back up both the application backup directory and the Mongo volume/snapshot at infrastructure level.

## Update procedure

1. Create an application backup from Admin and verify it is v2/restorable.
2. Enable maintenance mode.
3. Fetch/checkout the new Git tag.
4. Run `npm install` and `npm run release:check`.
5. Run `docker compose build --pull && docker compose up -d`.
6. Verify `/api/system/health` and `/api/system/ready`, then inspect logs.
7. Smoke-test login/Admin/config/notification.
8. Disable maintenance mode only after verification.

## Application database restore

Restore is intentionally destructive and is Admin-only. Only format v2 (`mongodb-ejson`) backups are restorable.

1. Enable maintenance mode.
2. Inspect the target backup in Admin.
3. Confirm the target is marked restorable.
4. Start restore and type the exact `RESTORE <backup-id>` confirmation.
5. The app creates a pre-restore rollback backup before replacing collections.
6. If restore fails, it automatically attempts rollback from that checkpoint.
7. Maintenance remains enabled after a successful restore. Verify the application before disabling it.

Legacy Phase 11-and-earlier JSON backups are inspect-only because plain JSON did not preserve all BSON types reliably. Keep them as historical snapshots, but create a fresh v2 backup before relying on application restore.

## Code rollback

If a release fails but the database was not changed, keep maintenance enabled and checkout the previous known-good Git tag, then rebuild/restart Compose. If the database was changed, use the corresponding pre-restore backup rather than assuming code rollback also rolls back data.

Never delete the current `.env`, `mongodb_data`, or `backups_data` during a code rollback.
