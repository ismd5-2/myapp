# Database Manager — Clear collection documents safely

Admin Dashboard → Hệ thống nâng cao → Quản lý Database → choose database and collection → Documents → **Xóa toàn bộ dữ liệu**.

## Safety contract

- Deletes documents, never drops collections or indexes.
- Only full Admin accounts with database.delete and a fresh authentication may execute. Preview requires database.documents.read; download requires database.delete. Admin CSRF/auth middleware applies.
- Requires exact typed collection name, count preview, and two confirmations.
- Business-critical and registered Mongoose collections are denied regardless of Admin editing privileges; append-only vpsevents is explicitly eligible alongside unregistered custom collections.
- At most 100,000 documents and 256 MiB uncompressed backup bytes per operation; large collections require separate maintenance.
- Gzip Extended JSON Lines pre-deletion archives are written under /app/backups/database-collection-clear on the persistent backups_data Docker volume, with restrictive 0700 directory and 0600 file permissions. Files contain original unmasked secrets. Archive SHA-256, backup ID, and deletion counts are recorded in Audit Log.
- Deletes only backed-up IDs in 200-document batches; newer records are not included. For vpsevents the preview provides a timestamp cutoff, excluding newly written events.
- MongoDB per-collection lease blocks concurrent clears. Audit creation and successful durable backup occur before deletion.
- Backup/audit failure before deletion leaves data intact. Failure mid-delete can leave partial deletion with audit status partial_failure; manual restore from backup is needed.
- Custom collections being actively modified should be paused during cleanup; concurrent in-place updates cannot be atomically protected by this maintenance operation.
- Download archives for offsite retention, treat backups as secrets, and manage retention manually. The archive is not a full-database point-in-time backup.

Deploying this change never clears any records automatically.

## Preview permission UX and driver compatibility (2026-11-03)

The read-only preview responds with allowed=false and a machine-readable reason
(protected, admin_only, empty, too_many, too_large) for restricted collections.
The Admin Metronic UI keeps the destructive button hidden by default, only
revealing it after an affirmative preview. The reason is shown inline without
duplicating permission-denied toast notifications. It also hides the button
when database.delete is missing.

MongoDB Node driver v6+ does not expose Collection.stats(). Preview uses
db.command({collStats: collection, scale: 1}) with a bounded timeout; if
collection statistics are unavailable, it returns estimatedDataBytes=null.
Actual backup streaming always enforces the 256 MiB limit before deleting.
