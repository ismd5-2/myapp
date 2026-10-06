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
