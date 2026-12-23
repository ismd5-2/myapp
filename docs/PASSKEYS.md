# Đăng nhập bằng passkey

Passkey nằm trong lõi, dùng WebAuthn qua `@simplewebauthn/server` và browser bundle được khóa bằng lockfile, phục vụ từ ứng dụng. Không cần addon hay dịch vụ xác thực bên ngoài.

## Sử dụng

1. Đăng nhập bằng mật khẩu, mở **Hồ sơ → Bảo mật → Passkey → Thêm passkey**.
2. Đặt tên, nhập mật khẩu hiện tại và mã TOTP/mã khôi phục nếu đang bật 2FA. Xác nhận bằng Face ID, vân tay, PIN hoặc khóa bảo mật hỗ trợ passkey.
3. Ở trang đăng nhập, chọn **Đăng nhập bằng passkey**. Không cần nhập tên đăng nhập; trình duyệt chọn tài khoản đã đăng ký trên thiết bị hoặc từ điện thoại qua QR nếu hỗ trợ.
4. Đổi tên/xóa trong tab Bảo mật. Xóa cần xác nhận lại mật khẩu và 2FA; thu hồi các phiên khác, giữ phiên hiện tại và hủy đăng nhập đang chờ sử dụng passkey đã xóa. Xóa bản lưu trên thiết bị qua trình quản lý passkey nếu muốn.

Mỗi tài khoản tối đa 10 passkey. Thiết bị cần hỗ trợ discoverable credential và xác minh người dùng. Mật khẩu, quên mật khẩu và mã khôi phục 2FA tiếp tục dùng được. Nếu bật 2FA hoặc phê duyệt đăng nhập, đăng nhập bằng passkey vẫn hoàn tất các bước đó.

## Xác thực lại

Trong phiên đang đăng nhập, hộp [Xác thực lại](ADMIN_REAUTH.md) ưu tiên Passkey của tài khoản trên tên miền hiện tại. Sau khi xác nhận, thao tác được tiếp tục trong phiên đó. Người dùng vẫn có thể chọn mật khẩu nếu phương thức này được phép. Chỉ thao tác thường cho phép dùng mã khôi phục thay cho mã từ ứng dụng xác thực.

Máy chủ ràng buộc yêu cầu WebAuthn với tài khoản, phiên, trình duyệt, trạng thái mật khẩu và 2FA. Mỗi yêu cầu chỉ dùng một lần, đúng mục đích đăng nhập, xác thực lại tài khoản, xác minh thiết bị hoặc xác nhận thao tác quản trị. Xác thực lại tài khoản không cấp quyền tin cậy thiết bị hay phê duyệt thao tác quản trị nhạy cảm.

## Cấu hình

- `APP_URL` phải là URL HTTPS chính xác người dùng truy cập, ví dụ `https://login.example.com`. Nếu không đặt, dùng cấu hình `site_url`. Không suy ra tên miền từ Host/forwarded headers của request.
- RP ID là hostname của URL đó; origin gồm scheme/host/port. Các tên miền phụ hoặc cổng khác không được tự động chấp nhận. Khi đổi hostname, người dùng đăng nhập bằng mật khẩu và đăng ký passkey mới trên hostname mới.
- Phát triển có thể dùng HTTP trên `localhost`, `127.0.0.1` hoặc `::1`; mọi trình duyệt và API phải dùng cùng origin đã cấu hình.
- `APP_NAME`/`site_name` là tên dịch vụ được trình duyệt hiển thị. Không cần thêm khóa bí mật cho WebAuthn.

Khóa công khai/credential ID/bộ đếm nằm trong collection `passkeys`. User handle ngẫu nhiên nằm trong tài khoản và không xuất ra API hồ sơ. Challenge trong `passkeychallenges` có hạn 5 phút, TTL cleanup, một lần sử dụng nguyên tử và ràng buộc cookie CSRF; đăng ký còn ràng buộc tài khoản/phiên/trạng thái mật khẩu và 2FA. WebAuthn kiểm tra chữ ký, origin, RP ID, sự hiện diện và xác minh người dùng. Không lưu khóa riêng hay dữ liệu sinh trắc học. Phiên được cấp qua cơ chế cookie httpOnly/JWT/AuthSession hiện có và cùng chính sách khóa tài khoản, email, một/nhiều phiên, Socket.IO.

Danh sách đồng bộ qua `account:passkeys` trên `App.socket`, chỉ gửi cho chủ tài khoản; tải lại khi kết nối lại hoặc mở trang, không polling. Thêm, đổi tên và xóa có nhật ký hoạt động cá nhân.

## Kiểm thử

`npm run release:check` và `npm run test:integration` bao gồm kiểm tra RP origin/privacy cùng kiểm thử HTTP/Mongo bằng authenticator ES256 có chữ ký thật: đăng ký, đăng nhập, replay/đồng thời, CSRF, binding, origin/RP, UV, counter, giới hạn tài khoản và các bước 2FA/phê duyệt.

Trên MongoDB dùng riêng `mongodb://127.0.0.1:27017/app_ci`, chạy `PASSKEY_BROWSER_BIN=/path/to/chrome npm run test:passkey-browser` với các biến môi trường kiểm thử JWT/TOTP như CI. Bộ kiểm thử dùng Chromium CDP virtual CTAP2 để đi qua trang thật, SweetAlert Cancel/Escape, tạo/đổi tên/xóa và đăng nhập/2FA bằng passkey. CI bắt buộc chạy bộ trình duyệt này cùng các kiểm tra phát hành; không bỏ qua khi thiếu trình duyệt.
