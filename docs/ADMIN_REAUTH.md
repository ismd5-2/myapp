# Xác thực lại trên web

## Trong Quản trị

Khi vào Admin từ thiết bị chưa tin cậy, hãy [xác minh thiết bị](ADMIN_DEVICE_TRUST.md) như thường lệ. Nút **Xác thực lại** chỉ điều khiển các lần hỏi sau khi đã vào Admin. Tùy chọn áp dụng cho phiên đăng nhập và trình duyệt hiện tại, bao gồm cả thao tác quản trị trong Thư viện tiện ích.

- **Bật** là mặc định. Một lần xác thực Admin thành công bằng Passkey hoặc mật khẩu kèm mã 6 số có hiệu lực 5 phút cho mọi tác vụ, kể cả tác vụ nhạy cảm. Đổi mục, tải lại trang và thực hiện thêm thao tác đều giữ nguyên thời điểm hết hạn. Khi đủ 5 phút, tác vụ tiếp theo cần xác thực sẽ hỏi lại.
- **Tắt** bỏ qua xác thực lại cho mọi tác vụ Admin, kể cả quản lý quyền, phòng vệ, bot, MCP, Code Editor và xóa sớm bản sao lưu. Chỉ tắt trên thiết bị riêng tư. Máy chủ vẫn kiểm tra phiên, cookie thiết bị và quyền thao tác. Các bước xác nhận như kiểm tra danh sách trước khi xóa vẫn giữ nguyên.

Để tắt, chọn nút ở đầu trang và xác nhận. Nếu chưa có xác thực Admin còn hiệu lực, hệ thống sẽ yêu cầu xác thực trước khi lưu. Máy chủ lưu tùy chọn và nhật ký kiểm toán trong cùng giao dịch. Việc tắt hoặc bật lại không gia hạn hay tạo lần xác thực mới. Phiên mới, thiết bị khác, thu hồi tin cậy hoặc thay đổi bảo mật sẽ khôi phục mặc định.

Các thao tác thông thường vẫn chấp nhận lần xác minh tài khoản còn hạn. Khi cần xác thực lại, hộp thoại ưu tiên Passkey và hỗ trợ mật khẩu kèm mã ứng dụng xác thực nếu đã bật 2FA. Mật khẩu đơn lẻ khi chưa bật 2FA hoặc mật khẩu kèm mã khôi phục chỉ xác minh tài khoản cho thao tác thường. Để xác thực cho thao tác nhạy cảm hoặc chuyển sang Tắt, cần có Passkey hoặc bật 2FA.

## Tài khoản cá nhân

Thao tác tài khoản cá nhân, kể cả liên kết Zalo và Telegram trong phần Thông báo, dùng chính sách riêng của tài khoản. Xác thực bằng Passkey hoặc mật khẩu kèm 2FA nếu đã bật. Có thể dùng mã khôi phục khi được hỗ trợ. Chọn biểu tượng mắt để hiện hoặc ẩn mật khẩu. Đổi phương thức sẽ xóa mật khẩu và mã. Chọn Hủy để dừng thao tác.

## English

[Device verification](ADMIN_DEVICE_TRUST.md) still runs before an unfamiliar browser can enter Admin. The Admin header setting applies to the current verified session and browser, including Admin actions in the Utility Library.

- **On** is the default. A successful Admin verification by Passkey or password and a six-digit authenticator code covers all actions for five minutes. Further actions, navigation and reloads leave the expiry unchanged. The next protected action at or after expiry prompts again.
- **Off** skips reauthentication for all Admin actions, including sensitive operations. Use this only on a private device. Permissions, session and device checks, and explicit confirmations still apply.

Switching off requires a current Admin verification. The server records the change and audit entry together. Changing the setting never creates or extends a verification. A new session, a different device, revoked trust or security changes restore the default.

Standard actions can also use a recent account verification. A password alone when 2FA is off, or a password with a recovery code, verifies the account for standard operations only. Sensitive verification and switching off require a Passkey or two-factor authentication. Personal account actions, including linking notification channels, keep their own authentication policy.
