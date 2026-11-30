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

## Nghiệm thu trên Quangpro — 2026-12-01

- Đồng bộ với `main@825ef912b0c35649d72bebf49f8af3b709e33c11`, giữ thay đổi xác thực lại khi liên kết tài khoản.
- Node.js 22: Fast CI đạt 2.039/2.039, không lỗi, không bỏ qua. Static checks, 8.413 khóa Việt/Anh, hướng dẫn Admin, định dạng và release hygiene đạt; Test Registry đồng bộ 809 tệp.
- Bảy nhóm MongoDB/Chromium đạt 17/17 kiểm thử, không bỏ qua: phiên đăng nhập, phê duyệt, API key, hoạt động cá nhân, hoàn tác email/token/phiên khi audit lỗi, xác thực lại khi liên kết và cuộn lịch sử/realtime.
- Giao diện Việt/Anh × sáng/tối × 320/390/1280px đạt; kiểm thao tác tạo/sửa/ẩn key, hủy/xác nhận đăng xuất toàn bộ và admin tự đổi email rồi giữ phiên. MongoDB dùng replica set cách ly, giới hạn tài nguyên và `nofile=65535`, không dùng dữ liệu production.
- Bằng chứng CI GitHub đúng commit, merge và runtime production được ghi tại PR phát hành. Không dispatch Full CI cho đợt này.
