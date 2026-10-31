# API3 — Idempotency, Asynchronous Jobs & Webhook Retry

Production baseline: c8746e268f65b19a501f280cbb07263de7835f35.
Feature branch: feat/api3-idempotency-async-20261031.

## Existing contracts preserved

- Checkout: MongoDB transaction, unique (user,idempotencyKey), immutable quote fingerprint, conflict 409, replay.
- Wallet adjustment: transaction ledger, actor/idempotencyKey unique index, replay, privileged permissions and recent-auth.
- AI Voice Studio: separate long speech provider jobs with existing HTTP 202, status, cancel and resume semantics.
- CoreJob: unique dedupeKey index, atomic worker claim, lease renewal and bounded retry/backoff.
- Webhook: HMAC SHA256 over timestamp and raw request body, unique endpoint/event delivery identity.

## API3 additions

1. HTTP requests for checkout and wallet adjustment accept optional Idempotency-Key header (ASCII alphanumeric, underscore or hyphen, length 16–100). Existing JSON body key is still valid. A conflicting header and body yields HTTP 409, invalid header yields HTTP 400. No mutation of the incoming request object.
2. CoreJob with dedupeKey compares immutable name, canonicalized payload and actor. A replay with a different request yields HTTP 409 even if another worker won a MongoDB duplicate-key race. Dedupe keys have bounded lengths and reject control characters. No schema migration.
3. POST /api/admin/core/jobs/test optionally accepts Idempotency-Key, storing only SHA256 of the caller's key in an actor/handler-scoped dedupe identifier. Returns HTTP 202 and Location header to the job detail. Existing requests without the header still enqueue new jobs.
4. GET /api/admin/core/jobs/:id returns status/result to authorized Admin requests and excludes payload, dedupeKey and runToken. Existing access checks stay in place.
5. Retrying a failed CoreJob now clears runToken and leaseUntil along with previous worker identity, so a new attempt cannot reuse the stale lease.
6. Webhook sending atomically claims (delivery ID, monotonic attempt) before the external HTTP call; parallel execution of the same attempt is skipped. Lease checks before and after HTTP plus compare-and-swap status update fence stale workers.

## Semantics and limits

- Jobs and webhooks are AT-LEAST-ONCE, not exactly-once: a receiver may have committed before timeout and an attempt may be retried.
- Webhook receivers must verify X-Webhook-Signature, timestamp freshness and dedupe the stable X-Webhook-Delivery ID.
- Worker handlers must check context.assertLease and use the provided job idempotencyKey for external side effects where supported.
- No changes to existing checkout totals, Wallet accounting, CSRF, recent-auth, permission grants, HMAC format, callback URL policy or app version paths.
- Not a comprehensive migration for every installed Addon or third-party provider.

## Test plan

- API3 unit/HTTP contract tests, webhook concurrent claim, CoreJob replays and lease checks.
- Isolated MongoDB database app_ci_api3_20261031; concurrent enqueues, unique indexes, recovery and retries, cleanup strictly by inserted IDs.
- Existing Commerce, Wallet, Webhook, lease, event bus, Core Platform and TTS regressions.
- Fast CI exact commit and GitHub CI, then verified production deployment and health/readiness.
- Full CI only upon separate request. No automatic disablement of maintenance mode.
- VPS1 disk health should be checked before building images; keep active and rollback images.

## Rollback notes

API3 adds no database migration or new required environment variable. Reverting the release SHA restores prior header and queue behavior. Dedupe records created by API3 remain valid MongoDB documents. Do not delete production jobs, transactions or webhook records as a rollback step.
