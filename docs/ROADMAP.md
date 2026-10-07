# Roadmap lõi QuangIT

> Roadmap này dùng cho Codex/ChatGPT xác định việc tiếp theo.
> Source/Git/CI luôn có ưu tiên cao hơn tài liệu nếu có khác biệt.

## Quy tắc thực hiện roadmap

- Khi người dùng nói **“tiếp tục”** mà không chỉ định chức năng khác, chọn mục **chưa DONE có độ ưu tiên cao nhất**.
- Trước khi code, tìm source để xác minh chức năng chưa tồn tại hoặc chưa hoàn chỉnh.
- Tận dụng foundation hiện có; không tạo hệ thống trùng chức năng.
- **Mỗi lượt chỉ triển khai một chức năng lõi.**
- Sau khi chức năng đó hoàn tất, chạy test/CI, merge/deploy theo workflow, cập nhật `PROJECT_STATUS.md` + `ROADMAP.md`, rồi **dừng và chờ người dùng nói “tiếp tục”**.
- Không tự nhảy sang mục tiếp theo trong cùng lượt.
- Nếu một mục đã có foundation, nâng foundation đó thành trung tâm hoàn chỉnh thay vì viết lại từ đầu.

## Giai đoạn mới — Production-grade 1.31.x → 2.0

Yêu cầu addon riêng đã bổ sung: **Bot Telegram 1.1.0** — media/bình chọn/nút, gửi nhiều chat, chủ bot, quản trị nhóm/kênh, hồ sơ và realtime. Phạm vi này không thay đổi thứ tự roadmap lõi. Chi tiết vận hành tại [TELEGRAM_BOT.md](TELEGRAM_BOT.md).

> Baseline rà soát ngày 2026-10-06: core cũ P0–P9 đã hoàn tất. Giai đoạn này ưu tiên độ tin cậy, khả năng scale, bảo mật và khả năng phục hồi thay vì tiếp tục tạo thêm “trung tâm” trùng foundation hiện có.

### P0 — Release Hygiene & Reproducible Workspace

**Trạng thái:** DONE — core 1.31.3.

**Đã hoàn tất:**

- Xác định root cause permission drift: Git chỉ lưu executable bit của file thường nên file được editor/tool tạo ở `0600` vẫn commit dưới `100644`; `git reset --hard` không đảm bảo sửa lại group/other read bits.
- Deploy pin `umask 022`, tự đối chiếu tracked files với Git index, chuẩn hóa `100644 → 0644` / `100755 → 0755`, verify trước Docker build và làm tương tự khi rollback.
- Thêm `npm run release:hygiene`: bắt permission drift, package/package-lock version/dependency drift, Docker/CI không dùng `npm ci`, host `node_modules` lọt build context và `.well-known` bị track.
- `release:check` và Fast CI đều chạy hygiene check; production image tiếp tục cài dependency bằng clean `npm ci --omit=dev`.
- Đã chuẩn hóa các tracked file mode 600 tồn tại trên production source; test/release chạy trong clean workspace thay vì host `node_modules`.
- Tài liệu môi trường source checkout / Docker build context / test workspace / runtime image tại [RELEASE_HYGIENE.md](RELEASE_HYGIENE.md).

**Kết quả:** checkout sạch kiểm thử bằng non-root, tracked source/test không còn mode 600; dependency graph lấy từ lockfile thống nhất giữa CI và image; deploy báo/repair drift trước build; `.well-known/` vẫn ngoài release scope.

### P1 — Distributed Realtime, Presence & Rate Limit

**Trạng thái:** DONE — core 1.32.0.

**Foundation tái sử dụng:** Redis L2/PubSub, Socket.IO, AuthSession, Permission Engine.

**Đã hoàn tất:**

- Thêm Redis cluster bridge tương đương Socket.IO Redis adapter ở tầng realtime facade hiện có; giữ một điểm phát event trung tâm, không để module nghiệp vụ tự gọi Redis/Socket.IO rải rác.
- Room/user/role/permission/admin/system events được relay cross-instance; publisher bỏ self-message nên không duplicate.
- Session/user invalidation tác động cả socket đã kết nối lẫn socket đang handshake trên mọi Node instance.
- User + visitor presence connect/touch/disconnect được replicate; node mới sync live state từ cluster, stale entry vẫn tự hết theo TTL.
- Production chuyển `RATE_LIMIT_STORE` mặc định sang Redis; fixed-window counter atomic qua Lua và fail-open sang memory khi Redis lỗi, trừ flow `failClosed`.
- Module Registry hiển thị cluster driver/status, event published/received và shared rate-limit hits.
- Full CI có Redis 8 và regression thật với hai Node process + hai Socket.IO server: room delivery, presence, permission snapshot, session replace và quota chung.

**Chi tiết:** [DISTRIBUTED_REALTIME.md](DISTRIBUTED_REALTIME.md).

**Kết quả:** hai app instance có cùng realtime/session/presence/rate-limit semantics; Redis là distribution layer còn MongoDB vẫn là source of truth.

### P2 — CSP & Browser Security Hardening

**Trạng thái:** DONE — core 1.35.0.

**Baseline trước P2:** CSP còn script-src unsafe-inline/unsafe-eval và style-src unsafe-inline do Metronic/legacy compatibility.

Phạm vi:

- Đo/report vi phạm trước khi siết policy.
- Loại unsafe-eval trước.
- Chuyển inline script cần thiết sang file hoặc nonce/hash.
- Tách policy chặt cho /admin, /auth, /api khỏi public appearance/custom code.
- Giữ CAPTCHA Google/Cloudflare đúng nguồn tối thiểu.
- Rà custom CSS/JS để không buộc nới CSP cho trang quản trị/xác thực.
- Thêm regression test cho headers, nonce/hash và các trang login/register/admin.

**DONE:** core 1.35.0 — admin/auth dùng request nonce, admin/auth/API không còn unsafe-eval hoặc unsafe-inline trong script-src; inline event handler bị chặn, CAPTCHA giữ source tối thiểu, CSP report collector + public report-only candidate được bật, Chromium regression xác nhận login/register/admin không có enforce violation. Public/style inline compatibility được giữ có chủ đích cho bước hardening tiếp theo. Chi tiết: [CSP_HARDENING.md](CSP_HARDENING.md).

### P3 — Disaster Recovery & Restore Drill

**Trạng thái:** DONE — core 1.36.0.

**Foundation tái sử dụng:** Backup/Verification, offsite foundation, Object Storage, SystemTask, Audit.

Phạm vi:

- Định nghĩa RPO/RTO thực tế.
- Backup MongoDB + volume cần thiết + cấu hình/secret metadata an toàn.
- Offsite backup lifecycle và retention.
- Restore từ backup/offsite vào môi trường sạch.
- Kiểm tra checksum/manifest trước restore.
- Restore drill định kỳ có SystemTask/Audit/Incident nếu fail.
- Runbook mất VPS, mất Mongo volume, lỗi object storage, rollback version.

**DONE:** core 1.36.0 — RPO/RTO rõ ràng, recovery.json kiểm checksum toàn bộ DB/source/runtime, backup thêm addon-data, offsite AES-GCM có retention/delete/direct verify, restore drill local/offsite chạy Mongo + source + runtime trong môi trường cách ly qua SystemTask/Audit/Event/Incident, có clean-machine CLI và runbook mất VPS/Mongo/object storage/rollback. Integration test dựng recovery point và phát hiện archive bị sửa trước restore. Chi tiết: [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md).

### P4 — SLO, Metrics & Capacity

**Trạng thái:** DONE — core 1.34.0.

**Foundation tái sử dụng:** System Health, Database Health, Incident Center, Event Timeline, Analytics.

Phạm vi:

- Theo dõi p50/p95/p99 latency, error rate, event-loop lag, memory, Mongo/Redis latency.
- SLO/threshold cho auth, API admin, webhook, job queue và public pages.
- Capacity dashboard theo request rate/job backlog/socket count.
- Alert chỉ khi vượt ngưỡng có ý nghĩa; tránh duplicate Incident.
- Load test có profile rõ: guest traffic, login burst, webhook burst, addon/public share.

**DONE:** core 1.34.0 — rolling metrics 15 phút cho Auth/Admin API/Public/Webhook/Job, p50/p95/p99 + error rate, event-loop/RSS/Mongo/Redis, backlog/socket/RPS dashboard, baseline 5 phút có retention, threshold cấu hình được, Incident/Event Timeline chống trùng và 4 load-test profile an toàn. Chi tiết: [SLO_CAPACITY.md](SLO_CAPACITY.md).

### P5 — Admin Frontend Modularization & Information Architecture

**Trạng thái:** DONE — core 1.33.0.

**Baseline trước P5:** public/js/admin.js khoảng 4.2k dòng; sau P5 entry core còn khoảng 616 dòng và feature được tách theo module lazy-load.

Phạm vi:

- Giữ một entry loader trung tâm, nhưng tách từng group/tab lớn thành module dễ debug.
- Không tăng số require/mount backend rải rác.
- Chuẩn hóa Website/System/Hệ Thống Nâng Cao theo information architecture mới.
- Tận dụng Metronic 8.2.1, dark/system theme, responsive và accessibility.
- Giữ deep-link /admin?tab=... tương thích.
- Browser test cho navigation/quyền/subtab/mobile.

**DONE:** core 1.33.0 — admin entry chỉ điều phối/helper/quyền/lifecycle; 6 module feature có cleanup riêng, dependency theo tab được lazy-load, deep-link `/admin?tab=...` và API contract giữ nguyên.

### P6 — Addon Trust, Isolation & Lifecycle

**Trạng thái:** DONE — core 1.37.0.

**Foundation tái sử dụng:** Addon manager, ZIP inspection, permissions/capabilities, rollback revisions, Module Registry.

Phạm vi:

- Trusted publisher/signature hoặc checksum allowlist cho addon chính thức.
- Permission/capability diff trước update.
- Resource budget: upload/body/job/runtime/cron/network phù hợp từng capability.
- Health/quarantine theo addon, không kéo core xuống.
- Rollback version + migration compatibility rõ.
- Audit install/update/enable/disable/permission/data migration.
- Test addon lỗi, addon treo, addon upgrade fail và rollback.

**DONE:** core 1.37.0 — content-checksum trust + official source verification, capability fingerprint approval, worker permission isolation, host-mediated network, resource budgets, addon-local health/quarantine, migration compatibility, rollback, lifecycle audit và crash/hang/upgrade-fail regression. Một addon lỗi không làm mất availability của core hoặc addon khác. Chi tiết: [ADDON_TRUST_ISOLATION.md](ADDON_TRUST_ISOLATION.md).

### P7 — External Provider & Release Smoke Matrix

**Trạng thái:** DONE — core 1.38.1.

**Lý do:** CI hiện dùng provider doubles tốt, nhưng Google/Facebook/CAPTCHA/Turnstile với key thật vẫn cần smoke sau cấu hình.

Phạm vi:

- Smoke checklist cho Google OAuth, Facebook OAuth, reCAPTCHA v2/v3, Turnstile, Telegram OTP, SMTP, S3/R2/MinIO.
- Không đưa secret production vào CI.
- Browser matrix desktop/mobile cho auth, admin navigation, theme system và i18n.
- Release candidate smoke trên staging hoặc tài khoản test trước production.
- Ghi kết quả provider thực tế vào release evidence.

**DONE:** core 1.38.1 — ProviderSmoke evidence gắn core version + exact release SHA; live smoke Google/Facebook/CAPTCHA/Telegram/SMTP/S3; production public-browser smoke chạy hậu deploy trên GitHub runner thay vì ép VPS ít RAM mở Chromium; admin browser matrix dùng disposable MongoDB; Metronic Provider & Release Smoke Center, CLI release:smoke và rollback runbook. Chỉ provider thực sự bật mới release-blocking; configured-but-disabled là INACTIVE. Chi tiết: [PROVIDER_RELEASE_SMOKE.md](PROVIDER_RELEASE_SMOKE.md).

### Thứ tự thực hiện giai đoạn mới

P0 → P1 → P2 → P3 → P4 → P5 → P6 → P7

Ngoại lệ: bug production hoặc lỗ hổng xác nhận được luôn được ưu tiên trước roadmap.

## Bổ sung theo yêu cầu

- [x] Google/Facebook login, OTP Telegram thay mật khẩu và Google reCAPTCHA v3 — core 1.28.0; xem [AUTH_METHODS.md](AUTH_METHODS.md).
- [x] P6 Object Storage Drivers — core 1.27.0; xem [OBJECT_STORAGE.md](OBJECT_STORAGE.md).
- [x] P7 Event Timeline nâng cao — core 1.28.0; xem [EVENT_TIMELINE.md](EVENT_TIMELINE.md).
- [x] P8 Redis / Distributed Cache — core 1.29.0; xem [CORE_CACHE.md](CORE_CACHE.md).
- [x] P9 Module Auto-Recovery — core 1.30.0; xem [MODULE_AUTO_RECOVERY.md](MODULE_AUTO_RECOVERY.md).

## Đã hoàn tất

- [x] Secrets / Credentials Center
- [x] Permission Engine
- [x] Event Bus
- [x] Persistent Job Queue
- [x] Migration Manager
- [x] Feature Flags
- [x] Incident Center
- [x] Security Defense Center
- [x] Core Storage / Media Manager
- [x] Object Storage Drivers
- [x] Data Retention Manager
- [x] Module Registry / Dependency Health
- [x] Repair Tools
- [x] Core Caching Layer
- [x] Data Import / Export Center
- [x] Trash / Soft Delete / Restore Center
- [x] API Management Center
- [x] Webhook Platform
- [x] Database & Index Health Manager
- [x] Event Timeline nâng cao
- [x] Redis / Distributed Cache
- [x] Module Auto-Recovery

## Ưu tiên tiếp theo

### P0 — Webhook Platform

**Trạng thái:** DONE (core 1.20.0; CI/CD của commit hiện tại là nguồn xác nhận rollout)

**Chi tiết:** `docs/WEBHOOKS.md`; endpoint, chữ ký HMAC, delivery log, retry/replay, phục hồi pending, quyền và UI đã triển khai.

**Lý do ưu tiên:** Event Bus + Job Queue đã sẵn, nên Webhook là lớp tích hợp ngoài tự nhiên tiếp theo và dùng lại được cho core/addon.

Mục tiêu tối thiểu:

- Webhook endpoint CRUD.
- Chọn event để subscribe.
- Secret ký HMAC.
- Delivery chạy qua Job Queue.
- Retry/backoff.
- Timeout + giới hạn response body.
- Delivery log: request, response status, duration, attempts, error.
- Enable/disable endpoint.
- Manual retry.
- Test webhook.
- Permission `webhooks.read/write`.
- Core Platform/Admin UI theo Metronic.
- Audit Log.
- Event examples phải dùng Event Bus hiện có, không tạo event system thứ hai.

Hoàn thành P0 rồi dừng.

### P1 — API Management Center

**Trạng thái:** DONE — core 1.22.0
**Source:** services/apiScopes.js, services/apiManagement.js, models/ApiUsageHour.js, public/js/api-management.js.
**Chi tiết:** [API_MANAGEMENT.md](API_MANAGEMENT.md). Quota MongoDB theo key, audit lifecycle, usage TTL 30 ngày, admin grants và realtime. Rollout đối chiếu CI/CD commit hiện tại.

Mục tiêu:

- API key riêng cho external app/addon integration.
- Scope.
- Expiration.
- Revoke/rotate.
- Rate limit.
- Last used / usage metrics.
- Audit.
- Admin UI.
- Không dùng JWT login của user như API key lâu dài.

### P2 — Trash / Soft Delete / Restore Center

**Trạng thái:** DONE — core 1.23.0
**Source:** services/trash.js, models/TrashResource.js, public/js/trash.js; core.features và native addon API.
**Chi tiết:** [TRASH.md](TRASH.md); rollout đối chiếu CI/CD commit hiện tại.

Mục tiêu:

- Soft delete registry.
- Restore.
- Delete forever.
- Auto purge theo retention.
- Actor/resource/snapshot metadata.
- API để addon đăng ký resource có thể đưa vào Trash.

### P3 — Database & Index Health Manager

**Trạng thái:** DONE (core 1.21.0; ưu tiên phần 4 theo yêu cầu ngày 2026-10-05)
**Chi tiết:** `docs/DATABASE_HEALTH.md`. Dùng lại Repair Tools; metadata size/count, ping, serverStatus operations/connections, hourly history 30 ngày và growth đã triển khai. Không bật profiler.

Mục tiêu:

- Collection size/doc count.
- Index size.
- Missing/extra/drift overview.
- Growth trend.
- Connection health.
- Query/operation health nếu có dữ liệu đáng tin.
- Repair action phải tái sử dụng Repair Tools, không duplicate.

### P4 — Data Import / Export Center

**Trạng thái:** DONE — core 1.24.0
**Source:** services/dataTransfer.js, models/DataTransferPlan.js, public/js/data-transfer.js.
**Chi tiết:** [DATA_TRANSFER.md](DATA_TRANSFER.md). JSON safe configs/roles/features/site/layout; preview/validation, CAS, partial result, draft-only và SystemTask/Audit. Rollout đối chiếu CI/CD commit hiện tại.

Mục tiêu:

- Export/import JSON, CSV hoặc ZIP tùy loại dữ liệu.
- Preview + validation + dry-run trước import.
- Config/roles/feature flags/site settings/layout và các resource an toàn khác.
- SystemTask + Audit cho tác vụ dài.
- Không import secret không mã hóa.

### P5 — Secrets / Credentials Center

**Trạng thái:** DONE — core 1.25.0
**Source:** services/credentials.js, services/credentialProviders.js, models/CredentialCheck.js, public/js/credentials.js.
**Chi tiết:** [CREDENTIALS.md](CREDENTIALS.md). Hệ Thống Nâng Cao là tab Admin riêng; encrypted Config/CAS, metadata/validation, quyền/audit/socket. Rollout đối chiếu CI/CD commit hiện tại.

Mục tiêu:

- Inventory secret theo provider/module.
- Masked display.
- Rotate/update.
- Last updated / validation status.
- Permission riêng.
- Không hiển thị plaintext secret trong UI/log.

### P6 — Object Storage Drivers: S3 / R2 / MinIO

**Trạng thái:** DONE (core 1.27.0)
**Hướng dẫn:** [OBJECT_STORAGE.md](OBJECT_STORAGE.md) — signed S3, encrypted keys, checksum copy giữ local, health/grants/audit/socket. Chưa có reverse migration/remote backup; giới hạn được ghi rõ.
**Foundation:** Core Storage abstraction.

Mục tiêu:

- Driver interface tương thích Core Storage.
- S3-compatible backend trước.
- Migration/copy tool local → object storage.
- Health/status.
- Không đổi URL/module contract nếu không cần.

### P7 — Event Timeline nâng cao

**Trạng thái:** DONE — core 1.28.0
**Foundation tái sử dụng:** Event Bus + CoreEvent.
**Chi tiết:** [EVENT_TIMELINE.md](EVENT_TIMELINE.md).

Đã hoàn tất:

- search/filter nâng cao,
- correlation/request ID tự động từ request context,
- actor/resource linkage,
- deep links tới Incident/SystemTask/Audit,
- retention visualization dùng Data Retention Manager hiện có,
- index migration và regression test.

Không tạo event store mới.

### P8 — Redis / Distributed Cache

**Trạng thái:** DONE — core 1.29.0
**Foundation:** Core Cache API.
**Chi tiết:** [CORE_CACHE.md](CORE_CACHE.md).

Đã hoàn tất:

- L1 memory giữ API đồng bộ hiện tại; Redis L2 nằm hoàn toàn sau Core Cache API.
- `remember()` đọc Redis khi L1 miss; module/addon không gọi Redis trực tiếp.
- Pub/Sub invalidation giữa nhiều Node instance; namespace có rebuilder tự reload nguồn bền vững.
- Namespace/TTL/metrics/rebuilder semantics giữ tương thích.
- Fail-open sang memory nếu Redis unavailable; Module Registry báo degraded.
- Docker Redis private network, AOF persistence, healthcheck và Core Platform metrics.

### P9 — Module Auto-Recovery

**Trạng thái:** DONE — core 1.30.1
**Foundation:** Module Registry + Repair Tools + SystemTask.
**Chi tiết:** [MODULE_AUTO_RECOVERY.md](MODULE_AUTO_RECOVERY.md).

Đã hoàn tất:

- Chỉ cho phép Repair Tool `autoSafe: true`, non-destructive và risk low tự chạy.
- Policy hiện tại: Redis reconnect, Config cache rebuild và Permission Engine cache rebuild; các action destructive/manual-only không được tự chạy.
- Hai health check lỗi liên tiếp trước recovery, cooldown 5 phút.
- Circuit breaker mở 30 phút sau 3 recovery thất bại trong cửa sổ 30 phút.
- State/lease lưu MongoDB để nhiều Node instance không chạy trùng recovery.
- Mỗi recovery chạy qua SystemTask, ghi Audit và Incident.
- Không tự restart process/container, disable addon hay chạy repair destructive.

## Cách cập nhật trạng thái

Khi hoàn thành một mục:

1. Đổi `[ ]` thành `[x]` hoặc ghi `DONE`.
2. Ghi commit/PR chính vào `PROJECT_STATUS.md` nếu hữu ích.
3. Nếu phát hiện foundation mới làm thay đổi thứ tự ưu tiên, cập nhật roadmap và nêu lý do.
4. Mục tiếp theo trở thành mục chưa DONE có priority cao nhất.
5. Dừng; không tự triển khai mục kế tiếp nếu người dùng chưa yêu cầu.
