# Storage Lifecycle — R7, core 1.47.0

Implemented 2026-10-09. Admin → Hệ Thống Nâng Cao → Storage contains the lifecycle panel. All writes require storage.write; storage.read can inspect reports. Long scans/copy/purge/activation/rollback verification reuse Job Queue, SystemTask, Audit and the shared Mongo storage lease. Socket core:storage refreshes reports, including while settings contain an unsaved draft; no polling.

## Storage boundaries

| Resource | Single host | Multiple hosts | Access |
| --- | --- | --- | --- |
| Public media, /uploads/avatars and /uploads/site/** | Local uploads or S3 | S3, or an actual shared local filesystem with STORAGE_SHARED_LOCAL=true | Public media only |
| File Manager private bytes | Mongo ManagedFile buffer | Same Mongo authority | Owner queries; explicit folder/file share, password and optional expiry |
| Mutable addon-data | Existing native files / addon Mongo | Operator must provision shared mutable storage and ADDON_SHARED_STORAGE=true | Addon policy |
| Custom assets | public/custom | Operator must provision shared files and CUSTOM_ASSETS_SHARED=true | Existing draft/publish policy |

Docker named volumes on distinct VPSs are separate. These flags are assertions, not provisioning or proof of multi-VPS readiness. Local public media is rejected for reads/writes when CLUSTER_EXPECTED_NODES > 1 without STORAGE_SHARED_LOCAL=true. The report marks addon/custom files blocked when shared storage is not asserted; R7 does not implement a load balancer or a remote custom-assets driver. Keep production expected nodes at 1 until actual cross-host storage and R8 rollout are verified.

Private File Manager quotas remain 10 MiB/file, 100 MiB/account and 200 items, with addon lease serialization of mutations and owner-bound queries. Private bytes never enter public media migration or purge. Example File Manager 1.3.1 adds expiry editing and requires core >=1.47.0. Existing 1.3.0 installations retain their version until a targeted addon update. Host share lookup and password verification enforce expiresAt even for cached policy objects; expiry denies guest access without deleting the owner's file or relying on TTL. Existing shares without expiry remain valid.

## Dry-run and purge

A queued scan inventories local and remote files (up to 10,000 entries, up to 100 MiB/file), computes SHA-256 and reconciles references in User.avatar, Config values, SiteLayout draft/published/history and SiteLayoutVersion. States include referenced, orphan, missing, checksum_mismatch and unclassified. Namespaces other than avatars/site are unclassified and cannot be migrated or purged automatically.

Scanning reads media; it only writes bounded observations/report metadata. An orphan becomes eligible after two scans at least 24 hours apart and a file modified time older than 24 hours. A changed content/fallback hash gets a new observation identity. Referenced files reset their observations; observations expire after 30 days. Manifests are durable and are not automatically deleted.

Prepare purge from the latest completed scan of the current storage revision. Only eligible orphan entries enter the manifest; checksum mismatch and missing entries are excluded. Inspect file count, sample URLs, checksum and target. Type the manifest UUID to authorize purge; API requires both UUID and exact manifest checksum.

Immediately before each deletion, recheck actor permission, configuration revision, references, current checksum and file age. Remote deletion requires the original ETag and a conditional If-Match request; a provider that rejects this feature fails closed. Local fallback checks its own manifest checksum. A failure stops subsequent entries; earlier verified deletions remain completed. Resume rechecks remaining/absent files rather than guessing a transaction rollback. No source generation or old bucket is automatically garbage-collected. The legacy Repair Tools orphan cleanup is disabled and redirects operators to a persisted lifecycle manifest.

Reference rechecks protect changes observed before deletion. There is no cross-resource transaction locking every Config/layout/user write with an object delete: stop concurrent publication/reference edits during a purge. Do not treat a dry-run snapshot as authority to delete unclassified addon/custom content.

## Migration and cutover

1. Enter proposed driver/endpoint/region/bucket/prefix/key in the existing settings form. Choose Prepare migration target from settings form, rather than Save settings for an active target identity change. Blank keys preserve current keys.
2. Run Copy / resume on the prepared plan. Persist the complete source manifest before the first write, then checkpoint each verified file. Source bytes remain intact. Local targets get a fresh hidden generation under STORAGE_ROOT/.r7/<UUID>.
3. Inspect verified counts and failures. A failed target request, unexpected destination object, checksum conflict or changed source inventory stops the operation. Resuming first compares the full source manifest and existing destination bytes; it never overwrites a conflict.
4. Activate verified target by typing the manifest UUID. Verification is queued with a SystemTask rather than held inside HTTP; under the shared lease, reread source and destination inventories/checksums and check target read/write/delete health and actor permission again, then record a crash-safe transition intent before atomically writing one Config storage_active_target object.
5. Verify the same /uploads/... URLs and owning module behavior. Source remains available for verification or a reverse migration. Stored target credentials are individually encrypted using TOTP_ENCRYPTION_KEY; reports expose no plaintext or ciphertext credentials.

Supported: local → S3, S3 → fresh local generation, S3 → distinct bucket/prefix/endpoint and local → fresh local generation. A destination matching the active S3 identity is rejected. Missing referenced media or unclassified namespaces block migration. S3 inventory includes effective local fallback at the source; destination verification is remote-only, so a missing object cannot be hidden by the source filesystem.

After a process stops, wait for its 120-second storage lease to expire, inspect Job Queue/SystemTask, then resume the same manifest. If interrupted during target activation/rollback, media mutations and new plans/settings are fenced until the same transition action is retried. Pending transition records remain visible even beyond the latest 20 reports. Recovery recognizes an already committed pointer by its exact encrypted-object revision. Do not remove the pending record or lease to bypass recovery.

The separate rollback action requires both source and active target to still match the original manifest. New uploads, deletions or content changes after cutover block this shortcut. Prepare a fresh reverse migration to retain those changes. Rolling back source code to before 1.47.0 also requires restoring compatible storage settings and media; older code cannot interpret an active generation pointer.

## Configuration and backup

No new service, public port or dependency is required. Existing S3 keys/encryption and Mongo authority are reused. storage_active_target is a non-public Config object and takes precedence over legacy storage_driver/storage_s3_* keys after the first lifecycle cutover. Manage active keys in Storage settings; Credential Center shows the authoritative masked active keys and prevents rotation of an obsolete legacy key.

Preserve the entire STORAGE_ROOT including hidden .r7 generations, Mongo Config/manifests/private files and the original TOTP_ENCRYPTION_KEY when moving VPS or restoring. Local core backup archives include the uploads tree; remote objects still require separate provider backup/versioning. Do not delete retained generations merely because they are hidden. Do not edit the active pointer by hand.

Inventory is bounded and checksum verification streams; one copy buffers one file up to 100 MiB. Run one storage task at a time on the 2 vCPU/~2 GiB VPS. No live provider was configured or production data migrated as part of developing R7.

## Executable evidence and limits

VPS isolated Mongo/container checks:

- storage-lifecycle-mongo.test.js: actual SIGKILL after remote PUT, durable manifest/abandoned lease, resume, target access failure/source retained, tampered target rejection, interruption before/after atomic pointer write/write fencing/recovery, reversible unchanged target, post-cutover upload blocking shortcut rollback, S3 retarget, fresh reverse local generation, stable URL and hidden generation denial.
- Two Node processes with distinct roots and one isolated Mongo/S3-compatible fixture: upload at A/read at B without local bytes on B. This demonstrates protocol behavior, not an actual cross-VPS provider certification.
- Scans, references/missing/unclassified, two observations/grace, approved purge, added reference and changed checksum blocking deletion, read-only grants, conditional S3 deletion with an ETag mutation after verification, active-credential authority and disabled legacy cleanup. Test-only clock/lease advancement avoids waiting 24 hours/120 seconds; production timings are unchanged.
- storage-private-files-mongo.test.js: actual addon API/public download routes, cross-owner denial, folder bounds, password/expiry, owner file retained after expiry, quota race and upload cap. The fixture substitutes account/addon availability middleware; it does not certify a new public authentication flow.
- object-storage-mongo.test.js retains signed SDK transport, masking/encryption, S3 error/conditional copy, GET/HEAD/range/ETag/fallback/PWA and storage lease coverage.
- Unit checks cover target encryption/revision, order-independent manifests, local generation/symlink/conflict and expiry independent of TTL. Browser Object Storage covers live Admin/session/CSRF/socket, cancellation, prepared scan, dirty fields, reader grants, mobile and vi/en.

Fast CI must complete successfully on the exact PR head before merge. Deploy health/readiness/runtime SHA/provider smoke must match the merged release. Full CI is only on an explicit owner request and was not requested for R7. R8 is not started. R3 full DR remains blocked; no remote backup or multi-VPS production certification is claimed.

VPS validation: 535 unit cases (532 PASS, 3 PHP-dependent cases skipped because the helper image lacks PHP); final related unit/Mongo checks 15/15 PASS and Admin browser 1/1 PASS. Static checks, locale parity, full formatting check and release hygiene PASS. GitHub Fast CI runs its own exact-head checks, including PHP on the Ubuntu runner; these counts are local evidence, not a Full CI run.

## R7 job fencing — 1.47.1

Storage jobs inherit the Job Queue abort signal and lease assertions through awaited I/O. Timeout, lease loss or worker shutdown stops subsequent copies/deletes and pointer publication; open checksum/media bodies are closed. An already sent provider request can finish. Retained source bytes and immutable manifests allow explicit resume with checksum/reference/age verification. An aborted transition intent remains fenced until the same transition is recovered. This does not add cancellation of an already running job through the Admin API (queue cancellation remains queued/retry only).

Validation: isolated Mongo/S3 fixture tests exercise abort after first PUT, stopped activation between saved intent and pointer write, abort during first DELETE and explicit resume; unit tests interrupt a stalled body and check independent concurrent contexts and both leases. No Full CI was dispatched.
