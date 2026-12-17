# Xác thực lại Admin

- **Vào Admin:** giữ yêu cầu xác minh thiết bị hiện có; không đổi thời hạn tin cậy.
- **Thao tác Admin:** một hộp thoại ưu tiên Passkey. Có thể chọn mật khẩu và mã xác thực; mã khôi phục chỉ được chấp nhận ở những thao tác vốn chấp nhận xác thực thường. Xác minh mạnh có hiệu lực năm phút và cũng đáp ứng yêu cầu xác thực thường trong Admin.
- **Xác thực lại: Bật/Tắt** ở đầu trang Admin: mặc định bật. Chọn Tắt, đọc cảnh báo, xác minh bằng Passkey hoặc mật khẩu và TOTP. Sau đó những API Admin dùng xác thực thường và cổng tùy chọn của NotifyVN/Mika không hỏi lại trong phiên và trình duyệt đã xác minh. Các thao tác này có thể thay đổi dữ liệu, cấu hình và quyền; chỉ tắt trên thiết bị riêng tư. Xác thực mạnh riêng của Code Editor, Workflow Studio, MCP, phòng vệ và URL Blocklist vẫn bắt buộc. Xác thực tài khoản ngoài Admin vẫn giữ nguyên.
- Chọn Bật để khôi phục kiểm tra năm phút ngay. Đăng xuất, đổi thiết bị, thu hồi tin cậy hoặc thay đổi bảo mật đặt lại mặc định. Không đồng bộ lựa chọn sang phiên khác. Thay đổi được lưu cùng nhật ký kiểm toán; thất bại không báo thành công.
- Máy chủ kiểm tra phiên đang hoạt động, tài khoản, quyền API và cookie thiết bị. Không dựa vào trạng thái client. Không đặt thời điểm xác thực giả khi tắt. Không ghi thông tin bí mật vào nhật ký.

**Kiểm thử:** Admin device trust (MongoDB và Chromium), admin credential policy, Fast CI và Lab bắt buộc. Nghiệm thu thực tế: tắt/bật, hủy, lỗi xác thực, đăng xuất, phiên khác, thiết bị khác, thao tác mạnh riêng.

**Rollback:** chọn Bật hoặc quên thiết bị; rollback release theo pipeline nếu cần. Phiên cũ chưa có trường tùy chọn mặc định bật.

## English

Admin entry remains unchanged. The common action dialog offers Passkey and the credential method required by each operation. Choose **Reauthentication: Off** in the Admin header and confirm with strong verification; the setting is limited to the current verified login session and device. Standard Admin reauthentication and NotifyVN/Mika step-up become optional, including operations that can change data, configuration or grants. Code Editor, Workflow Studio, MCP and defense/URL Blocklist retain mandatory strong verification. Non-Admin account reauthentication is unchanged. Choose On, sign out, switch devices or revoke trust to reset. The server enforces access and records the preference change atomically with its audit entry. Verify the exact release SHA, CI and mobile layout before production acceptance.
