# NC route and action coverage

Candidate 1.80.0. This matrix covers upgraded surfaces, not all historical Admin routes.
All Admin APIs keep authenticated sessions, trusted-device authorization and centralized grants.
Unsafe HTTP methods keep the application's existing CSRF middleware; read-shaped POST requests still require CSRF.

| Surface | Grant | Recent authentication | Concurrency / audit | Retry behavior |
| --- | --- | --- | --- | --- |
| Role CRUD / assignment; flag save/discard | Central permission/feature route grants | Existing sensitive-action policy retained | Mutation + audit in one Mongo transaction; after-commit effects reset across transaction retries | DB transaction retry; no external effect replay |
| Config center catalog/items/history/export | settings.read | No | Masked projections, bounded cursor and no-store | Safe re-read; Socket invalidation |
| Config preview / history preview / plan apply | settings.write plus registry-specific grant | Yes | Actor-bound encrypted plan, revision CAS, atomic group/history/audit | Conflict requires a new preview |
| Document read/export/preview/import-preview | Resource email/settings grants; import requires resource write, full mode layout.code | Preview/import-preview: no persistent effect | Source/size validation; scriptless preview | Safe preview; no send |
| Document save/publish/restore | Resource write; full source additionally layout.code | Yes | Revision CAS, history/audit, static publication revision fence | Stale conflict needs reload; pending static sync retries exact current revision |
| Chosen-address template test | email.write, read access; full mode layout.code | Yes | Rate limit + durable audit admission before SMTP | Unknown/accepted does not permit automatic resend |
| Inspector search/detail/relations | Per resource: audit.read, incidents.read, system.read, jobs.read, repair.read, users.read, backups.read | No | Bounded projections/cursors; no unauthorized resource counts/snippets | Abort on leave, re-read on reconnect/permission change |
| Keyring overview/runs | secrets.read | No | Key IDs/modes only; no plaintext keys | Safe re-read |
| Rotation preview/execute/cancel | secrets.write | Yes | Approved cutoff, owned lease/cursor and per-record ciphertext CAS | Resume completed checkpoints; cancel before next batch |
| Upload policy / own session GET | backups route grants | GET status does not renew recent auth | Actor scope and unguessable ID are not substitutes for authorization | Reopen status without local file reselection |
| Upload create/chunk/delete/finish | backups write route grants | Yes | Offset/digest CAS, reservations, durable import journal/lease, audit admission | Same acknowledged chunk is idempotent; quota waits; finish deduplicated |
| Verify / recover | Existing backup verification/recovery grants | Recover: yes; upload recent-auth is separate | Exact artifact/source/preview, protected host coordinator, deployment lock/checkpoint | Invalid/expired plan requires new preview; unknown running recovery not blindly replayed |
| SMTP history / snapshot | system.read | No | Durable bounded samples, fingerprint/time fences | Safe re-read |
| SMTP acknowledgment | system.write | Yes | Durable audit admission and warning CAS | Does not clear global down or resend mail |
| SMTP probe | Existing health-check system grant | Existing route policy | Scheduler lease, fingerprint and time fences; scoped request quota | Due-time coalescing; no mailbox-delivery claim |
| Repair targets/detail/catalog | repair.read plus relevant tool grants | Catalog has no effect | Fresh serving identity, target/release/revision checks | Re-read rather than host effect |
| Repair dispatch with an effect | repair.write plus existing tool-specific grants | Yes | Actor/host/node revision/SHA-bound admission; only target worker claims; existing plan/host guard | Expired running result unknown, no automatic replay |
| Native important inbox / mark-read | Signed-in user's own or allowed global notices | Existing session policy | Typed bounded pagination; mark-read ownership and CSRF | Read/mark-read only; foreground reconnect refresh |

Sources of truth: routers/configCenter.js, routers/documentTemplates.js,
routers/operationInspector.js, routers/repairDispatch.js, routers/credentials.js,
routers/admin.js and the permission engine's centralized route policy. Tests exercise
real Mongo transaction failure, grant downgrade, CSRF/device gates, CAS conflicts,
real SMTP ambiguity, actual two-worker isolation and browser navigation cleanup.

## Measurement limits

The broad unit checkpoints changed from 1,652 passes/one failure in 306,880 ms to
1,657 passes/no failures in 317,165.612 ms. The test counts and source differ, so these
numbers do not establish a speedup. The latest native checkpoint ran tests, assemble
and lint in approximately 4m16s; no equivalent pre-change duration was recorded.
Final exact-head results belong in PR checks and must not be inferred from these snapshots.
