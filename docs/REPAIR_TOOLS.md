# Repair Center — SR1–SR5

Admin → Advanced System → Modules & maintenance → Repair provides read-only diagnostics,
actor/release/host-bound five-minute plans and background execution. Opening the page
never starts a repair. `repair.read` can inspect catalog, history and results;
`repair.write`, recent authentication and valid CSRF are required for preview/execute.

## Automatic repair overview · 1.187.0

Open **Admin → Advanced System → Modules & maintenance → Repair → Overview**.
The target selector applies to diagnostics and manual repair plans. It does not
change the scope of the following controls.

- With `modules.read`, review observations on the current process, including the failure threshold,
  cooldown, circuit breaker and previous attempts. No recorded observation implies no health verdict.
- With `incidents.read`, review the shared policy and expand automatic outcomes for the last 30 days.
  These counts exclude manual incident work. The recent manual repair list and History cover Repair Center runs.
- With both `incidents.write` and `repair.write`, change the global switch or individual rules.
  Review the draft, save, authenticate if prompted and confirm. Pausing preserves individual settings
  and applies to future attempts. The policy is shared with Incidents and applies across servers.
  Socket updates preserve unsaved choices. If another administrator saved first, reload their policy
  before editing again. A failed audit blocks the change.
- The local `MODULE_AUTO_RECOVERY_ENABLED=false` setting takes precedence over global permission
  to run. This also applies to Redis checks delegated to the automation scheduler.

## Workflow

1. Select a diagnostic count to filter tools, or open Diagnostics & tools and Rescan.
   The search field accepts tool names, descriptions and identifiers, including Vietnamese without accents.
   Rescanning retains filters. Diagnosis is healthy, attention, manual review,
   incomplete, or Storage manifest required. A successful scan is not a healthy system.
2. Preview one supported tool. Inspect candidate evidence, risk, execution host and expiry.
   Changing the target clears the previous scan and plan before the new scan starts.
3. The timer shows how long the approval remains valid. After expiry, preview again and review the new scope.
   Confirm once. Execution revalidates the release, host, actor grants and current scope.
4. Active runs and History preserve task identity after navigation/disconnect.
5. Inspect step log, before/result/after and final verification. Success requires a
   healthy postcondition; remaining invalid Config types/index conflicts are Partial.
   An interrupted execution is Unknown and is never automatically replayed.

Progress represents processing stages and per-model counts, not elapsed-time estimates.
Manual execution history is retained for 90 days. Plans also retain their evidence until
that TTL but execution approval expires after five minutes. History uses cursor pages of
10 and one remote infinite-scroll owner. Shared permission-scoped Socket.IO events
invalidate state; no client polling loop is installed. Submitted writes survive departure;
pending reads, table observers and listeners are disposed.
While waiting for a remote server, the page shows its command status and ID. Refresh
reads that command and the selected repair result without submitting another command.

## Supported tools

- `cache_rebuild`: rebuild process-local caches and verify Config/Permission Engine.
  It does not restart a process or certify every other node's local cache.
- `cache_reconnect`: ping/check Redis through Core Cache. A configured but disconnected
  Redis is not successful merely because memory fallback is working.
- `expired_auth_cleanup`: freeze up to 10,000 expired record IDs with a fixed cutoff.
  Execution rechecks expiry for those IDs. Renewed records and newly expired records
  outside the approved list are preserved. No SecurityQuarantine cleanup is included.
- `missing_indexes`: create missing schema indexes and repair TTL with `collMod`.
  Extra indexes and option conflicts are reported only, including TTL found on an index
  the schema defines without TTL. TTL repair may cause MongoDB to delete expired
  documents; there is no general undo. No `syncIndexes` or index drops.
- `config_repair`: make sensitive exposed keys private; never coerce invalid values.
  Changed scope invalidates a plan. Values/credentials are not returned in evidence.
- `orphan_media_cleanup`: link to existing Storage lifecycle. The old delete path stays
  blocked. Storage requires two observations at least 24 hours apart, the full approved
  manifest, hash/reference/source checks and the original storage permission gates.

Index diagnostics have a 30-second scan budget and per-collection timeouts; any incomplete
scan blocks execution instead of reporting zero issues. Media scanning is delegated to
Storage rather than repeatedly traversing all files on this screen.

## Shared execution and automation

Manual cache repairs acquire `incident:runtime-cache`, the same outer lock used by
Incident Center and Module Auto-Recovery. All manual writes additionally acquire the
existing backup/global operation lock, serializing against backup/recovery and other
repair mutation windows. Lease guards are checked before mutations and between steps.
The existing automatic allowlist, cooldown, circuit breaker and enable flags stay in
place; opening Repair does not enable automation or add destructive automatic tools.
Incident operations retain their existing observation period and recurrence-safe closure.
Required audit admission fails closed before writes for manual, incident and automatic
repair requests. The new page links to the existing incident/automation controls by grant.

No restart, arbitrary shell, Fleet identity/readiness bypass, restore or broad disk purge
is added. There is no universal rollback. Back up affected data before irreversible work;
restore uses the existing reviewed recovery flow. Do not retry Unknown without inspecting
actual state and retained task/audit evidence.

## API

- `GET /api/admin/core/repair`: catalog and bounded diagnostics.
- `GET /api/admin/core/repair/state`: bounded active/recent runs, process status for `modules.read` and global policy for `incidents.read`.
- `PATCH /api/admin/core/incidents/policies` reuses the Incident Center revision check and recent authentication.
- `GET /api/admin/core/incidents/statistics` supplies the optional 30-day breakdown.
- `POST /api/admin/core/repair/:tool/preview`: create an expiring plan.
- `POST /api/admin/core/repair/runs/:run/execute`: `{ confirmed: true }`; returns accepted task identity.
- `GET /api/admin/core/repair/runs/:run`: details; preview internals/digest/record IDs are not exposed.
- `GET /api/admin/core/repair/history?cursor=&tool=&status=`: cursor history.
- Remote execute via `POST /api/admin/repair-dispatch` requires the approved `runId` and `confirmed: true`.
- Legacy `POST /repair/:tool/run` requires an existing matching `runId` and confirmation;
  bare POST no longer changes data. Database Index Health opens the reviewed repair screen.

Migration `20261112_003_repair_center` creates only indexes on the additive `repairruns`
collection. It is explicitly backward-compatible/rollback-safe; evidence survives rollback.
No existing migration checksum or production data is rewritten. Startup uses the normal
migration controller; no maintenance gate is bypassed. Unknown recovery uses the existing
SystemTask recovery interval and checks task leases, never re-enqueuing effects.

## Acceptance

Use test-only `REPAIR_MONGO_URI=mongodb://127.0.0.1:37089/app_ci` and a dedicated
Mongo container/volume. Run the real HTTP/Mongo regression and the Chromium vi/en ×
light/dark × 320/390/1280 matrix, related cache/incident/automatic recovery tests, Admin
guide checker and Fast CI. CI evidence must match the latest PR head. Deployment uses
main CI, trusted lab gates and the existing production release pipeline, followed by exact
runtime SHA, health/readiness and public assets smoke. Full CI requires explicit request.
