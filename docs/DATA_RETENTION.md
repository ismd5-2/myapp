# Data Retention Manager

Data Retention Manager là nguồn cấu hình tập trung cho thời gian lưu dữ liệu lịch sử của QuangIT.

## Nhóm dữ liệu

| Key             | Mặc định | Scheduler          |
| --------------- | -------: | ------------------ |
| backups         |  30 ngày | backup_cleanup     |
| audit           |  90 ngày | audit_cleanup      |
| analytics       |  90 ngày | analytics_cleanup  |
| emails          |  90 ngày | email_cleanup      |
| systemLogs      |  90 ngày | system_log_cleanup |
| coreEvents      |  30 ngày | retention_cleanup  |
| systemTasks     |  30 ngày | retention_cleanup  |
| securityDefense |  30 ngày | retention_cleanup  |
| userActivity    |  90 ngày | retention_cleanup  |

Các giá trị được lưu trong Config theo dạng `retention_<key>_days` và không public.

## Tương thích Cron

Các cleanup Cron cũ vẫn giữ lịch chạy và trạng thái bật/tắt. Trường `cleanup.retentionDays` trong CronJob chỉ là mirror để giao diện cũ tiếp tục hiển thị đúng; khi thực thi, Cron đọc số ngày từ `services/retention.js`.

Job `retention_cleanup` chạy mặc định lúc 04:20 Asia/Ho_Chi_Minh để dọn CoreEvent, SystemTask, SecurityDefenseEvent và UserActivity.

## Mongo TTL

CoreEvent, SecurityDefenseEvent và UserActivity trước đây có TTL index cố định 30/90 ngày. Migration `20261005_002_retention_manager` đổi các TTL index đó thành index thường để Retention Manager thực sự kiểm soát thời hạn. TTL mang tính lifecycle như AuthSession/AuthToken/locks vẫn giữ nguyên.

## Admin

Core Platform → Data Retention cho phép:

- Xem số ngày lưu của từng nhóm.
- Xem cutoff hiện tại.
- Xem số record/file đang chờ dọn.
- Xem dung lượng có thể giải phóng ước tính.
- Xem scheduler thực tế từ Cron DB.
- Sửa retention 1–3650 ngày.
- Chạy cleanup thủ công với confirm, Audit Log và SystemTask.

Không dùng Retention Manager để quản lý TTL của token, session, rate-limit hoặc lock vì các TTL đó là cơ chế bảo mật/vòng đời chứ không phải lịch sử dữ liệu.
