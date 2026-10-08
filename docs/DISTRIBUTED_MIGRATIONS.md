# R1 — Distributed Migration & Compatibility Gate

Core **1.40.1**. Migration Manager dùng MongoDB; không thêm env/secret/provider.

## Ownership và startup

Một OperationLock `core-migrations` bao trùm toàn bộ batch apply hoặc rollback. Lease 120s/heartbeat 20s dùng R0 asyncLease; mỗi CoreMigration đang chạy cũng có owner/run token/lease và CAS riêng. Startup chờ tối đa 180s trước khi lỗi; không listen HTTP hoặc khởi động job/cron/addon trước khi schema tương thích. Một runner apply; node khác chờ rồi kiểm lại toàn bộ checksum.

Running hết lease chuyển INTERRUPTED, không tự replay. Failed/interrupted, checksum drift, migration trong DB không có ở source và migration chưa phân loại đều chặn startup. Readiness có `checks.migrations`; instance đang chạy kiểm lại compatibility mỗi 20s. Đây là readiness gate, không là middleware transaction hoặc thay thế LB/drain (R8).

File đã áp dụng giữ nguyên nội dung/checksum. Năm migration legacy có phân loại tương thích trong manager, không chỉnh file lịch sử. Migration mới phải khai báo `compatibility: "backward-compatible"` hoặc `"destructive"`; thiếu metadata là unknown, cần maintenance thủ công. Hook nhận `signal/assertLease`, deadline 300s. Metadata là lời cam kết của tác giả, cần review schema/data thật; không tự suy ra từ JavaScript.

## Maintenance và phục hồi

1. Dừng traffic, job/cron và các app worker trên mọi node; giữ Mongo/Redis. Không chạy source trước R1 song song với runner mới vì source cũ không dùng lease.
2. Xem Migration Manager hoặc CLI, backup/checkpoint và đối soát side effect đã xảy ra. Chỉ retry khi hook idempotent hoặc đã có kế hoạch sửa dữ liệu. Không đổi checksum để bỏ qua drift; phục hồi đúng artifact hoặc migration sửa mới theo kế hoạch review.
3. Chạy CLI bằng image của release và env/volume hiện tại. CLI không bootstrap server/job/addon:

```bash
docker compose run --rm --no-deps app node scripts/migrations.js list
docker compose run --rm --no-deps app node scripts/migrations.js apply-pending
docker compose run --rm --no-deps app node scripts/migrations.js apply MIGRATION_ID --confirm "RECOVER MIGRATION_ID"
docker compose run --rm --no-deps app node scripts/migrations.js apply MIGRATION_ID --confirm "MIGRATE MIGRATION_ID"
docker compose run --rm --no-deps app node scripts/migrations.js rollback --confirm "ROLLBACK MIGRATION_ID"
docker compose run --rm --no-deps app node scripts/migrations.js rollback --confirm "RECOVER MIGRATION_ID"
```

RECOVER áp dụng cho failed/interrupted: hướng up chỉ recover bằng apply, hướng down chỉ recover bằng rollback. MIGRATE dành cho pending destructive/unknown; không auto chạy lúc startup. Rollback chọn migration cuối theo thứ tự ID, chỉ có down và đúng checksum. Down không khai báo rollbackSafe cần ROLLBACK confirmation; failed down không tự chuyển thành applied và không tự chạy up. Không có down an toàn thì chặn; dùng checkpoint/forward fix đã review, không tự rollback dữ liệu.

Admin dùng App.prompt/confirm và toast hiện có; không thao tác khi Hủy/chuỗi xác nhận sai. API vẫn kiểm grant migration.read/write; CLI là thao tác operator có Audit riêng, SystemTask/Event/Incident dùng foundation hiện có.

4. Kiểm schema/checksum, chạy lại instance, health/readiness; mở traffic khi đúng artifact và ready. Sau rollback, source hiện tại còn pending nên readiness false; chọn artifact tương thích hoặc apply lại có kiểm soát.
5. Trước downgrade về source cũ, dừng toàn bộ worker; không dùng mixed-version rollout cho release R1 đầu tiên. Chưa bật LB production.

Lease và CAS bảo vệ trạng thái migration, không cưỡng bức dừng native hook/Mongo command đã gửi. Mất lease/crash sau side effect cần operator review, không hứa exactly-once. Không chạy restore và migration đồng thời. CoreMigration nằm trong backup để schema history đi cùng dữ liệu; OperationLock/SystemTask vẫn là registry vận hành ngoài restore.

## Kiểm chứng

Test hai process với database UUID cách ly: một runner; timeout/wait; heartbeat thật; serialized rollback; crash sau side effect không auto replay; recovery explicit; stale completion; checksum drift; source cũ gặp schema mới; destructive/failed hook bị chặn. Không thử destructive migration hoặc restore trên production.

## Gate tự động rollback deployment

Deploy chờ health/readiness tối đa 180 × 2s để không cắt migration sau 30s. Khi rollback source, dừng app mới, tạo manifest ID/checksum của OLD_COMMIT từ Git rồi chạy CLI read-only trên Mongo thực tế bằng image mới. Chỉ reset/build/start artifact cũ nếu toàn bộ history applied, checksum khớp, không có migration mới hơn target và target không còn pending. Failed/running/interrupted, DB unavailable hoặc manifest lỗi chặn auto rollback và giữ worker dừng; operator dùng runbook để đối soát/forward fix/checkpoint. Không tự rollback dữ liệu. Build/check thất bại trước khi startup chưa chạy hook mới, vẫn giữ app cũ theo flow hiện có. Rollback được phép pin RELEASE_SHA của artifact cũ.

## Evidence phát hành 2026-10-08

R1 DONE ở core 1.40.1, PR #204/#205/#206, release `096acd881f833c01f297989e3ebfa4acd015f7cc`. CI/deploy/runtime/Full CI [37725547293](https://github.com/ismd5/myapp/actions/runs/37725547293) PASS, gồm browser matrix và public browser smoke. Migration history production khớp checksum, readiness migrations compatible; gate rollback kiểm manifest với Mongo production ở chế độ read-only PASS. Provider/browser evidence đúng SHA được xác nhận sau deploy. Chi tiết tại PROJECT_STATUS.md. R2 là mục tiếp theo; chưa bật load balancing.
