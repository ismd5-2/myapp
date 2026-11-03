# Admin email batches and incident notifications

Core 1.70.0, 2026-11-03. Exact-head CI and deployed runtime evidence belong to the release PR. No Full CI.

Incident alerts retain the configured critical subject/body and append escaped, redacted diagnostic tables: severity/time, environment/host/node, core/release identity, request method/path/status, request/trace/span IDs, error type/code/response, available causes/context and a readable stack. Values absent from the original log are not reconstructed. Existing cooldown and enabled/recipient configuration remain in effect. Both HTML and plain text contain the diagnostics.

## Sending

Open **Users → Email users**, **System → Email → Sent emails**, or **Email outbox**. Creating mail requires both email.write and users.read. Readers with only email.read cannot compose/retry/cancel. Requests keep existing Admin authentication, trusted-device, CSRF, rate-limit and audit rules.

Select one or multiple users from the searchable cursor list, or all users with a valid registered email. This includes registered accounts regardless of login status; administrative email is distinct from notification-channel preferences. Selection survives search/paging within the composer. Selected mode supports 10,000 explicit user IDs; use all-user mode beyond that. Preview sanitizes the actual body and reports the recipient count. Confirming creates one durable parent row. A changed count requires another preview. Repeating the same creation request key/content does not create another batch.

Use email-safe HTML tables and inline CSS. The server removes scripts, frames, forms and unsafe links; previews use a script-free sandbox/CSP. The final encrypted shared message must fit Mongo's BSON document envelope; oversized content fails before enqueue. Email text is derived from the cleaned HTML. No attachments or arbitrary template execution are introduced.

All-user membership is bounded by the creation snapshot/time and highest existing user ID. Background enumeration rechecks valid emails; removed/invalid accounts may be skipped and are counted. Each child freezes its actual destination when materialized. Recipients are sent individually, never as a shared To/CC list.

## Queue and recovery

EmailOutbox holds one parent (kind admin-batch), encrypted common content and bounded 100-user fanout pages. Each recipient has a uniquely indexed child keyed by parent/user, a stable Message-ID, a 120-second delivery lease, its own attempt/backoff/error/status and an EmailLog record. Shared content is not duplicated into every queued child or delivery log. An encrypted immutable EmailBatchContent record stores each batch body once; delivery logs retain per-recipient metadata and resolve this shared body even after the outbox parent is deleted. Existing email-history cleanup removes shared bodies only after their delivery history and queue parent are gone. Creation, fanout and worker recovery are idempotent at the database level; SMTP itself cannot guarantee exactly-once delivery after a crash or lost response.

Batch states are namespaced internally (batch, batch_preparing, batch_pending, batch_running, batch_failed) so older peers in a rolling update do not claim these records. API/UI present ordinary pending/running/failed names. Normal transactional/ordinary email is claimed before batch mail. Existing worker capacity remains 20 deliveries per 15-second pass per worker; no new scheduler or browser polling is added.

Queue lists hide children and derive batch counters from actual delivery records. Recipient details and filters use 10-row cursor pages. Permission-scoped email:outbox events refresh list/details; teardown aborts reads and removes listeners. Sent/failed history retains exact message and SMTP results. An SMTP rejection is not marked sent.

Retrying a batch affects only failed children or resumes failed preparation. It preserves sent, pending/in-flight, cancelled and expired entries. One failed recipient can be retried independently. Batch content remains encrypted until expiry/purge: 7 days to deliver/retry, 14 days before outbox TTL removal. Existing normal-mail expiry and history retention remain unchanged.

Cancellation fences further enumeration and cancels pending/failed children. In-flight SMTP can still complete. Deletion is blocked by preparation or in-flight delivery; accepted messages cannot be recalled. Before retrying an ambiguous SMTP outcome, reconcile the provider log.

Unique request-key and parent/recipient indexes are initialized before creation/fanout using the existing model index mechanism; no index or business data is dropped. Rollback to an old worker leaves batches paused/unsupported while ordinary mail continues. Restore the feature release to operate those batches; do not rewrite their states manually.

## Validation

Related unit tests cover HTML/header/recipient validation, redaction/escaping, configured incident templates and legacy outbox paging. Dedicated Mongo tests exercise concurrent creation, bounded/recoverable all-user fanout, exclusion of late users, per-recipient errors/history, failed-only retry, cancellation, expiry, priority and old-worker exclusion. Authenticated Chromium covers vi/en × light/dark × 320/390/1280, selected recipients across search, isolated HTML preview, one grouped row, recipient details/retry, idle request behavior and read-only ACL. These fixtures never send production campaigns.
