# NC1–NC15 implementation and acceptance

Candidate: core 1.80.0; canonical private repository isrsa/myapp (ID 1414460988).
Repository transfer (2026-11-14): isbase64/myapp → isrsa/myapp, immutable ID unchanged. Source-deploy and CI admission follow the new location; historical evidence and registry/installer publication identities remain unchanged and require their own certification.
Branch: feat/nc1-nc15-20261113. Released baseline: 03e219bc1a815be049eed006374db27c5252f35d (1.79.1).
The owner authorized the complete batch, validation, merge and gated production deployment.
Owner scope update, 2026-11-14: defer APK work and physical Android acceptance to
a later mobile release. Proceed with web/backend CI, lab, merge and production
release gates. Keep native source checks and preserve signing material.
Full CI was not requested. This document records candidate acceptance, not production certification.

| Part | Implemented and observed | Remaining release condition |
| --- | --- | --- |
| NC1 | Audit and role CRUD/assignment, flag save/discard and grouped config share Mongo transactions. Selected external effects require durable audit admission. Real audit-outage rollback passed. | Final source checks and route matrix review. Coverage is scoped, not every historical mutation. |
| NC2 | Serialized exact-head merge evidence; actor/repository/fork/draft checks; canceled duplicates cannot hide a genuine failure. Required-suite manifest includes native and operational acceptance. | Required GitHub executions on the final PR head. Keep draft while acceptance is incomplete. |
| NC3 | Independent encrypted recipient escrow, trusted portable inner restore, new official Ubuntu guest, withdrawn source, actual login/addon/credential/worker acceptance. Lab RPO 516,257 ms; RTO 885,844 ms. | Proof uses released baseline and an isolated same-hypervisor lab. Final candidate release provenance/activation checks remain; production escrow is unverified. |
| NC4 | Private purpose keyrings, retained decrypt-only keys, legacy/v2 ciphertext and QITB1/QITB2 reads, leased bounded CAS rotation. Killed-worker checkpoint resume and cancellation passed. Operator key updates now serialize writers and flush before atomic publication; real CLI concurrency and failed-sync tests passed. | No production keys have been changed; old keys must remain through recovery/retention. |
| NC5 | Read-only inspector links incidents, tasks, jobs, repairs and audit correlation; leases, stage, timeline and safe next-action hints. Actual mounted browser navigation/reconnect/abort passed. | Final source checks. |
| NC6 | Accepted SMTP is distinct from delivered; ambiguous DATA result is unknown, parked without automatic resend. Real transport and persistence-failure tests passed. | No provider callback adapter is enabled. Callback acceptance applies only when an integration is configured; plain SMTP cannot certify mailbox delivery. |
| NC7 | Separate resource grants, bounded search/cursors, redacted projections and no unauthorized groups/counts. Actual permission downgrade clears/requeries the inspector. | Final source checks. |
| NC8 | Native operation details, selected existing actions, important-notice inbox/mark-read/foreground events, opt-in review-origin passkeys; preserved review signer. Native tests/assemble/lint passed. | APK/device release deferred by the owner on 2026-11-14. Native checks still apply; future mobile acceptance must cover login/passkeys/network/background/process-death/rotation/update. No background push certificate. |
| NC9 | Actor/host/release/revision-bound dispatch, fresh serving-node selection, target worker only, expired running result unknown without replay. Two-worker A/B isolation passed with a synthetic effect sink. UI is event driven. | Final source and deployment identity/readiness checks; synthetic sink is not host-tool execution certification. |
| NC10 | Website config editor and reusable Studio tools extracted. Route/security/retry matrix and measured timings recorded separately. | Final source checks. No before/after speedup claim. |
| NC11 | Shared reference-style upload card across the original seven owners; installed File Manager 1.4.0 → 1.4.1 tested preserving data/trust/state. Six owners × 12 plus installed addon × 12 = 84 actual browser combinations passed. | Final cross-feature regression. Existing owner permissions, single/multi semantics and transports retained. |
| NC12 | No fixed 4/16 GiB cap; chunk/expanded/reserve/session policy, streamed inventory/copy/export, DB capacity checks and durable background import. Real 4,503,214,723-byte non-sparse HTTP transfer with restart/lost ACK passed; separate GNU 9 GiB entry proof passed. Real authenticated Admin 260 MiB quota/backoff/invalid-archive test passed. | Disk/quota/storage still bound capacity. External production gateway and current runtime require rollout smoke. Upload/import/verify/recovery are separate. |
| NC13 | Deep email and HTTP source/CSS/rich/canvas Studio, variables/blocks/undo/diff/history/import/export, CAS and code grant. Chosen-recipient real SMTP accepted; bilingual responsive browser cases passed. Static partial-sync/exact-revision retry passed; standalone Nginx 502/503/504 with app/DB unavailable passed. | Final source checks and publication smoke through the existing production mount. No inbox-delivery claim. |
| NC14 | Actual typed configuration registry, defaults/env/consumer metadata, filters, masked diff/import/export, atomic CAS apply and encrypted supported-secret history/restore. Actual typed browser apply/import/history and sensitive control passed. | Final source checks. Unknown custom consumers keep consumer-defined behavior; masking does not imply automatic encryption of every custom key. |
| NC15 | Durable scheduled SMTP probe/history/retention/fences; actual-send feedback and recipient warning versus global failure; acknowledgment and Socket UI. Race/restart/outage tests and existing health browser matrix passed. | Final source checks. Acknowledgment is not delivery confirmation. |

## Reproducible evidence and scope

- [Large transfer](NC_LARGE_UPLOAD_EVIDENCE.json): 4,503,214,723 real bytes, 8,595 HTTP requests, restart, lost acknowledgment, maximum observed parent/worker RSS 287,648 KiB, 444,805 ms. Import/source/encrypted credential verified. This fixture is distinct from the authenticated Admin transport test.
- [Admin transport](NC_ADMIN_UPLOAD_EVIDENCE.json): 272,629,777 bytes, one session, all acknowledged, actual 429 backoff respected; deliberately invalid archive rejected, no restore.
- [GNU base-256](NC_GNU_BASE256_EVIDENCE.json): actual GNU tar 9 GiB entry, explicitly sparse zero source, streamed verification. It is not the non-sparse 4.5 GB transfer.
- [Fresh full service](NC_FRESH_SERVICE_RECOVERY_EVIDENCE.json): new Ubuntu guest and original keys through an independent recipient; released baseline image, actual HTTPS login/addon/worker, measured RPO/RTO. Production DR health remains unknown without a matching production witness.
- [Independent static outage](NC_STATIC_OUTAGE_EVIDENCE.json): standalone loopback Nginx, actual 502/503/504, app/Mongo unavailable, Chromium vi/en mobile views.
- Fast checkpoint 8e8fa68: 1,658 passed, zero failed/skipped, 315,243.464 ms. Exact-head GitHub operational acceptance passed 4 offline key tests, 13 Mongo tests and 9 browser tests without skips. PR activation found a legacy automation test still expecting auto-import on selection; it is corrected to require the explicit Import action. The new PR Fast admission waits for all selected feature suites so a legacy default-branch merger cannot race them.
- Native checkpoint: core/app tests, assemble and lint, 60 tasks, approximately 4m16s. Build receipt is not physical-device acceptance.
- Final operational Mongo run: 12 cases passed initially; the SMTP acknowledgment test read a field omitted from the public projection. Its assertion was corrected to check durable storage and that case passed on rerun (1/1, no skips). Runtime behavior was unchanged. GitHub reruns the complete 13-case group on the PR head.
- Focused storage, real SMTP, crash/cancel, browser and workflow tests passed on their recorded source snapshots. Final results must identify the final commit rather than relabeling these snapshots.

## Release gates

1. Complete final formatting/static/Fast and relevant Mongo/browser/native checks.
2. Commit and push a stable branch; create a draft PR with safe evidence and required exact-head workflows.
3. APK and physical-device acceptance are deferred by owner instruction (2026-11-14); retain native source checks and the review signing key. Web/backend release continues through the remaining gates.
4. Satisfy all required repository, lab, provenance, migration, Fleet and readiness gates. Do not weaken them for this batch.
5. Merge and deploy through the existing authorized release pipeline; verify live SHA, readiness and scoped smoke.
6. Retain backups, original/new keys and production data. Clean only this task's disposable resources.

PITR remains deferred; R8/HA remains paused. No merge or production deployment of this upgrade has occurred at this checkpoint.
