# Migration Phase 5

Implemented:
- Admin dashboard page and API summary.
- User listing and admin updates for role/status/active/login permission.
- Self-lockout protection for administrators.
- Existing Config CRUD exposed in admin dashboard.
- Portable MongoDB JSON collection backups with manifest.
- Source tar.gz backup excluding backups/node_modules/.git.
- Persistent MongoDB CronJob model.
- Cron scheduler initialized after MongoDB/config startup.
- Daily backup job seeded disabled by default.
- Admin APIs for cron create/update/delete/run-now.
- Banking remains excluded.

Operational note:
- Backups are written under project /backups. Mount this directory as a Docker volume for persistence across image replacement/deployment.
