# Rà soát QuangIT sau P0–P7 — 08/10/2026

## Kết luận

QuangIT đã có đủ nền tảng lõi để chuyển sang giai đoạn củng cố vận hành. Không nên xây lại các trung tâm đã có. Ưu tiên tiếp theo là làm tác vụ nền, migration và release evidence an toàn khi restart hoặc chạy nhiều instance; sau đó hoàn thiện phục hồi, quan sát và các luồng người dùng.

Đây là rà soát source theo ranh giới kiến trúc và kiểm tra HTTP chỉ đọc, không phải chứng nhận toàn bộ production hoặc kiểm thử xâm nhập. Những điểm dưới đây phân biệt rõ hành vi xác nhận từ source, tác động suy luận và trạng thái chưa kiểm chứng.

## Baseline và bằng chứng

- Repository: `ismd5/myapp`, nhánh `main`.
- Source được cố định tại `158e1ae2f2fa0bddf53c84377a2037a66134ca71` (PR #200); package version `1.38.1`.
- P7 merge ở `f47fa0ee48cc8a76ab001d77f4688c3931777d83` (#198), follow-up ở `7cad020cf28d2ddeb00bba5f50633f140460f806` (#199).
- PR #199: CI run `37664864431` completed/success trên head `be5214a111e2a6ebd3cf2cea83fc6b6134d1956c`.
- PR #200: CI run `37670318591` completed/success trên head `310f44de454129a3a8ba58dca874a3f03fca9df9`; run skipped trước đó không được tính PASS.
- HTTP production lúc khoảng 08:16 ngày 08/10/2026, giờ Việt Nam: `/api/system/health` trả `status: ok`; `/api/system/ready` trả `ready: true`, MongoDB `up`.
- Hai endpoint này không trả deployed SHA, provider evidence hoặc trạng thái Redis. Vì vậy chưa xác nhận production đang chạy đúng SHA baseline và chưa xác nhận Full CI/Deploy Production mới nhất.
- Không có phiên SSH trong môi trường rà soát này; không đọc database production, log container, cấu hình provider hay backup thật.
- Chưa chạy lại toàn bộ release/unit/integration/browser suite trên checkout đầy đủ. Clone private repository không có credential trong shell; source được đọc qua GitHub với SHA cố định.
- Đã chạy harness cô lập, chỉ dùng stub model, gọi trực tiếp `jobQueue.init()` và `systemTasks.init()`: xác nhận cả hai dùng filter toàn cục `{ status: "running" }`. Đây là kiểm chứng filter, không phải tái hiện đầy đủ race trên hai process/MongoDB.
- Đã đọc `AGENTS.md`, `PROJECT_STATUS.md`, `ROADMAP.md`, các tài liệu P3/P4/P6/P7 và source bootstrap/router, queue/task/cron, migration, realtime/rate limit, SLO, email, storage, backup, addon và deploy/Full CI.
- `first_app.zip` là bản cũ dùng MySQL/Sequelize, gom module tại `app/index.js`, `models/index.js`, `routers/index.js`; chỉ dùng làm tài liệu phong cách. Không lấy nó làm source hiện tại và không nhập lại khóa hoặc banking vào core.

## P0–P7 hiện ở đâu

| Mục | Nội dung | Trạng thái source/tài liệu | Giới hạn xác nhận hiện tại |
| --- | --- | --- | --- |
| P0 | Release Hygiene | Đã có, core 1.31.3 | Cần kiểm chứng image/deploy cụ thể khi phát hành |
| P1 | Distributed Realtime/Presence/Rate Limit | Đã có, core 1.32.0 | Không đồng nghĩa mọi tác vụ nền/migration đã an toàn nhiều instance |
| P2 | CSP Hardening | Đã có, core 1.35.0 | Admin/auth siết nonce; public/custom code vẫn có compatibility policy |
| P3 | Disaster Recovery | Đã có, core 1.36.0 | RPO/RTO vận hành phụ thuộc backup, khóa ngoài VPS, offsite và drill thật |
| P4 | SLO/Capacity | Đã có, core 1.34.0 | Metrics tiến trình cần phân biệt với metrics toàn cluster |
| P5 | Admin Modularization | Đã có, core 1.33.0 | Giữ lifecycle/lazy-load/deep-link khi bổ sung tab |
| P6 | Addon Trust/Lifecycle | Đã có, core 1.37.0 | Native addon vẫn là trusted code trong process |
| P7 | Provider/Release Smoke | Đã có, core 1.38.1, #198/#199 merged | DONE lịch sử theo tài liệu; readiness của release hiện tại phải đọc evidence đúng SHA |

Không hạ toàn bộ P0–P7 về chưa làm. Các phát hiện dưới đây là phần cần củng cố sau foundation, và trạng thái rollout chưa xác nhận phải được giữ riêng với trạng thái source.

## Phát hiện theo mức ưu tiên

### F01 — Cao: phục hồi Job Queue/SystemTask tác động công việc của instance khác

**Xác nhận:** `services/jobQueue.js:init()` chuyển mọi CoreJob `running` thành `retry`, xóa worker/lock; không lọc owner hoặc lease hết hạn. `models/CoreJob.js` có `lockedAt/workerId` nhưng chưa có lease heartbeat/expiry. `services/systemTasks.js:init()` đánh dấu mọi task `running` là failed khi khởi động.

**Tác động suy luận:** khi instance B khởi động lúc A đang làm việc, B có thể lấy lại job A vẫn đang chạy hoặc làm task A hiển thị thất bại. Side effect có thể lặp; một worker treo cũng chưa có đường reclaim rõ ràng khi không restart. Chưa quan sát sự cố này trên production.

**Cần làm:** owner/run token, lease expiry/heartbeat, compare-and-set kết quả; chỉ recover owner mất lease; idempotency ở side effect; shutdown ngừng claim và drain có thời hạn. Dùng lại mẫu lease của `cron.js` và `operationLock.js`.

### F02 — Cao khi scale: Migration Manager chỉ khóa trong process

**Xác nhận:** `services/migrations.js` dùng biến `busy`; `server.js` gọi `migrations.init({ autoApply: true })` trên mỗi app startup. Trạng thái được kiểm tra trước khi thực thi `migration.up()`; chưa có distributed claim trước bước này.

**Tác động suy luận:** hai instance có thể cùng thấy migration pending và cùng chạy `up()`. Unique record sau thực thi không bảo đảm side effect chỉ xảy ra một lần.

**Cần làm:** lease Mongo dùng chung cho apply/rollback; fencing/checksum/owner; migration chạy bởi một runner và app kiểm tra schema compatibility; test hai process khởi động đồng thời, runner crash và migration drift.

### F03 — Cao: release evidence còn phụ thuộc thao tác ngoài pipeline

**Xác nhận:** `full-ci.yml` chạy public browser và lưu log, nhưng chưa có bước tự ghi `browser_public/browser_ci` về ProviderSmoke. `deploy.sh` kết thúc sau health/readiness, chưa chạy live provider smoke hoặc release-readiness gate. Search `record-browser-ci/public` tìm được CLI và tài liệu, chưa tìm thấy wiring workflow tự ghi kết quả.

**Tác động:** deploy thành công chưa đồng nghĩa P7 ready; release mới đổi SHA có thể khiến evidence trước đó stale cho đến khi vận hành ghi lại.

**Cần làm:** release state deploy → health → providers → Full CI/browser → record verified evidence → ready, theo đúng SHA thực tế. Provider secret vẫn ở VPS; không đưa vào CI. Run cũ không được cập nhật trạng thái release mới; lỗi phải tạo Incident và hướng dẫn rollback rõ.

### F04 — Trung bình: thiếu RELEASE_SHA làm lỏng kiểm tra evidence

**Xác nhận:** `releaseSmoke.releaseSha()` trả chuỗi rỗng nếu env không hợp lệ; `snapshot()` dùng `!rel.releaseSha || evidence.releaseSha === rel.releaseSha`. `recordBrowserEvidence()` chỉ chặn mismatch khi currentSha có giá trị. Dockerfile mặc định build arg là `unknown`.

**Tác động suy luận:** image build thủ công thiếu SHA có thể nhận evidence cùng version nhưng từ release khác. Deploy chuẩn có truyền SHA; chưa thấy production mắc cấu hình này.

**Cần làm:** production release readiness fail closed nếu SHA thiếu/không hợp lệ; hiển thị UNKNOWN rõ, không tự coi PASS; kiểm tra runtime identity ở gate.

### F05 — Trung bình: SLO history nhiều instance có thể ghi đè nhau

**Xác nhận:** `sloCapacity.current()` đọc RPS/RSS/socket từ process hiện tại; `persist()` upsert bằng `{ bucket }` cho mẫu 5 phút, không có instance ID trong key.

**Tác động suy luận:** A/B cùng ghi một bucket khiến lịch sử phản ánh writer cuối, không phải tổng cluster. Đánh giá capacity có thể thiếu tải.

**Cần làm:** lưu sample theo instance + bucket, aggregate cluster với semantics rõ. Cộng counters/RPS/socket đúng nguồn; không cộng percentile hoặc trộn backlog DB dùng chung nhiều lần. Có trạng thái missing/degraded node và retention.

### F06 — Trung bình: giới hạn response provider được kiểm sau khi đọc toàn bộ body

**Xác nhận:** `releaseSmoke.requestJson()` gọi `response.text()` rồi mới kiểm 64 KiB.

**Tác động suy luận:** giới hạn này chưa chặn allocation trong lúc đọc; timeout có nhưng không thay thế streaming byte cap. Target provider cố định; đây là hardening debt, chưa phải bằng chứng khai thác.

**Cần làm:** đọc stream có byte cap/abort, kiểm content length khi có; tái sử dụng HTTP helper có sẵn; test body lớn/chậm/lỗi encoding.

### F07 — Giới hạn thiết kế: native addon không có cách ly process

**Xác nhận:** tài liệu P6 nói native là trusted process code; `native.js` dùng require và hook trong main process. Promise timeout không dừng được vòng lặp CPU đồng bộ hoặc side effect đã bắt đầu.

**Tác động:** không thể coi timeout/quarantine là bảo đảm native addon luôn không ảnh hưởng core. Worker addon có mức containment khác.

**Cần làm:** giữ trust approval hiện có và ghi rõ guarantee; thử runner process riêng cho addon native cần cách ly mạnh, host API nhỏ và budget, trước khi xem xét chuyển diện rộng. Không tuyên bố Worker/Node permission là sandbox tuyệt đối.

### F08 — Cần bằng chứng vận hành: DR và provider thật

**Xác nhận từ tài liệu:** P3 có RPO 24 giờ/RTO 120 phút, DR-ready manifest, local/offsite drill và lịch opt-in. P7 tài liệu rollout ghi Google/Facebook inactive vì chưa có credential đăng ký; không yêu cầu bật chúng để hoàn tất roadmap.

**Chưa xác nhận hiện tại:** backup mới nhất, cron đang bật, khóa khôi phục ngoài VPS, offsite được cấu hình, drill gần nhất, provider nào hiện bật và PASS evidence đúng deployed SHA.

**Cần làm:** kiểm kê chỉ đọc trước, thử restore trên môi trường cách ly; không restore production để kiểm tra. Setup dịch vụ ngoài chỉ khi có cấu hình thực tế; báo INACTIVE/NOT CONFIGURED đúng nghĩa.

## Bao phủ hệ thống và phần cần kiểm tiếp

| Nhóm | Foundation hiện có / đối chiếu | Công việc tiếp |
| --- | --- | --- |
| Auth/session/permission | Cookie auth, permission engine, realtime invalidation, provider smoke; kiểm ranh giới middleware/realtime | Regression đầy đủ login → 2FA/passkey → revoke → quyền trên nhiều instance; chưa chứng nhận mọi route |
| API/Webhook/Event/Jobs | Các trung tâm đã có theo inventory; queue/API management source đã đối chiếu | Async ownership, idempotency, contract và quota tests; không tạo queue/event bus mới |
| DB/Migration/Retention | Migration, index health, retention có nền | Distributed migration gate và schema compatibility; không tự drop index dư |
| Email/Notifications | Email outbox lease, encrypted payload, chi tiết SMTP, realtime; SMTP verify không gửi email | Kiểm delivered/accepted/rejected, reconnect, expiry và quyền xem nội dung; không hứa exactly-once SMTP |
| Backup/DR/Storage | Backup manifest/verification/locks, local/S3 facade, DR runbook | Bằng chứng drill thật, hoàn thiện vòng đời media và chuyển storage có resume/checksum |
| Security/CSP/Defense | Nonce protected pages, sensitive paths, rate limit, defense foundation | Regression public/profile/share/addon/CSP theo quyền; không có kết luận CVE/dependency audit mới |
| Admin/Site/i18n/PWA | Modularization, shared socket, Metronic, deep-link | Luồng desktop/mobile/vi-en/light-dark và cleanup tab; chưa browser-QA toàn app trong lượt này |
| Addon ecosystem | Trust, capabilities, budget, worker/native, lifecycle; #200 Telegram sample | Ma trận tương thích từng gói đã cài; sample source update không tự cập nhật installed addon |
| Deploy/Runtime | Docker non-root, clean npm ci, health/readiness, rollback source | Evidence orchestration, identity và failure cases; chưa kiểm host resource/volume/nginx bằng SSH |

## Roadmap mới và tiêu chí đóng việc

Thực hiện theo [ROADMAP.md](ROADMAP.md), giai đoạn **R0–R7**. R0 và R1 phải xong trước mở rộng nhiều app instance. R2 khóa tính đúng của release. R3 biến foundation phục hồi thành bằng chứng vận hành. R4–R7 hoàn thiện quan sát, chất lượng người dùng, addon và dữ liệu.

Mỗi mục cần regression sát lỗi, CI đúng head, merge theo bảo vệ nhánh, deploy đúng SHA khi có thay đổi runtime, health/readiness và evidence liên quan. Với tài liệu-only, không tăng app version hoặc ghi DONE cho chức năng chưa triển khai. Giữ Metronic 8.2.1, mount/load tập trung, toast/action menu và shared App.socket theo AGENTS.md.

Không tự triển khai R0 trong lượt rà soát này; chỉ chuẩn bị kế hoạch và bàn giao trạng thái. Không thay provider settings, addon đã cài, backup, dữ liệu hoặc cấu hình production.
