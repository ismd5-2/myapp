# Android A3 — Chỉnh sửa tài khoản thường (IsMD5 0.4.5-A3)

## Phạm vi

Màn **Admin Dashboard → Người dùng → Xem hoạt động** có form chỉnh sửa tên hiển thị và trạng thái `active` / `disabled` cho tài khoản vai trò `user` còn `active=true`, khi **server cấp cả `users.read` và `users.write`**. Chỉ cho sửa một tài khoản có ID nằm trong trang danh sách hiện tại. Không cho sửa chính tài khoản đang đăng nhập; không cho sửa admin/moderator, banned, inactive.

- **Tên hiển thị**: không rỗng, tối đa 200 ký tự, không chấp nhận control characters.
- **Trạng thái**: `active` / `disabled`, không có nút ban, role, quyền, sửa `active`/login permission.
- **Hộp xác nhận** hiển thị tài khoản, tên mới, trạng thái, và cảnh báo có thể thu hồi phiên đăng nhập. Không tự động gửi hay retry thao tác PATCH.

## API và kiểm tra bảo mật

1. Mặc định chỉ đọc: GET `/api/admin/users?page=...&limit=20&q=...` do server ACL `users.read` quyết định, DTO `AdminUser` chỉ giữ ID/name/email/role/status/active.
2. Trước PATCH, app lấy lại **cùng trang + cùng bộ lọc** bằng API GET rồi so sánh DTO với snapshot đã chọn. Nếu bản ghi biến mất/khác bất kỳ trường DTO nào thì hủy ghi, báo xung đột và làm mới. Đây là **best-effort preflight**, không phải transaction/CAS — server vẫn là nguồn tin cuối.
3. PATCH `/api/admin/users/:id` dùng CSRF + cookie phiên, **chỉ gửi các trường thực sự đổi**: `name` và/hoặc `status`. Không gửi raw User, password, role, permissions, active, OTP, credentials, tokens, lock, revoke. Trả DTO `AdminUser` phải khớp ID/role/name/email/status/active mong đợi, nếu không fail closed.
4. Kiểm ID MongoDB 24-hex trước khi tạo đường dẫn; `verified.userId` dùng để chặn self-edit; UI/ViewModel và NativeApi có guard bổ sung. Backend `users.write`, validation, self-admin-protection, auditing và session revocation tiếp tục hoạt động theo mã server hiện có.
5. Sau ghi thành công hoặc phát hiện xung đột, xoá lựa chọn và tải lại trang; thao tác không được phát lại tự động nếu lỗi truyền tải. Không ghi dữ liệu người dùng xuống bộ nhớ bền.

## Chưa triển khai

Thay role/quyền admin, banned/unban, 2FA bật tắt, password reset, account lock, revoke-all-sessions. Chúng cần quy trình recent-auth, cảnh báo và kiểm thử riêng. Nghiệm thu thiết bị Android thật (A4) vẫn pending.

## Kiểm thử

- Node targeted policy/i18n/wire tests và fast CI; không Full CI.
- Kotlin TLS MockWebServer: GET preflight, CSRF PATCH, changed fields only, stale conflict không PATCH, invalid target/ID/name/status, wrong server response fail-closed.
- VPS3 `:core:test`, `:app:assembleDebug`, `:app:lintDebug`, xác minh APK signature v2, package `com.ismd5.app`, versionCode 11 / versionName `0.4.5-A3`. Không gửi PATCH lên production khi test.
