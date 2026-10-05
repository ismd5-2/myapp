# Đăng nhập Google, Facebook, OTP Telegram và Google CAPTCHA

Core 1.26.0. Cấu hình tại **Admin Dashboard → Website → Đăng nhập và CAPTCHA**; quyền settings.read/write. Mọi chức năng mặc định tắt. Bật khi đã có đủ khóa ứng dụng; để trống ô bí mật khi lưu sẽ giữ giá trị cũ. Khóa lưu trong Config, mã hóa AES-256-GCM bằng TOTP_ENCRYPTION_KEY và được che trong API/UI/audit.

## Google và Facebook

| Nhà cung cấp | Cấu hình | Callback ví dụ |
| --- | --- | --- |
| Google | OAuth Client ID + Client Secret cho ứng dụng Web | https://quangit.pro/api/auth/social/google/callback |
| Facebook | App ID + App Secret, Facebook Login và quyền email/public_profile | https://quangit.pro/api/auth/social/facebook/callback |

Dùng callback đúng URL hiển thị trong Website; URL production phải HTTPS. Khi đổi tên miền, cập nhật site_url/APP_URL và callback ở nhà cung cấp. Google cần cấu hình consent screen và đối tượng có thể sử dụng ứng dụng. Facebook dùng Graph API v24.0; hoàn tất cấu hình ứng dụng/quyền/chế độ phát hành tại Meta trước khi mở cho người dùng ngoài nhóm thử nghiệm.

Đăng nhập lần đầu tạo user thông thường nếu email chưa tồn tại. Google chỉ nhận email_verified=true. Facebook thiếu email phải tạo tài khoản trước rồi liên kết. Nếu Website yêu cầu xác minh email, tài khoản Facebook mới vẫn phải xác minh email; tài khoản Google có email đã xác minh được ghi nhận tương ứng. Không tự liên kết tài khoản đã tồn tại chỉ vì email trùng.

Tài khoản hiện có liên kết ở **Hồ sơ → Bảo mật → Phương thức đăng nhập** sau khi đăng nhập gần đây trong 5 phút. Callback liên kết phải giữ đúng tài khoản/phiên khởi tạo. Một identity nhà cung cấp chỉ thuộc một user. User có thể gỡ liên kết; không được gỡ phương thức cuối nếu chưa có mật khẩu, passkey hoặc một phương thức khác đang khả dụng. Các thao tác gỡ được tuần tự hóa bằng lease ngắn trên user để hai request không cùng gỡ mọi phương thức.

Authorization Code phía máy chủ; state một lần có hạn 10 phút, cookie HttpOnly/SameSite=Lax gắn trình duyệt. Google dùng PKCE S256, nonce và JWT RS256/JWKS với kiểm tra signature/issuer/audience/expiry. Facebook kiểm tra debug_token/app_id/user_id/expiry và appsecret_proof. Access token/ID token không lưu trong database hay localStorage. Sau callback, ticket HttpOnly có hạn 2 phút được đổi qua POST có CSRF rồi vào luồng đăng nhập chung; redirect chỉ là đường dẫn nội bộ.

## OTP Telegram thay mật khẩu

1. Tạo bot hoặc dùng bot core đã có; nhập Bot Token và Webhook Secret ngẫu nhiên 16–256 ký tự chữ/số/_/-.
2. Lưu và bật OTP Telegram, sau đó bấm **Cài webhook Telegram** và xác nhận. Bot API chỉ có một webhook: thao tác này thay webhook hiện tại; dùng bot riêng nếu bot hiện tại phục vụ một addon khác.
3. User mở Hồ sơ → Bảo mật, chọn Liên kết Telegram, mở đường dẫn bot có hạn 5 phút rồi bấm Start trong cuộc trò chuyện riêng.
4. Ở trang đăng nhập, nhập email/username và chọn **Đăng nhập bằng OTP Telegram**; nhập mã bot gửi.

Webhook yêu cầu URL secret và header X-Telegram-Bot-Api-Secret-Token khi chức năng đăng nhập Telegram bật. Chỉ nhận chat private với chat.id bằng from.id. Link là token một lần, gắn user/phiên và trạng thái credential; không nhận chat ID do trình duyệt tự khai báo. Một Telegram chat không được gắn vào hai user.

OTP 6 số, một lần, hết hạn sau 5 phút và tối đa 5 lần thử; gắn cookie CSRF trình duyệt. Lưu HMAC của mã và hash challenge, không lưu mã rõ. Không cấp cookie phiên trước khi mã hợp lệ. Thay mật khẩu/2FA, gỡ Telegram, khóa tài khoản hoặc tắt chức năng làm vô hiệu luồng tương ứng. Rate limit request 3 lần/15 phút/định danh, cộng quota IP hiện có. Phản hồi yêu cầu gửi OTP giống nhau cho tài khoản không tồn tại, chưa liên kết hoặc bị chặn; lookup/gửi bot thực hiện sau phản hồi. Gửi thất bại đóng challenge, không bỏ qua OTP.

OTP là cách thay mật khẩu, không thay 2FA/phê duyệt đăng nhập. Mật khẩu, passkey, Google, Facebook và OTP đều giữ kiểm tra tài khoản, TOTP, phê duyệt đăng nhập và chính sách phiên chung. User có thể quay về đăng nhập bằng mật khẩu nếu không nhận được mã. Trạng thái liên kết cập nhật qua shared App.socket, scope theo user và dọn listener khi rời fragment; không polling.

## Google reCAPTCHA

Dùng **reCAPTCHA v2 Checkbox** với Site Key/Secret Key cho hostname website. Một công tắc CAPTCHA điều khiển:

- Đăng ký thường luôn cần CAPTCHA.
- Khởi tạo Google/Facebook ở trang đăng nhập/đăng ký luôn cần CAPTCHA khi bật vì có thể tạo tài khoản mới. Liên kết từ phiên đã xác thực không cần CAPTCHA.
- Đăng nhập mật khẩu: sau 4 lần sai trong 15 phút, lần thử tiếp theo bắt buộc CAPTCHA.
- Số lần sai được lưu MongoDB theo hash/HMAC định danh và IP; tải lại trang/đổi trình duyệt không xóa ngưỡng. Đăng nhập mật khẩu đúng xóa các bộ đếm tương ứng. TTL dọn sau cửa sổ 15 phút.
- Yêu cầu OTP Telegram cũng cần CAPTCHA nếu đã chạm ngưỡng sai mật khẩu.

Máy chủ gọi siteverify, kiểm tra success, hostname và thời gian challenge tối đa 2 phút; không tin kết quả từ JS. Token reCAPTCHA phải xác minh một lần tại Google. Timeout 5 giây, không theo redirect, response có giới hạn 64 KiB; lỗi nhà cung cấp không cho đăng ký/đăng nhập vượt yêu cầu. CSP chỉ thêm nguồn script/connect/frame reCAPTCHA cho trang auth khi bật. Mobile dùng widget compact.

## Dữ liệu và vận hành

User bổ sung telegram metadata, passwordSet và lease gỡ liên kết. SocialIdentity có unique provider+subject và user+provider; subject không được serialize ra API. LoginFlow lưu hash/metadata thử thách với TTL; LoginAttempt lưu bộ đếm TTL. Giữ database cùng JWT_SECRET và TOTP_ENCRYPTION_KEY khi chuyển máy. Nếu đổi JWT_SECRET, các fingerprint/HMAC và phiên cũ mất hiệu lực, user bắt đầu đăng nhập lại.

Không thêm dependency, port hoặc env bắt buộc. Telegram env hiện có vẫn có fallback; Config override giữ ưu tiên. Config của Google/Facebook/CAPTCHA và Telegram webhook secret nằm trong Secrets / Credentials Center; validation Cục bộ chỉ kiểm tra đọc/định dạng, không chứng minh OAuth app hoặc CAPTCHA đã cấu hình đúng ở provider.

CI kiểm tra bằng provider doubles và disposable MongoDB, gồm JWT sai, state/replay, CAPTCHA/quota, OTP/2FA, grants, user isolation, đồng thời và browser/mobile. Sau khi nhập khóa thật, kiểm tra một lượt đăng nhập thực tế với từng provider và user đã liên kết; không dùng khóa production trong CI.

Nguồn nhà cung cấp: [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect), [reCAPTCHA v2](https://developers.google.com/recaptcha/docs/display), [siteverify](https://developers.google.com/recaptcha/docs/verify), [Facebook Login](https://developers.facebook.com/docs/facebook-login/manually-build-a-login-flow/), [Telegram deep linking](https://core.telegram.org/bots/features#deep-linking).
