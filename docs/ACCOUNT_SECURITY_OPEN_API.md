# Tài khoản và Open API / Account security and Open API

## Tiếng Việt

- **Hồ sơ → Bảo mật → Đăng xuất tất cả phiên**: xác nhận để thu hồi mọi phiên trình duyệt, kể cả phiên đang dùng, và trở về đăng nhập. API key là thông tin xác thực riêng; thu hồi trong phần API key khi muốn ngắt tích hợp.
- **Lịch sử hoạt động** ghi đăng nhập thành công ở đường dùng chung cho mật khẩu/passkey/social/phê duyệt, đăng xuất, chỉnh hồ sơ/ảnh, thay đổi bảo mật và vòng đời API key. Bản ghi theo tài khoản và chính sách lưu giữ hiện hành; sự kiện mới cập nhật qua Socket.IO. Thay đổi này ghi sự kiện kể từ khi được triển khai, không tạo lại lịch sử chưa từng được lưu.
- **API key và tích hợp**: chọn tên, quyền và hạn dùng; tạo key rồi sao chép giá trị xuất hiện một lần. Menu từng key có sửa tên/quyền/hạn dùng, thống kê tối đa 30 ngày, thay mới và thu hồi. Thay mới vô hiệu hóa giá trị cũ ngay; key thu hồi không thể bật lại. Người dùng không tự nâng hạn mức hoặc cấp quyền quản trị ngoài tài khoản.
- **Đổi email**: chỉ admin thực hiện ở Hồ sơ của mình hoặc hồ sơ người dùng trong Admin → Người dùng. Có xác nhận thao tác và xác thực phiên gần đây, không gửi email xác minh. Email mới được đánh dấu đã xác minh. Hệ thống từ chối email trùng/sai định dạng, thu hồi các phiên khác và token cũ; nếu tự đổi thì giữ phiên hiện tại. Cập nhật email, thu hồi token/phiên và nhật ký quản trị cùng giao dịch MongoDB. Nếu ghi audit lỗi, thay đổi được hoàn tác. Đổi nhầm: admin nhập lại email đúng bằng cùng biểu mẫu; liên kết cũ không được khôi phục.
- **/open-api**: trang hướng dẫn Việt/Anh, địa chỉ gốc, xác thực, ví dụ cURL/Node.js, endpoint, tham số, schema, mã lỗi và giới hạn. Danh sách endpoint lấy cùng đặc tả với `/api/core/openapi.json`. `/api/core` và `/api/core/docs` chuyển đến trang hướng dẫn. Đặc tả mô tả API phiên bản `/api/core/v1`, không phải toàn bộ API nội bộ.

## English

- **Profile → Security → Sign out all sessions** confirms revocation of every browser session, including the current one, then returns to sign-in. API keys are separate credentials; revoke them individually to disconnect integrations.
- **Activity history** records successful sign-ins through the shared password/passkey/social/approval session path, sign-outs, profile/avatar edits, security changes and API key lifecycle events. History is owner-scoped, follows the existing retention policy and updates through Socket.IO. Recording starts with this release; previously unrecorded events are not reconstructed.
- **API keys and integrations** supports scopes, expiry, one-time secret display, editing, up to 30 days of usage, rotation and revocation. Rotation immediately invalidates the old value. Revoked keys cannot be reactivated. Owners cannot raise their quota or grant themselves additional administration privileges.
- **Email changes** are restricted to administrators, from their own Profile or Admin → Users. Confirmation and recent session authentication remain required; email verification messages are unnecessary. The new email is marked verified. Invalid/duplicate addresses are rejected, old tokens and other sessions are revoked, and the administrator's current session is retained when changing their own email. Email, token/session revocation and audit commit in one MongoDB transaction; an audit failure rolls everything back. To correct a mistaken address, an administrator submits the correct address using the same form. Old links remain invalid.
- **/open-api** provides the localized guide, base URL, authentication, cURL/Node.js examples, endpoint parameters/schemas, errors and limits. Endpoint details share the `/api/core/openapi.json` specification. `/api/core` and `/api/core/docs` redirect to the guide. The contract covers `/api/core/v1`, rather than all internal APIs.

## Bằng chứng kiểm thử cục bộ — 2026-12-01

- Static checks, đối chiếu 8.404 khóa Việt/Anh, hướng dẫn Admin, định dạng JavaScript và release hygiene: đạt.
- 23 unit tests liên quan và 4 nhóm tích hợp MongoDB: đạt, không bỏ qua. Bao gồm quyền chủ key, thu hồi phiên HTTP/Socket.IO, email trùng, giới hạn vai trò và hoàn tác email/token/phiên khi audit lỗi.
- Chromium: Việt/Anh × sáng/tối × 320/390/1280px; mở endpoint, không tràn ngang, tạo/sửa/ẩn key, lịch sử, hủy/xác nhận đăng xuất toàn bộ, admin tự đổi email và giữ phiên: đạt.
- Fast CI đã chạy. Các fixture PHP thiếu ở môi trường tối giản được bổ sung và 26 kiểm thử Docker/Update cùng 45 kiểm thử gate/khởi tạo liên quan đã chạy lại đạt. Bộ Fast CI còn có hai hạn chế môi trường: Node inspector/Unix socket bị sandbox chặn và bộ kiểm tra RPM từ chối thư viện zstd có chủ sở hữu khác root. Chưa có kết quả Fast CI đạt toàn bộ trên môi trường chuẩn.
- CI GitHub, merge và production chưa thực hiện; kết quả cục bộ chưa được dùng làm chứng nhận phát hành.
