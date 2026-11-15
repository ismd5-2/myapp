# Servers and automation — Q1–Q4

Implementation workstream: `feat/q1-q4-management-20261115`, based on the plan in Draft PR #406.
Release evidence is tracked on the implementation PR. Rules remain disabled until explicitly configured.

## Process responsibilities

| Role | Command | Responsibilities |
| --- | --- | --- |
| combined (default) | `node server.js` | Existing HTTP, host-local runtime and jobs; automation scheduler and executor. |
| web | `APP_PROCESS_ROLE=web node server.js` | Existing HTTP and host-local services/legacy jobs; target-local automation executor; no automation scheduler. |
| worker | `node worker.js` | Automation scheduling, registered job handlers, durable event dispatcher and heartbeat; no HTTP listener. |

Set the same MongoDB, application signing/encryption keys and exact `RELEASE_SHA` as the web deployment.
Use `VPS_NODE_ID` for the existing Fleet identity; the standalone fallback is `primary:<hostname>`.
On a web-only node set `APP_WORKER_NODE_ID` to the designated worker's stable node ID.
`APP_BACKUP_OWNER=true` explicitly identifies a non-combined process with the correct source,
runtime files and backup storage. It does not copy files or relocate backup storage.
Keep internal MongoDB/Redis connectivity private and preserve the existing environment validation.
No new public port is required for workers. Existing Fleet release/readiness gates remain in force.

Worker scheduling is an addition to the existing application: host-local legacy services remain on web.
Moving an automation worker does not move every legacy Cron, addon or operational timer.
Redis reconnection affects the exact process's connection; it cannot repair another process's cache.
Backup/Fleet jobs bind a stable node and release; Redis jobs additionally bind an instance.
Two workers for one stable node share queue leases and job/effect keys.

## Upgrade and rollback

1. Pause Incident Center automatic policies during mixed-version rollout, including old Redis recovery.
2. Drain old writers; retain their recovery rows, leases, event history and backups.
3. Deploy matching new code to web/worker using the existing release pipeline. Do not duplicate an active legacy lease.
4. Confirm heartbeat role, host, revision, SHA and designated worker health in Advanced System → Infrastructure → Servers & automation.
5. Open a server's Automation rules. Dry run shows read-only conditions. Remote backup filesystem checks require the backup owner and are reported as unavailable to a different process.
6. Rules are off until saved explicitly. Saving requires `modules.read`, `system.write`, the action grant,
   CSRF, trusted device/recent authentication, audit transaction and configuration revision CAS.
7. Verify a lab run's event/job/incident references and before/after evidence before enabling production rules.
8. To return to combined mode: pause rules, drain workers with SIGTERM, reconcile Unknown results,
   then remove the role override and start the standard server. Keep history and encryption keys.

Additive migration `20261115_001_management_automation` retains all historical records on rollback.
Recovery states are scoped to node, module and process; every acquisition gets a new token and expiry fence.
Legacy module-only recovery history remains visible, but new writers do not copy an old live lease.

## Rules and outcome semantics

| Rule | Target and effect | Verification |
| --- | --- | --- |
| Overdue backup | Backup-owning process, existing backup lock/write drain and creation flow. Single-node backup constraint remains. | Existing isolated verification service checks code/database/runtime package. One reason key per policy revision and overdue window deduplicates inside the backup lock. |
| Redis unavailable | Exact affected process, existing allowlisted cache reconnect policy. | Existing observation thresholds, cooldown, final health check and circuit breaker; enabled policy takes ownership from the old local loop. |
| Fleet release drift | Observed and desired release evidence for the registered node. | Incident with node/revision/SHA/readiness evidence; diagnosis only, no forced deploy or readiness bypass. |

CoreEvent stores its immutable delivery obligations in the same MongoDB write as the event.
Dispatcher token/expiry leases and CoreJob dedupe keys handle competing dispatchers and lost acknowledgments.
Unregistered handlers can be restored by a worker after restart without the emitting web registry.
Bounded retries retain a final delivery failure reason. Legacy events without delivery metadata remain readable.
Historical legacy events cannot have their vanished listener registrations reconstructed automatically.

Run receipts persist the exact rule version and target. After uncertain external effects, replay does not
create another effect: completed backups can be found by their reason and verified; other uncertain
effects remain Unknown for operator reconciliation. A queue Completed status is separate from a rule's
Verified, Blocked or Unknown result. Keep the before/after observations when investigating.

The Dashboard uses cursor tables, scoped Socket.IO invalidations and modal details. Mongo-backed server
heartbeat invalidation reaches web clients even without a Redis realtime bridge. Closing a page releases
table listeners and requests. A heartbeat older than 20 seconds is offline; drain is explicit.

## Validation

Focused regression files:

- `test/integration/incident-center-mongo.test.js`: final failed health sample, recurrence and interrupted repair.
- `test/integration/management-automation-mongo.test.js`: scoped leases, durable duplicate/lost-ack dispatch, heartbeat, immutable snapshots, uncertain effects, dry run and policy CAS.
- `test/integration/management-process-mongo.test.js`: actual worker/web process restart, competing workers and one persisted operation witness.
- `test/integration/management-backup-mongo.test.js`: real package creation, verification and lost-ack reconciliation.
- `test/browser/management.browser.test.js`: authenticated permissions and vi/en light/dark 320/390/1280 UI.

These fixtures require explicitly named disposable databases on loopback port 27177. They must not use
production storage or credentials. No Full CI is requested. Final test counts and exact commit identity
are recorded in the implementation PR; a draft/skipped GitHub workflow is not successful CI evidence.
