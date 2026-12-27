# R6 — Addon compatibility and containment (core 1.46.0)

## Report and package identity

Admin → Addons → **Tương thích & trạng thái node** loads a read-only report once per click; no browser polling. Authenticated admin API: `GET /api/admin/addons/compatibility`. Installed packages and checked-in examples report core range, version, dataVersion, capabilities, content hash and execution mode. Installed rows additionally expose immutable ZIP digest, health/update history, backup reference and each node's package readiness. Reports do not upgrade packages.

From core 1.172.1 the report reuses inspected example metadata by content digest within the running process. Changes to shared inputs invalidate the corresponding entries. Each report reads installed packages and node state from MongoDB. An older revision outside the current core range can be inspected for comparison and backup. Replacement still validates its exact ZIP, content, manifest and trust, then requires a compatible higher version and normal permissions and migration checks. Metadata inspection cannot grant execution or rollback eligibility.

Original ZIPs are retained in Mongo `AddonPackage`, keyed by SHA-256 ZIP digest, insert-only and without TTL. Nodes retrieve exactly that revision into bounded staging files and atomically rename; normalized manifest and full extracted content hash must match registry metadata. File verification is cached for at most 10 seconds per revision/trust snapshot; a fresh trust record is checked on requests for checksum-approved code. Disabled/quarantined addons remain denied. Missing, modified or incompatible packages block addon traffic on that node and do not disable the registry on healthy nodes. Core remains available.

Backend reconcile runs every 5 seconds, serially, and reconciles enabled state, quarantine, digest and settings/trust revision. A lifecycle lease drains the node-local native session. Requests recheck the current registry/lease; a stale route descriptor cannot dispatch the replacement. `AddonNode` reports every reconcile; older than 20 seconds is stale, records expire after 24 hours. Expected node count comes from `CLUSTER_EXPECTED_NODES`; missing nodes are explicit, not reported ready. This is addon readiness, not automatic load-balancer membership or an instantaneous distributed drain.

Packages are shared via Mongo. Worker/process mutable storage is host-mediated Mongo with addon/user ownership. Trusted in-process native code may use mutable files under addon-data: multiple nodes require actual shared storage and `ADDON_SHARED_STORAGE=true`. The flag is an operator assertion, not proof of a shared filesystem. Without it such addons block before activation/dispatch. Single-node deployments keep existing local volumes. Docker named volumes are not shared across VPS. R7 storage migration and R8 balancing remain separate.

Recovery backups remain node-local; transfer/restore them operationally before using backup downloads on another node. Package rollback can hydrate a retained old digest from Mongo; restoring mutable data is separate. Immutable archives consume Mongo/backup space; do not delete them while current/history/backup revisions still need them.

## Execution guarantees

| Mode | Boundary | Actual limits |
|---|---|---|
| worker | Worker thread; declared host API | Runtime/heap/request/concurrency budgets. Same OS process, no OS-level memory or native-code sandbox guarantee. |
| in_process | Trusted native factory in core | Existing host API/lifecycle budgets; synchronous CPU loops or native heap faults can still stop core. Never label sandboxed. |
| process | Trusted disposable child, JSON API prototype | Parent timeout kills and waits for child close; V8 heap, FS permissions, host RPC/output/concurrency limits. No inherited secrets. Timers/listeners die with each invocation. |

`native.execution: "process"` is opt-in; omission keeps existing in-process behavior. Prototype `examples/addons/process-probe` is buildable by developers but absent from the public example catalog and is never installed automatically. It demonstrates POST/GET own-user storage through a small host API. Process routes return JSON; no Express/Mongoose object transfer, native homepage, persistent scheduler, upload stream or arbitrary host library access. Fresh factory/init/stop per invocation; migration/removal run in separate children. This is not a drop-in rewrite of existing native addons.

Child permissions constrain package/bootstrap reads and child spawning/native addon loading. Host API exposes own storage, mediated outbound network and bounded log, using existing permission/SSRF/quota checks. Native trust approval remains mandatory. This is **not an OS security sandbox**: direct network access by trusted code is not fully mediated, V8 heap is not total RSS, and there are no per-addon cgroups. A hostile external-buffer/RSS allocation could exhaust the shared container; process output/IPC validation does not make hostile code safe. Already-started host RPC side effects cannot be rolled back just by killing the child. Only run approved code.

## VPS acceptance

Tests use an isolated Mongo 8 container without public ports or production mounts, a separate worktree and sequential resource-limited Node 22 containers.

- `test/unit/addon-process.test.js`: actual infinite CPU loop, repeated heap allocation, real HTTP socket receiving no response, leaked interval/listener and forbidden host-file read. Parent HTTP remains responsive during faults; child slot is released only after reaping; cancellation and subsequent healthy requests pass.
- `test/integration/addon-r6-mongo.test.js`: two separate Node processes with separate addon roots and shared disposable Mongo. Exact-digest hydration, version update, failed native migration preserving last working revision, rollback, disable/quarantine/recover, corrupted/missing replica isolation, stale/missing node reporting, multi-node native storage block, per-user process storage and uninstall/data retention.
- Priority official URL Shortener, Quick Share and Personal Profile install/enable/update/failed migration/rollback/disable/uninstall; legacy P6 regression covers failing worker quarantine, failed update, rollback, trust revoke/recover and legacy trust reconciliation.
- `test/browser/addon-governance-admin.test.js`: authenticated Admin report in vi/en on mobile; translated mode and responsive layout; existing trust/budget/recovery coverage.
- Static/syntax/format and Fast CI unit gate before merge. **Full CI was not requested and is not run for R6.**

Read-only baseline: 14 installed enabled packages (13 native in-process, one worker), all with retained original ZIPs. No bulk update of installed packages, no production prototype installation and no change to addon versions/user data. Cross-VPS mutable storage and arbitrary native fault containment have not been certified. Production rollout identity/health/provider smoke must match the actual merged commit.
