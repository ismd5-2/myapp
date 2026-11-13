# NC1–NC15 implementation checkpoint

Owner authorization: complete all 15 parts together, validate, merge, then deploy through existing gates. No Full CI or agents requested.

Canonical private repository: isbase64/myapp (ID 1414460988). Main rechecked at 03e219bc1a815be049eed006374db27c5252f35d, version 1.79.1. Branch: feat/nc1-nc15-20261113. This is an implementation checkpoint, not acceptance or a production certification.

## Current implementation and outstanding acceptance

| Part | Implemented | Still required |
| --- | --- | --- |
| NC1 | Transactional audit for role CRUD/assignment, flag save/discard, grouped config changes; durable admission before selected external effects. Trash retains its restore semantics. Real audit-outage rollback tested for role create/assign/delete and flag create/delete. | Final route coverage, migration admission tests and regression suite. |
| NC2 | Serialized auto merge, exact SHA/actor/repository/fork/draft checks, no main-CI cancellation, canceled duplicate evidence selection; versioned required-suite manifest and tests. | Final required-suite inventory and exact-head GitHub executions; do not ready/merge this checkpoint. |
| NC3 | Recipient-bound RSA-OAEP/AES-GCM escrow tool with private-file checks, backup digest binding, retained old/new keyrings and tamper/substitution tests. Fresh Ubuntu guest booted from signed/checksummed official image with a new independent writable disk. Released baseline application and Mongo images loaded into the guest. | Portable activation without old host journal, independent recipient test, actual service/login/addon/worker recovery with old source unavailable and measured RPO/RTO. Existing data/files/credentials verification is not full service recovery. Production external escrow remains unverified. |
| NC4 | Private versioned keyrings, v1/v2 reads, active/decrypt-only keys, streaming QITB1/QITB2 envelopes, bounded leased CAS rotation and admin UI. Escrow round trip retains legacy, retired versioned and active ciphertext readability. | Final UI/deployment guides, bounded cancellation/restart acceptance and old-backup recovery. No production keys changed. |
| NC5 | Scoped operation inspector, typed incident/attempt/task/repair relations, lease/heartbeat/error projection, next-action hints and timeline, audit/request-ID search. HTTP correlation flows into queued jobs and tasks; job execution preserves correlation without a synthetic authenticated request. | Final browser timeline, transport cleanup/reconnect and mixed-resource acceptance. |
| NC6 | SMTP accepted is distinct from delivered. Ambiguous connection closure after DATA is conservatively unknown; outbox parks unknown outcomes and requires explicit duplicate-risk acknowledgment to retry. Accepted mail is never resent because telemetry or receipt persistence fails. Real TCP SMTP fixture passed. | Conditional provider callback adapter, signature/deduplication/suppression acceptance when a provider is configured; full unknown-outcome UI regression. Plain SMTP cannot prove mailbox delivery. |
| NC7 | Per-resource search grants, bounded prefix/cursor queries, no unauthorized groups, request audit only with audit.read; permission/session events clear the inspector and reconnect revalidates. | Final browser ACL change/invalidation test and pagination regression. |
| NC8 | Native operation detail, opt-in review-origin passkey login with AndroidX Credential Manager and preserved signer. Review APK built with tests/assemble/lint. | Important notifications, updated final build, physical phone acceptance for login/passkeys/background/network/process-death/update. A build/emulator is not physical acceptance. |
| NC9 | Durable per-node repair dispatch, source SHA/node revision/actor/host validation, no reclaim/replay of expired running commands. | Freshness and two-node A/B isolation acceptance, event-driven UI, migration/index review. |
| NC10 | Configuration Center extracted from Website; document preview and reusable visual editor tools extracted. Resource-specific business services remain separate. | Route/action grant–CSRF–recent-auth–concurrency–retry matrix, updated guides, before/after build/test timings. |
| NC11 | Shared screenshot-style upload card across the original seven owners, plus config/document import. Cloud icon, server limit support, single/multi semantics, original action buttons, per-file state/clear and partial-failure continuation. | Actual seven-owner vi/en × light/dark × 320/390/1280 matrix, all owner transports/progress, installed File Manager version/provenance upgrade separately from example source. |
| NC12 | No fixed 4 GiB/16 GiB cap, server byte/expanded/session/idle/lifetime/reserve policy, remaining upload reservations, base-256 TAR numbers. Durable background finish journals survive worker death, deduplicate finish and free uploaded payload after import; actor-scoped status survives navigation. | Final dynamic-capacity tests for competing sessions, restore/checkpoint/temp DB budget, long background UI acceptance and real large-file rerun on final source if materially changed. Upload/import/verification/restore remain separate states. |
| NC13 | Email/HTTP full HTML/CSS and common layouts; source preservation, escaped variables, layout.code gate, CAS/history/notes/restore, diff, source/rich/canvas/block tools, format/find/import/export, chosen-address test send, bilingual responsive preview. Visual editing uses placeholders rather than rendered samples. Static proxy publication reports pending and retries exact revision. | HTTP manager browser matrix, actual template SMTP send, conflict/rich/history/permission tests and static 502/503/504 while app/DB are down. |
| NC14 | Real /api/admin/configs registry, typed editor and group/search/type/public/sensitive/override filters; masked staged diff/import/export, CAS atomic group apply and encrypted history/restore, actor/time/note, Socket invalidation. Legacy writes use the same service. | Consumer/default/environment/restart metadata audit, final typed/import/restore/sensitive browser matrix. |
| NC15 | Durable periodic SMTP verify, persisted observations/history/retention, lease/version/time fencing, config-triggered scheduling, actual-send feedback, recipient warning versus global failure, acknowledgment and Socket UI. | Final scheduling/config-race/history/ack browser tests, both-language system guides. |

## Observed evidence

These are checkpoints, not an all-green final run.

- Real 4,503,213,713-byte (4.50 GB) lab HTTP transfer used random non-sparse payload, 8,595 requests, one process restart and one lost acknowledgment. Import, source and one encrypted credential verified; maximum RSS 262,044 KiB; elapsed 578,592 ms. It does not certify external gateway transfer or full service recovery.
- Review APK package com.ismd5.app, versionCode 15 / 0.6.0-Morphe, preserved review signer. Core/app tests, assemble and lint passed on a source snapshot. Later changes require a final rerun; no physical device was attached at last check.
- Real TCP SMTP ambiguity/telemetry/receipt-failure test: 1/1 passed.
- Document Studio Mongo validation/publication/rollback/source preservation/code permission test: passed.
- Email Studio authenticated Chromium vi/en, light/dark, 320/390/1280 matrix, including visual edit/save retaining placeholders and head: passed.
- Configuration Center authenticated Chromium cursor/infinite-scroll/navigation cleanup regression: passed.
- Durable import killed-worker/restart plus policy boundary group: 4/4 passed.
- 260 MiB Chromium resume/lost acknowledgment/visible validation failure regression rerun: 1/1 passed.
- Expanded audit-outage + persistent SMTP race test: 1/1 passed.
- Expanded inspector/request-audit ACL and dispatch + task unit group: 3/3 passed.
- Escrow and existing keyring/streamed old/new offsite envelope group: 3/3 passed.
- Existing error-page publication unit fixture updated for distributed lock/CAS contracts; focused backend group passed after that correction.
- First broad Fast CI was 1,633 passed / 18 failed / 0 skipped. Follow-up fixes and focused regressions have passed, but Fast CI has not been rerun against the final complete implementation. Never call the original run green.

## Release gates

1. Finish the outstanding implementation and acceptance above. Keep PITR deferred and R8 paused.
2. Update vi/en guides, DEPLOYMENT, changelog, project/roadmap/version, API coverage and addon version/provenance.
3. Format and run Fast CI plus relevant Mongo, browser, native, clean-host and targeted workflows against the final exact source.
4. Push a stable branch and keep PR draft until scope and required checks are met. Preserve repository protections and exact SHA/lab/provenance/Fleet/readiness gates.
5. Merge and deploy only through the existing authorized production pipeline. Recheck live runtime SHA, health/readiness and provider smoke. Do not publish private production infrastructure details in the PR.
6. Clean only this task's disposable resources. Preserve production data/backups/signers and existing lab projects/Phase16 volumes.

No merge or production deployment of this upgrade has occurred at this checkpoint.
