# Docker D2 — Details, stats and bounded log following

Epic [#58](https://github.com/isbase64/myapp/issues/58), D2 [#60](https://github.com/isbase64/myapp/issues/60), prerequisite D1 [#59](https://github.com/isbase64/myapp/issues/59) merged via PR #64.

## Scope and contracts

D2 extends the D1 read-only view with a per-container Details / View Logs menu. No lifecycle operations. Target is always a **64-hex immutable Docker ID**, no free-text host/command/flags, no multi-VPS management, no arbitrary shell or new socket mount.

- GET /api/admin/core/docker/containers/:id/detail: requires authenticated admin and docker.read. Returns whitelisted imageId, restartCount, state/health, CPU%, memoryBytes and memoryLimitBytes, metricsSource and collectedAt. Uses Docker inspect State/RestartCount/Image/driver and docker stats --no-stream. Missing/stopped stats are null/unknown, never zero or host memory masquerading as container memory.
- GET /api/admin/core/docker/containers/:id/logs?tail=100 and /download?tail=100: require docker.logs permission. Tails allowed: 50, 100, 200, 500. All requests use no-store. Download is text/plain attachment only, sanitized by the same server-side routine as browser/Socket.
- Shared App.socket watch event system:docker-log-watch with {containerId,tail}, or null to unwatch; server emits system:docker-log. Watch lifetime ends on unmount, page hidden, pause, disconnect, privilege revocation, or replaced auth session.
- The server limits active watchers to 12 and distinct targets to 3, accepts up to 3 concurrent host reads, relays only fixed-ID/authorized streams, polls host **server-side** at most every 4s for active watchers (no browser AJAX polling). On reconnect, one bounded tail resync occurs.
- Host forced-command dispatcher accepts docker-detail ID and docker-logs ID TAIL SINCE_EPOCH only; PHP child Docker process has 9-second timeout / 96KB capture limit and returns explicit truncated flag. The command never exposes unfiltered Config.Env, mounts or full labels. Host logging driver none returns unsupported. Lost/recreated/deleted ID causes unavailable, not data for replacement by name.

## Security and operational limits

ANSI/control sequences are removed, known password/secret/token/API-key/Authorization/Cookie patterns redacted at Node layer, HTML is rendered with textContent; long lines capped at 2,048 characters. These are best-effort redactions, **not a guarantee that arbitrary secrets written into application logs can be inferred and erased**. Grant docker.logs only to trusted admins; applications must not print secrets.

Bounded recent tail (max 500 rows) and bounded server/UI buffers mean high-volume activity can exceed throughput. The UI shows an explicit possible-gap/truncated message; this is a log viewer, not a lossless archive. When paused, server subscription stops and client does not accumulate history; resume does bounded tail resync. stdout/stderr are combined by Docker logs and timestamp-ordered, not a forensic per-stream fidelity guarantee.

## Deploy and rollback

**Source PR only; NOT automatically deployed with D2.** After merge, synchronize scripts/update-agent.php **and** scripts/docker-observe.php to the existing SSH forced-command host, preserving updater permissions and fingerprint. Sync before web rollout, otherwise API shows unavailable. No new env, port, volume, secret or migration. Keep D1's scripts/docker-inventory.php.

Use standard deployment gates with exact SHA/health/readiness and production host verification using read-only checks only. Rollback web and host scripts to matching release. No container restart, Docker build or Full CI needed. Production log review may expose sensitive data; QA uses fake Docker and isolated test container only.

## Acceptance

- Unit PHP fixture for restartCount/imageId/CPU%/MiB conversion/source; synthetic fake CLI streams both stdout/stderr and verifies tail/read cap, plus permission and injection, redact/control/XSS and dedup test.
- Browser vi/en at desktop 1280px and 390px, mobile dark/light, navigation loadPage Back/Forward, revoke/session change and reconnect, pause/resume, download authorization must be verified before calling DEVICE_ACCEPTED or DEPLOYED.
- Targeted test + exact PR-head Fast CI required. Full CI **not requested**. Record run URL/commit and deployment status at PR #D2 and Issue #60.
