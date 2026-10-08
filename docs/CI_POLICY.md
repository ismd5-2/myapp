# Quy tắc kiểm thử và triển khai

## Tối ưu chi phí CI — 2026-10-09

- Credential Browser không cấp runner cho draft hoặc PR đã có `full-ci-required`: bốn file browser này vẫn chạy trong Full CI; merge cần Full CI completed/success đúng head. Skipped không phải bằng chứng PASS.
- Auto Merge chỉ cấp runner sau CI của PR; CI main vẫn kiểm merge SHA và kích hoạt deploy.
- Thêm nhãn ngoài `full-ci-required` không chạy lại hoặc hủy Full CI đang chạy.
- Log/screenshot artifact giữ 7 ngày; log Actions theo retention của repo. Xóa artifact không hoàn lại phút đã dùng.
- Workflow changes được Fast CI chọn regression `ci-auto-merge`. Giữ cancellation commit cũ, cache npm, lịch Full CI và gate deploy.
- Soạn PR dạng draft, test/format local và gom sửa trước push; gắn `full-ci-required` trước khi mở ready nếu cần Full CI. Nếu bỏ nhãn này, đồng bộ commit mới hoặc reopen PR để Credential Browser chạy lại khi thuộc paths của workflow.
- Không tăng ngân sách billing, không chuyển runner sang VPS production, không bỏ kiểm tra bắt buộc. Savings phụ thuộc số PR/run thực tế.

## CI cadence — 2026-10-08

- Mỗi thay đổi: test liên quan và Fast CI trên commit mới nhất trước merge.
- Mỗi deploy: health/readiness, kiểm đúng runtime SHA và smoke provider hiện có.
- Full CI: mỗi thứ Hai 04:15 Việt Nam (cron UTC Chủ nhật 21:15), khi yêu cầu “test toàn bộ”, hoặc trước merge thay đổi lớn về đăng nhập, phân quyền, migration, backup/restore.
- PR thay đổi lớn phải gắn nhãn full-ci-required trước khi đủ điều kiện merge; chờ Full CI thực sự completed/success trên head mới nhất. Skipped không phải PASS.
- Full CI pre-merge kiểm source trên môi trường riêng, không ghi certification cho SHA chưa deploy.
- Full CI thủ công trên main: SHA đầy đủ hoặc để trống lấy main hiện tại; production=true kiểm browser production và ghi evidence. SHA chưa deploy dùng production=false.
- Deploy thường không gọi Full CI. Health/readiness có thể PASS khi certification awaiting_evidence; không mượn evidence SHA cũ. Lịch GitHub có thể chạy trễ.

