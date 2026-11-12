# Automatic cleanup and Cron — 1.75.0

Admin → System → Tasks & schedules → Automatic cleanup is the canonical policy
screen. Website settings links here; old core retention URLs redirect here.
The existing Config keys retention_<key>_days remain authoritative. Cron cleanup
days are compatibility mirrors; changing a schedule does not change policy.

## Policies

| Key | Default days | Schedule task |
| --- | ---: | --- |
| trash | 30 | retention_cleanup |
| backups | 30 | backup_cleanup |
| audit | 90 | audit_cleanup |
| analytics | 90 | analytics_cleanup |
| emails | 90 | email_cleanup |
| systemLogs | 90 | system_log_cleanup |
| webhookDeliveries | 30 | retention_cleanup |
| coreEvents | 30 | retention_cleanup |
| systemTasks | 30 | retention_cleanup |
| securityDefense | 30 | retention_cleanup |
| capacitySamples | 30 | retention_cleanup |
| userActivity | 90 | retention_cleanup |

Keep 1–3650 days. Saving never starts deletion. The new UI submits expected days
and Config updatedAt revision; a stale edit must refresh. Legacy callers remain
supported. All application retention saves and cleanup share a per-group lease.

## Preview and manual execution

retention.read permits listing and read-only POST /core/retention/:key/preview.
retention.write permits policy PUT and POST /core/retention/:key/run.
Preview records bind actor, key, policy revision/days, fixed cutoff and a five-minute
expiry. The UI confirms before sending previewId. Same-preview retries return the
same identity; never replay queued/running/failed work. Legacy run requests without
previewId receive a server-generated preview and use the same executor.

A 202 response means accepted, not completed. Closing the page does not cancel
work. Inspect SystemTask and per-group results. Interrupted work becomes failed
with interrupted_unknown and is not silently resumed. Execution evidence retains
90 days; expired previews cannot execute even before TTL removes their records.

## Deletion semantics

SystemTask history uses terminal status plus finishedAt. CoreEvents with pending
webhooks are protected. Webhook delivery uses terminal status and finishedAt.
Other history uses its registered timestamp. Preview and execution share these
predicates. Every delete repeats its predicate together with selected IDs.

Collection work uses up to twenty batches of 500, with a 30-second batch-loop
budget and lease checks between reads/deletes. Remaining data produces an
incomplete result and can be inspected before a later run. Trash keeps its
bounded per-resource batches and now checks the shared lease. Backup cleanup
keeps the newest inventory item, newest manifest-valid backup and last successfully verified local backup; preserves protected recovery backups,
uses the existing backup lock and removes at most 100 candidates per run.
Protected/unremoved candidates remain reported; no promise that all are deleted.
Historical estimates are approximate, not physical disk reclamation guarantees.

Database cleanup is serialized with backup/restore through the existing backup
operation lease; backup file cleanup uses that lease in its existing implementation.
All paths also hold their own retention group lease. Composite core cleanup tries
each group, preserves individual results, and fails overall if any group fails or
has remaining eligible data. Security lifecycle TTLs are unchanged.

## Cron

Existing jobs, IDs, names, days, timezone, enabled state and next-run timestamps
are not rewritten by the additive migration. Existing supported schedules remain:
interval/daily/weekly/monthly with IANA timezone and expiry.

Manual runs preserve nextRunAt. Scheduled completion calculates the next run from
completion, preventing an unbounded catch-up storm. The once policy runs a missed
schedule at most once; skip advances schedules more than one minute late.
Expired worker leases record interrupted history and advance without automatically
replaying unknown external effects. HTTP requests are not automatically retried.

At most four Cron executions share distributed capacity leases. Each job still
has its atomic owner/runId/expiry fence and heartbeat. A running CronRun is created
before executing effects and links to SystemTask. History retains configurable
cron_history_days (default 90, bounded 1–3650), cron_history_count (default 200,
bounded 1–1000) and cron_history_bytes (default 10 MiB, bounded 1–100 MiB).
Pruning examines bounded size-only projections and removes at most 500 completed
records per run; running evidence is protected. RetentionRun group evidence has its own fixed 90-day lifecycle.

New UI requests background runs and receives 202 after persisted run/task identity
exists. Legacy synchronous run API remains compatible. Audit precedes background
execution and must persist successfully before mutation. Run snapshots omit HTTP body, URL credentials and headers.

PATCH uses lastStatus + updatedAt CAS; running jobs cannot be edited. DELETE now
archives a non-running job, disables it and preserves history. Archived jobs can
be restored to the list in disabled state. Listings retain legacy array/cursor
contracts and add task/name/status/enabled/archive filters. Schedule preview
requires cron.read, not cron.write.

Cron and retention invalidations use permission-scoped shared Socket.IO. Drafts
survive background updates; reconnect performs one resync. No browser polling.

## Upgrade, verification and rollback

Migration 20261112_002_cleanup_cron is additive/backward-compatible and repeatable.
It adds indexes only. No prior applied migration or TTL security index is changed.
Follow the normal CI/lab/main/production gates. Verify /health and /ready for the
actual deployed SHA, both screens, API grants, a synthetic non-destructive Cron
and existing scheduled-job state. Do not run real cleanup as a deployment smoke.

Rollback uses the retained approved prior image/source and existing release gate.
Evidence is retained. Restoring code does not undo deleted data; restore data only
through the separately approved backup recovery workflow. An old UI may again
offer legacy controls; the current backend remains the authoritative safe path.
