# Android A3 — Quản lý người dùng (IsMD5 0.4.4-A3)

## Phạm vi
Android native `com.ismd5.app` bổ sung **Admin Dashboard → Users**: tìm kiếm server-side theo tên, username hoặc email; phân trang 20 người dùng; lựa chọn người dùng và xem hoạt động đăng nhập, thời điểm truy cập cuối, IP đăng nhập cuối, đường dẫn truy cập cuối, trạng thái 2FA (active/enrolled). Để sử dụng cần **users.read** từ backend, không tự cấp quyền trên Android.

**Giai đoạn này chỉ đọc.** Không bật lệnh khóa tài khoản, đặt lại mật khẩu, bật/tắt 2FA hoặc thu hồi phiên trên điện thoại. Các chức năng đó cần luồng xác thực/confirm/audit riêng và sẽ chuyển từng nhóm sau.

## Bảo mật và hợp đồng dữ liệu
- Danh sách dùng `GET /api/admin/users?page=N&limit=20&q=...`, giới hạn trang 1–10000 và query tối đa 100 ký tự, URL do OkHttp mã hóa. Mọi phiên tuân theo cookie/session và backend authorization hiện có.
- UI `AdminUser` chỉ giữ `_id` Mongo 24 ký tự hex, name, email, role, status và active. Dòng nguồn có ID hoặc kiểu dữ liệu sai không được tạo nút xem chi tiết.
- Chỉ chọn ID trong kết quả người dùng đang được hiển thị. `GET /api/admin/users/:id/activity` kiểm ID một lần nữa ở `NativeApi`, trả DTO **chỉ** lastLoginAt, lastSeenAt, lastLoginIp, lastPath, `twoFactor.active`, `twoFactor.enrolled`. Không hiển thị raw JSON, password, provider keys, 2FA secret, User-Agent hay cookie.
- Cứ tìm kiếm/đổi trang/đổi mục/tải lại dữ liệu thì xóa lựa chọn và hoạt động cũ. Khi phiên bị thu hồi/logout/background, trạng thái riêng tư bị ẩn theo cơ chế native trước.
- 401/403 trả xử lý bảo mật phiên chuẩn; lỗi dữ liệu hoặc mạng hiển thị thử lại, không suy đoán tài khoản chưa có 2FA. Dữ liệu không được ghi xuống disk/offline cache.

## Kiểm thử
- Node policy/i18n/static regressions; Kotlin MockWebServer HTTPS xác minh truy vấn, pagination, allowlist DTO, không gửi CSRF cho GET, ID xấu ngăn request và schema fail-closed.
- Fast CI PR, không chạy Full CI. VPS3 `:core:test`, `:app:compileDebugKotlin`, `:app:assembleDebug`, `:app:lintDebug`, ký v2 và kiểm package/versionCode.
- Package: `com.ismd5.app`; versionCode 10; versionName `0.4.4-A3`. Thử Android thật (A4) và phát hành release key còn pending.
