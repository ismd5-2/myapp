# Xác thực lại trên web

Tài khoản, Quản trị và Thư viện tiện ích dùng chung hộp **Xác thực lại**. Khi tài khoản có khóa trên tên miền hiện tại và trình duyệt hỗ trợ, hộp thoại chọn Passkey trước. Chọn mật khẩu để nhập thủ công và chạm vào biểu tượng mắt trong ô để hiện hoặc ẩn. Đổi phương thức sẽ xóa mật khẩu và mã. Chọn Hủy để dừng thao tác.

- **Thao tác tài khoản** dùng Passkey hoặc mật khẩu kèm 2FA nếu đã bật. Xác nhận có hiệu lực 5 phút trong phiên hiện tại. Nếu không có phương thức khả dụng, người dùng có thể chủ động đăng xuất và đăng nhập lại.
- **Vào Quản trị** vẫn yêu cầu xác minh thiết bị theo thời hạn tin cậy hiện có.
- **Thao tác Quản trị và Thư viện tiện ích** dùng cùng chính sách. Xác minh mạnh bằng Passkey hoặc mật khẩu kèm mã 6 số từ ứng dụng xác thực có hiệu lực 5 phút trên phiên và thiết bị hiện tại. Xác minh này cũng đáp ứng các thao tác quản trị thông thường. Chỉ thao tác thường cho phép dùng mã khôi phục.

## Tùy chọn xác thực trong Quản trị

Mặc định **Xác thực lại** được bật. Để tắt, bấm nút ở đầu trang Quản trị, đọc cảnh báo và hoàn tất xác minh mạnh. Tùy chọn chỉ áp dụng cho phiên và trình duyệt đã xác minh. Các thao tác quản trị thường, NotifyVN và Mika sẽ không hỏi lại. Chỉ tắt trên thiết bị riêng tư vì các thao tác này có thể thay đổi dữ liệu, cấu hình và quyền.

Code Editor, Workflow Studio, MCP, phòng vệ và danh sách chặn URL vẫn yêu cầu xác minh mạnh cho thao tác được bảo vệ. Tùy chọn này không áp dụng cho tài khoản cá nhân. Máy chủ kiểm tra phiên, tài khoản, quyền API và cookie thiết bị. Việc lưu tùy chọn và ghi nhật ký kiểm toán diễn ra trong cùng giao dịch. Tắt xác thực lại không tạo thời điểm xác thực giả.

Chọn **Bật** để khôi phục kiểm tra 5 phút ngay. Đăng xuất, đổi thiết bị, thu hồi tin cậy hoặc thay đổi bảo mật cũng đặt lại mặc định. Khi cần khôi phục phiên bản, dùng quy trình triển khai hiện có. Các phiên cũ chưa có tùy chọn mặc định bật.

## English

Account actions, Admin and the Utility Library share one dialog. It selects Passkey first when a matching credential and browser support are available. The eye button inside the password field toggles visibility. Switching methods clears both fields. Cancel stops the action.

Account verification lasts five minutes in the current session. The Utility Library follows the Admin action policy. Device enrollment is separate. Sensitive actions require a Passkey or a password and a six-digit authenticator code. Only standard actions accept recovery codes.

Choose **Reauthentication: Off** in the Admin header and confirm with strong verification. The preference only applies to the current verified login session and device. Standard Admin actions and NotifyVN/Mika no longer prompt for verification, including operations that can change data, configuration or grants. Only disable the prompt on a private device. Code Editor, Workflow Studio, MCP, defense and URL Blocklist retain mandatory strong verification. The preference does not apply to personal account actions.

Choose On, sign out, switch devices or revoke trust to reset. The server enforces access and records the preference change atomically with its audit entry. Verify the release SHA, CI and mobile layout before production acceptance.
