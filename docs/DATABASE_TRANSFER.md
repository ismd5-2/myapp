# Database import/export

Admin → Advanced System → Database Explorer → Import / Export database.
Choose all collections for database data or one/subsets of collections, then select
all fields or individual top-level columns independently for each collection.
Nested objects stay intact. Export is canonical MongoDB Extended JSON. The field
catalog samples 100 records per collection; All fields includes unsampled fields.
Import accepts the exported bundle or a plain JSON array for the opened collection.
The selected Explorer database is always the destination, never the file label.
New collections in that authorized database can be populated.

Export/import require independent database.export / database.import grants, recent
authentication, Admin device trust and CSRF on POST. Export grants raw confidential
field access: do not give it to metadata-only readers. Delegated import retains
DB2 protected-collection restrictions. System databases/views are excluded.

Import is insert-only with preview and exact target-name confirmation. A preview
is bound to owner, selected fields, payload digest and target for ten minutes.
The conflict count in preview covers duplicate IDs and IDs already present at
the destination. Other unique indexes and validators are enforced on apply.
Any write/unique/audit failure rolls back the entire import transaction. Concurrent
or lost-response retries on a successful preview return the existing receipt.
Field/file changes require a new preview. Omitting _id generates new IDs and may
break references. No automatic overwrite, deletion or full database restore occurs.

Empty selected collections are created at the destination when absent, within the
same import transaction. Export keeps the original BSON types in canonical
Extended JSON.

Limits: 16 MiB JSON request, 20,000 records and 500 collections per transfer. Oversize
exports fail without emitting a partial file. MongoDB replica-set transactions are
required. Existing collection indexes/validators remain active; new collections
receive only MongoDB defaults. Indexes, MongoDB accounts, Redis, uploads and host
configuration are not in the export. Keep managed backups for disaster recovery,
large databases and rollback. This feature is a selective data transfer tool.

APIs under /api/admin/core/database-explorer/transfer:
GET catalog?database=…, POST export {database,selection}, POST preview
{database,bundle,selection}, POST apply with the same data plus previewId and
confirmDatabase. selection maps collection names to null (all fields) or a nonempty
array of exact top-level field names. Preview metadata stores no document payload;
TTL deletes receipts after expiry. Cache-Control: no-store on every response.

Verification uses disposable MongoDB replica-set fixtures, permission/validation
unit tests and UI checks. Never use production data for import acceptance.
