# Quy tắc kiểm thử và triển khai

## CI cadence — 2026-10-08

- Mỗi thay đổi: test liên quan và Fast CI trên commit mới nhất trước merge.
- Mỗi deploy: health/readiness, kiểm đúng runtime SHA và smoke provider hiện có.
- Full CI: mỗi thứ Hai 04:15 Việt Nam (cron UTC Chủ nhật 21:15), khi yêu cầu “test toàn bộ”, hoặc trước merge thay đổi lớn về đăng nhập, phân quyền, migration, backup/restore.
- PR thay đổi lớn phải gắn nhãn full-ci-required trước khi đủ điều kiện merge; chờ Full CI thực sự completed/success trên head mới nhất. Skipped không phải PASS.
- Full CI pre-merge kiểm source trên môi trường riêng, không ghi certification cho SHA chưa deploy.
- Full CI thủ công trên main: SHA đầy đủ hoặc để trống lấy main hiện tại; production=true kiểm browser production và ghi evidence. SHA chưa deploy dùng production=false.
- Deploy thường không gọi Full CI. Health/readiness có thể PASS khi certification awaiting_evidence; không mượn evidence SHA cũ. Lịch GitHub có thể chạy trễ.

