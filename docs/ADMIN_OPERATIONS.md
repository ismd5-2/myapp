# Admin Operations — ISMD5 1.68.0

AD1–AD6 implement the owner-approved batch from PR #290. Development is isolated on VPS2. Merge/deployment evidence belongs to the release PR; local fixtures do not certify production or HA. The Android applications and Leader Scanner source are excluded.

## Web CPU

From 1.140.1, periodic overview samples and manual health refreshes read the backup directory listing, metadata of the newest backup, the stored drill result and the coordinator heartbeat. A successful drill refers to the backup tested at that time. Use the recovery workflow to verify a specific backup.

After checking the running SHA and readiness, sample CPU and open files for `node server.js` across several refresh cycles. Health sampling alone should open no backup NDJSON or compressed archives. Record active backup, verification and deployment jobs separately. Run heavy tests on a separate development machine or GitHub-hosted Actions to keep CPU available for live requests.

## Screens and permissions

| Screen | Entry | Grant |
| --- | --- | --- |
| Operational Overview | `/admin`, `/admin?tab=overview` | Sections follow their existing grants |
| Capacity Center | `/admin?tab=core&coreTab=vpsCapacity` | `capacity.read`, changes `capacity.write` |
| Redis Inspector | Advanced → Cache | `cache.read`; values `cache.inspect`; changes also `cache.write` |
| Database Performance | Advanced → Database | `database.performance.read` |
| Git/drift/private staging | Inline source editor | `layout.code`; staging also `capacity.write` |
| Browser Storage | Advanced → Data → Browser Storage | `storage.read`; local changes `storage.write` |

Full Admin retains unlimited application editor input. Native Mongo document limits, browser origin quota, history/collector budgets and container resource limits still describe actual system capabilities. Table-record editing uses the shared record modal. Workspaces, settings and source/Layout editors remain inline. All routes inherit existing trusted-device entry verification, CSRF and audit; a familiar verified device is not asked for its password again per operation.

## Shared collection and history

Overview has eight priority cards, service status, resource/API charts, incidents, task/database/cache/backup/release details and collapsible business cards. Analytics and old deep links remain available. Pause affects only the current viewer. App.socket handles updates; HTTP loads initially and once after reconnect/resume. A generation and server boot/sequence prevent old acknowledgments from replacing a newer view. A failed source preserves other sections and becomes unavailable/stale rather than zero/healthy.

| Source | Interval | Scope / caveat |
| --- | --- | --- |
| Health, SLO, cache, job-worker heartbeat | 5 s | Existing application/service sources; process/container scope is explicit |
| Redis INFO/slowlog | 30 s | Server counters; arguments never emitted; no MONITOR |
| Tasks, incidents, outbox | 30 s | Bounded summaries, existing grants |
| Host, DB performance/health, source, release | 60 s | Host collector shared fleet-wide, maximum two concurrent SSH sessions |
| Directory attribution, backup | 300 s | Directory paths have per-command deadlines; overlapping estimates are not additive |

Each source has one in-flight promise and a 2.5 s presentation deadline. Underlying bounded work may complete later; it cannot spawn a new queue every tick. Freshness normally expires after three missed intervals. Host commands do not collect process arguments or arbitrary environment values. Missing permissions/topology/provider configuration is distinct from a measured outage.

New central history uses nine fixed streams: eight host slots and one overview/Redis stream. Each has 288 five-minute slots (24 h) and 720 hourly slots (30 days), 9,072 records total; numeric payloads are capped at 4,096 bytes each, a 37,158,912-byte raw payload ceiling, plus BSON/index overhead. Fixed IDs enforce the record ceiling independently of delayed TTL deletion. Older writers cannot replace newer ring-slot data. Database performance has a separate 288-slot/24 h ring and an 8 KiB payload ceiling. Writer failure does not stop realtime collection. Browser charts retain at most 720 points; persisted history uses cursor tables.

API percentiles merge histogram counts, not averages of p95s. Rates declare their window/denominator. Host CPU is derived from counters with boot reset; forecasts require twelve samples spanning six hours. Redis server hit rate uses deltas from one run ID and resets on restart/counter reset; application L1/L2 metrics retain their own scope. A Redis hit rate is not an application hit rate.

## Fixed host helper

Managed Add/Edit-Rebuild/Detail/Delete and multi-VPS admission are implemented; see [VPS_LIFECYCLE_AUTOMATION.md](VPS_LIFECYCLE_AUTOMATION.md). From1.69.7, Overview discovers active managed registrations directly and reuses their pinned managed key for read-only host snapshots. No duplicate credentials or manual history slots are created. Labels and completed deregistration propagate over the existing socket collector; environment filters and capacity.read still apply. Host measurements remain shared60-second samples, while catalog invalidation appears on the next5-second Overview update. Virtual managed rows have current CPU/RAM/disk readings and in-memory trends, without borrowing another host's persisted history. The following manual enrollment remains available for Capacity Center/staging operations.

Primary reads reuse the pinned existing update bridge. For another VPS, create its record in Capacity Center, independently check its OpenSSH SHA256 fingerprint and install only the returned public key. The application generates and encrypts its private key; never export it. Host registration is limited to seven custom slots plus primary. Host edits use revision checks.

Install verified copies outside the writable checkout, owned by root:

```sh
install -d -m 0700 /www/server/app-update
install -m 0600 scripts/admin-disk-usage.py /www/server/app-update/
install -m 0600 scripts/admin-operations-agent.php /www/server/app-update/
install -m 0600 scripts/admin-operations-source.php /www/server/app-update/
install -m 0644 scripts/admin-staging-runtime.cjs /www/server/app-update/
```

The authorized_keys entry uses `restrict,command="/usr/bin/php /www/server/app-update/admin-operations-agent.php"` followed by the generated public key. The helper accepts only the fixed `admin-operations <action>` protocol, not a shell. Required host tools include PHP7.4 or later, timeout, Git, Docker CLI/daemon, curl, tar, df, du and getconf. SSH outputs and runtime commands have deadlines/byte budgets. Root-owned `/www/server/app-update/admin-operations.json` selects the repository/reserves; receipts default to `/www/backup/app-updates/admin-operations` with mode0700/0600.

Capacity reservation holds requested disk/RAM plus independent minimum reserves (1 GiB disk, 256 MiB RAM). Deploy requests 2 GiB disk for up to one hour and releases it on exit. The fixed reserve is a fallback until measured build peaks exist; it is not a guarantee for every dependency build. New staging reserves 1 GiB disk/960 MiB RAM. Existing backup/Docker job engines retain their existing preflight; they are not retroactively certified as consumers of this new lease API.

Cleanup is preview → select exact managed untagged image IDs → confirm → execute. The worker rechecks references, digest/tag protection, preview TTL and active leases. Docker performs its final reference check without force. Volumes, uploads, database/Redis data, backups, worktrees, tagged rollback images and build cache without exact identity are protected. Estimate and actual free-space delta may differ. No global image/builder/volume prune runs during deployment.

## Disk insights

Open VPS & Capacity Center and choose the per-disk button next to the host reading.
Use the existing capacity.read grant. Only capacity.write can open a cleanup preview.
This view does not release reservations or start deletion. The eligible image estimate
can exceed the space reclaimed when images share layers.

Start with one enrolled Linux host. The primary release installs both files above.
For individually enrolled hosts, install the same verified files with PHP and
/usr/bin/python3 (Python 3.9 or newer). Fleet registrations that only appear in
Overview continue to use lightweight snapshots. Keep the existing SSH restrictions.

Set diskInsights to the JSON boolean true in the root-owned file
/www/server/app-update/admin-operations.json, preserving every other setting.
Unset that key or set it to false to revert to the original collector on the next
poll. Never pass a directory or a switch from the browser. If reverting code, disable
the option first, then use the previous verified release. No database migration is needed.

The 60-second collector reuses a shared measurement for five minutes. It replaces
the old overlapping directory estimates while enabled. A scan reads metadata for
up to 250,000 entries and eight local filesystems, with a 3.5-second soft deadline
and five-second process timeout. A nonblocking host lock prevents concurrent scans.
The 20 GiB marker is a display threshold only. Times older than 15 minutes or an
offline host are marked stale. Unknown values display a dash.

- Count allocated blocks once per device and inode. A file linked across groups is
  assigned to the first group in backup, MongoDB, files, logs, cache, Docker order.
  Count logical lengths separately. Copy-on-write extents, filesystem compression and
  concurrent writes can affect estimates. Actual free space comes from the filesystem.
- Include local backup storage, named Docker volumes identified by known container
  destinations, local MongoDB, system and website logs, cache, BuildKit, Docker and
  containerd. Inventory covers up to 32 containers. Other volumes, unsupported or
  remote storage, unrelated directories and unseen bytes stay unclassified. No R2
  object sizes are added. Never traverse symlinks or descend through nested mounts.
- Store totals only in disk-usage.json and disk-hours.json under the protected
  operations state directory. The second file keeps one point per hour for up to
  169 hours. Require a matching host, boot, filesystem and scope with a point
  within an hour of 24 hours or seven days ago. Do not estimate incomplete groups.
- Before expansion, test a temporary 1 GiB file with two hard links using
  DISK_USAGE_GIB_TEST=1 python3 -B test/unit/admin-disk-usage.test.py. Compare two
  30-minute windows with the same probe rate. Pause if API p95 increases over 5%,
  host CPU increases over two percentage points or a serving node drops out.
  Verify the disabled state and unchanged backup, lease and cleanup protections.

## Private staging

Only a custom host with the staging role is eligible. Root configuration must explicitly enable staging, select a repository and pin an approved image/dependency graph:

```json
{
  "repository": "/opt/ismd5/worktrees/admin-operations-runtime-main",
  "stagingEnabled": true,
  "stagingAllowFetch": true,
  "stagingOrigin": "http://localhost:3000",
  "stagingImage": "sha256:<approved-image-id>",
  "stagingLockSha256": "<dependency-graph-digest>",
  "diskReserveBytes": 1073741824,
  "memoryReserveBytes": 268435456
}
```

Compute the graph pin with the installed helper's `aoLockDigest()` from the exact lockfile used to build the approved image. Only root release-version fields are ignored; resolved packages, integrity hashes and dependency settings remain pinned. Missing images or changed dependencies fail closed. Mongo7 and Redis8-alpine must already exist locally (`--pull=never`). `stagingAllowFetch` permits fetching a forty-hex object only from this repository's configured origin; it never checks out a caller-supplied ref/URL or changes production HEAD.

Start accepts an owner-scoped client receipt ID and a 60–3600 s TTL. The UI retains Status/Stop after a lost response; Resync recovers the owner's receipts after reload. Another owner cannot read/stop the session. The snapshot includes runtime code/assets and two public PWA certificate manifests, without .env, private keys, uploads, installed addon data, APK source or ignored host files. Symlinks are rejected. Read-only source/root, no-new-privileges, dropped capabilities, bounded PIDs/CPU/RAM and an internal network contain the instance. Mongo, Redis, public/uploads and addon data use dedicated tmpfs volumes. Fresh sandbox-only credentials and maintenance migrations initialize only the verified empty `staging_<id>` database. Production migration approval is unchanged.

There are no published host ports. The receipt returns a private container address/3000 and its canonical loopback origin for an operator-owned SSH local forward. Default access is http://localhost:3000; root may set stagingOrigin to a localhost/127.0.0.1 HTTP origin with a port1024–65535 when that local port is occupied. Forward that exact local port to the receipt address:3000. APP_URL follows this origin so cookies, CSRF, preview assets and Passkey origin checks use the same port. A ready status requires the application's actual `/api/system/ready`, not merely a running container. Staging is a clean environment for branch code; it does not reproduce production data/configuration/provider credentials or certify provider behavior.

Install an independent root systemd oneshot with `ExecStart=/usr/bin/php /www/server/app-update/admin-operations-agent.php --reap`, and a timer with `OnBootSec=1min`, `OnUnitActiveSec=1min`, `Persistent=true`. Set a bounded service timeout and inspect its journal. The reaper scans all receipts, removes expired failed/running sessions by exact labels, then releases their capacity. Docker unavailability preserves the lease for retry. The app/browser need not be open. Stopped receipts expire after a day; admission bounds receipt growth. Do not enable staging without this timer.

## Database and recovery boundaries

Command monitoring stores bounded query shapes with typed placeholders, never literal query values. Current operations are limited to the authenticated Mongo user's scope and twenty active operations. Replica/oplog inspection can be standalone, permission_denied or unavailable. The collector never enables profiling, runs executionStats or kills operations.

Backup success, checksum verification, offsite verification and full-service restore evidence are separate. Existing backup verification does not prove restoration of all services/volumes/keys. **Recovery/PITR remains BLOCKED** until consistent base backups, continuous oplog/archive retention, encrypted offsite copies, timestamp recovery and a measured full-service restore drill establish RPO/RTO and rollback compatibility. R8/HA remains PAUSED; two host readings and private staging do not establish failover.

## Browser storage boundary and rollback

The tool operates only on the current origin/profile/browser. local/session records use value CAS; JSON edits are validated. IndexedDB uses transactional CAS, typed keys and immutable inline keys; unsupported structured objects remain read-only. Cache/SW destructive actions have separate offline-impact confirmations. Export contains only selected records and redacts sensitive values. Diagnostics requires purpose/consent/expiry, accepts only numeric metadata and remains owner-scoped. No remote token/value collection or cross-device deletion exists.

Reconnect preserves user preferences, drafts, pending/idempotency data and offline caches. Schema version refers to Inspector metadata, not a migration of arbitrary app/third-party storage. Browser quotas and blocked APIs are reported as actual capabilities.

Rollback follows the normal previous-image/source release procedure. Preserve runtime data/keys and the current/previous images first. New Mongo/history collections may be left additive; do not delete them to force rollback. Disable the collector using `ADMIN_OPERATIONS_ENABLED=false` if needed, and stop owned staging sessions before replacing the root helper/runtime image. Verify health/readiness, runtime SHA and provider smoke on the resulting release. Exact-head related/Fast CI is required; Full CI remains owner-invoked only.

## Acceptance snapshot — 2026-11-01

VPS2:1,229/1,229 unit tests PASS, zero failures/skips; five focused integration suites PASS (Mongo/Redis/HTTP/socket, cleanup with real Docker references/leases/expiry/replay, Redis ACL/half-open/slowlog, Studio ACL/preview and repeated asset builds). Both authenticated browser matrices pass twelve vi/en × light/dark ×320/390/1280 cases. Two-host pinned-SSH measurements and private staging ready/owner/isolation/TTL teardown are recorded outside source with synthetic fixtures. Production host PHP7.4 successfully reads branch/PR metadata with the existing host-only GitHub token. Exact-head CI, merge and deployed version/SHA/readiness/provider evidence belong to the release PR.

The lockfile audit currently reports five moderate package findings inherited from the baseline (gaxios7.1.3, gcp-metadata8.1.4, glob10.5.0, minimatch9.0.9 and rimraf5.0.10), zero high/critical. Two underlying advisory families propagate through those packages. The compatible package-manager fix does not change/resolve this graph; no forced major override is applied. The dependency inventory exposes the timestamp, affected ranges and advisories for review. This release does not claim a zero-finding dependency audit.

## Code Editor Preview

Code Editor Preview dùng một lease Private Staging có owner, SHA, dữ liệu thử, network Docker nội bộ và reaper hiện có. Phiên có root filesystem chỉ đọc và source mount chỉ đọc. Host helper chuyển revision đã chuẩn bị qua một con trỏ trong thư mục nguồn. Network riêng có quy tắc INPUT cho bridge của phiên để chỉ nhận trả lời kết nối host đã khởi tạo. Docker không publish cổng web, MongoDB hay Redis của instance. Kiểm chứng đường truy cập ngược từ container thử đến host trước khi bật trên Production.

Cấu hình thêm `editorPreviewEnabled`, `editorPreviewOrigin` và `editorPreviewAccounts` vào tệp host admin-operations bằng quy trình cấu hình đang dùng. Giá trị mặc định là tắt. Origin HTTPS phải khớp vhost xem trước và cấu hình trên app chính. Tài khoản là ID 24 ký tự của admin được bật. Dùng image và pin dependency Private Staging như trên. Quản lý quyền xem trước từ Code Editor, qua tuyến riêng của host primary. Tuyến Private Staging thông thường tiếp tục xử lý staging host đã đăng ký.
