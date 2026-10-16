# A1 — Contract xác thực và nền Android native

A1 [#88](https://github.com/isbase64/myapp/issues/88), Issue cha [#81](https://github.com/isbase64/myapp/issues/81). Source kiểm kê: `72814711a0d1be5222bc225e619f3dfe90904944`, ngày 16/10/2026. A1 gồm audit API + contract + nền app; chưa triển khai giao diện đăng nhập/đăng ký/quên mật khẩu (A2), Admin Dashboard (A3), nghiệm thu Android thật (A4).

## Kết quả đối chiếu source

Đăng ký Express thực ghi nhận 428 route lõi; [inventory](android-a1/api-inventory.json) chọn 329 khai báo: 50 auth, 276 admin, 3 system. Đây là bằng chứng đăng ký/guard/Permission Engine, không phải 329 ca HTTP đã PASS. Collector N1 được tái sử dụng, chỉ đổi đường dẫn output; chạy không mạng, không gọi handler hoặc kết nối database. Installed addon routes không được suy ra từ manifest mẫu.

Các nguồn đã đối chiếu: routers/auth.js, routers/system.js, routers/admin.js, routers/index.js; middleware/auth.js, token.js, csrf.js, recentAuth.js, response.js, i18n.js, maintenance.js, setupGuard.js; services/auth.js, user.js, accountControl.js, sessionPolicy.js, permissionEngine.js, loginSecurity.js, socialLogin.js, loginMethodsSettings.js, loginCaptcha.js, passkeys.js, realtime.js; models/AuthSession.js.

## Contract HTTP hiện có

Origin app cố định `https://quangit.pro/`. API trả `{status:boolean, code:number, message:string, data}`; code phải khớp HTTP. message đã dịch, không phải machine code. Không phân nhánh nghiệp vụ bằng cách so sánh câu dịch. Các lỗi cần phân biệt sâu (CSRF/recent-auth/account-policy cùng 403) cần bổ sung machine error key tương thích ở A2 nếu UI cần; A1 chỉ xử lý theo HTTP và giai đoạn gọi.

| API | Input / output chính | Chính sách áp dụng |
| --- | --- | --- |
| GET /api/system/csrf-token | data.csrfToken + cookie csrf_token | Phải khớp; bootstrap trước POST |
| GET /api/auth/login/methods | google/facebook/telegram/captcha/captchaProvider/captchaSiteKey/captchaRequired; identifier query tùy chọn | Không coi phương thức hiển thị là quyền bỏ qua challenge |
| POST /api/auth/register | name hoặc username, email, password, confirmPassword?, captchaToken? → 201 user + requiresEmailVerification | Không tạo phiên; không tự cấp Admin; xác minh theo cấu hình |
| POST /api/auth/login | identifier/username/email, password, remember?, captchaToken? | Có thể yêu cầu 2FA hoặc approval thay vì cấp phiên |
| POST /api/auth/login/2fa | challenge, code, remember? | TOTP/recovery code theo server; có thể chuyển tiếp approval |
| POST /api/auth/login/approval | challenge, code?, remember? | Pending có thể không trả lại challenge; phải giữ challenge cũ trong RAM |
| GET /api/auth/me | safe user | Kiểm JWT + AuthSession + account policy thực; không chỉ giải mã JWT |
| GET /api/admin/permissions | allowed grants + registry/roles | Đã có sẵn; middleware auth + any admin grant, không chỉ role=admin |
| POST /api/auth/logout | cookie phiên + CSRF | Thu hồi server, xóa auth cookie, xoay CSRF |
| GET /api/auth/reauth-status | recent boolean | Tham khảo trạng thái, không thay guard server |
| POST /api/auth/reauthenticate | credential theo services/auth.reauthenticate | recent-auth 5 phút; không tự replay thao tác nhạy cảm |
| POST /api/auth/password/forgot | identifier/email/username | Phản hồi chung 200; không chứng nhận SMTP đã giao, không dò tài khoản |
| POST /api/auth/password/reset | token, password, confirmPassword? | One-time token 30 phút, đổi mật khẩu và thu hồi phiên |
| POST /api/auth/email/verification/send | identifier | Phản hồi chung; giới hạn gửi lại |
| POST /api/auth/email/verification/confirm | token | One-time verification; không tự đăng nhập |
| POST /api/auth/password/change | currentPassword, newPassword, confirmPassword? | Cho tài khoản bắt buộc đổi mật khẩu; guard hiện có giữ nguyên |
| GET /api/auth/login-security; DELETE /api/auth/sessions/:id | owner-scoped session/device | Thu hồi phiên hiện tại/phiên khác theo server |

Password đăng ký/reset: 8–128 ký tự, giữ khoảng trắng; định danh chuẩn hóa lowercase/trim, không áp dụng trim đó cho mật khẩu. Không log body/token/challenge. API key addon không thay phiên người dùng.

## Phiên, CSRF và trạng thái đăng nhập

- Giữ cơ chế cookie hiện có: auth_token HttpOnly, Secure ở production, SameSite=Lax; csrf_token đi cùng X-CSRF-Token cho mọi mutation. Xoay CSRF sau đăng nhập/2FA/approval/logout/thu hồi phiên hiện tại. Không thêm header Authorization giả để lợi dụng nhánh miễn CSRF.
- Server JWT/AuthSession hết hạn sau 7 ngày; remember điều khiển cookie persistent, không tạo refresh token. Single-session có thể thu hồi phiên cũ khi đăng nhập nơi khác; native không tạo phiên mới lúc chỉ mở app.
- 2FA challenge 5 phút; approval 10 phút, giới hạn mã và kiểm metadata theo server. Handoff social/passkey có browser binding riêng. A2 phải giữ remember/context của luồng trong RAM, không giả định server đã nhúng đầy đủ context vào challenge.
- HTTP200 + requiresTwoFactor/Approval vẫn là PENDING, kể cả payload có user. Login payload user chỉ chuyển sang VerifySession. Chỉ GET me thành công mới có verified user; quyền Admin lấy riêng từ server.
- GET me trả forcePasswordChange → chuyển màn đổi mật khẩu ở A2, không gọi Admin. Middleware hiện chỉ cho me/logout/password-change trong trạng thái này. Disabled/locked/unverified/expired/revoked không được mở Dashboard.
- allowed là grant server đã tính; write bao gồm read, * chỉ lấy từ response được xác thực. Không suy luận quyền từ tên role, không lưu grant làm quyền quyết định server. 403 ở endpoint Admin không tự biến thành yêu cầu reauth hoặc tự cấp quyền.
- A1 chỉ có jar RAM cho đúng origin/host-only Secure cookies, path /, có hạn và giới hạn kích thước; không dùng browser cookie jar, SharedPreferences hay JWT localStorage. A2 phải thêm vault được mã hóa bằng Android Keystore, chính sách remember/process death/logout/revocation và kiểm backup trước khi lưu phiên bền vững.
- Mọi mutation A2 phải có trạng thái sending/unknown/success/error, không tự replay khi timeout. A1 chưa phát hành API mutation từ native.

## Phạm vi màn hình A2–A3

| Màn hình / nhánh | Điều kiện chuyển / dữ liệu |
| --- | --- |
| Đăng nhập | Password, provider availability, CAPTCHA theo server, remember; không auto-submit |
| 2FA / recovery | Challenge riêng, hạn dùng, mã; chưa authenticated |
| Phê duyệt đăng nhập | Mã email hoặc phê duyệt ở thiết bị khác; giữ challenge, không poll vài giây |
| Đăng ký / chờ xác minh email | Theo requiresEmailVerification, gửi lại/confirm; không auto-admin hoặc auto-session |
| Quên / đặt lại mật khẩu | Phản hồi chung, one-time token, mật khẩu mới/confirm; quay về đăng nhập sau thành công |
| Bắt buộc đổi mật khẩu / recent-auth | Giai đoạn riêng; user hủy không gọi tiếp thao tác nhạy cảm |
| Dashboard / không có quyền | GET me rồi GET admin/permissions; GET /api/admin trả counters nullable theo grant |

A3 chuyển từng nhóm API thành màn hình native, không render Metronic HTML trong WebView. Các nhóm quản trị đã kiểm kê: users; website/settings, layout/code/assets, SEO, languages; addons; wallets/deposits/commerce/affiliate; analytics; notifications/email/SMTP/templates; backup/DR/offsite; cron; audit; Docker; updates; load balancer; API management; secrets; transfer/trash/permissions; jobs/events; migrations/features/incidents/security/storage/retention/modules/database/repair/cache. Inventory chứa method/path/source/guard/grant để giao việc; có API không đồng nghĩa đã có UI native. Trang tổng quan không chứng nhận toàn bộ 276 khai báo Admin đã chuyển native.

## Callback và các gate A2 bắt buộc

- Email reset hiện trỏ /reset-password?token=… và redirect308 sang /auth/reset-password; verification có /verify-email và /auth/verify-email. A2 dùng HTTPS Verified App Links đúng host/path, token một lần; không mở arbitrary redirect. A1 chưa đăng ký intent filter nhận link, không auto-consume token.
- Package TWA hiện pro.quangit.app/versionCode1. A1 debug dùng pro.quangit.app.native.dev; release variant bị tắt. Trước native release: kiểm versionCode, chứng chỉ hiện có/Digital Asset Links; giữ keystore cũ. Không chứng nhận update từ TWA chỉ từ build debug.
- CAPTCHA hiện dùng web widget/site key. A2 phải triển khai browser challenge handoff được server xác minh: nonce/proof do native giữ, ticket ngắn hạn một lần ràng buộc action/client và không chuyển cookie trình duyệt vào app; kiểm replay/expiry/action mismatch. Không mặc định tắt CAPTCHA, không coi mở Custom Tab là đã xác thực native. Chi tiết API ticket phải hoàn tất cùng kiểm thử trước khi bật nhánh này.
- OAuth hiện oauth_browser/oauth_result + callback HTML/redirect; native không sở hữu các cookie trong Custom Tab. Cần handoff một lần có proof binding ở A2, không dùng thẳng web complete.
- Passkey WebAuthn web chưa chứng nhận Credential Manager Android/RP association; cần certificate/DAL/physical-device gate riêng. Telegram OTP vẫn đi finishLogin/2FA/approval, không tạo đường tắt.
- Maintenance admin lane dựa cookie riêng và một số auth paths; login/methods không nằm trong allowlist lane. A1 hiện fail closed khi maintenance/setup chặn API, không tự tạo cookie bypass. Thiết kế luồng quản trị khi bảo trì là gate A2.
- Socket.IO hiện auth:session-replaced; auth:approval-watch/auth:approval-state có xác thực/binding. A2–A3 dùng một kết nối, hủy listener khi rời màn, kiểm phiên lại khi resume/reconnect, không timer polling. A1 chưa nối socket/push/offline.

## Nền app đã triển khai

android/native gồm module core Kotlin/JVM (transport/contract/session snapshot) và app Compose. Một client dùng HTTPS/TLS hệ thống, không follow redirect, không retry ngầm, không cache HTTP, timeout và body tối đa 256KiB; JSON/status/code/UTF-8 sai sẽ thất bại. Bootstrap chỉ GET csrf-token → login/methods → me; me401 là guest; user đã xác minh mới tải quyền; force-password không tải Admin; lỗi không giữ quyền cũ.

App có ViewModel/coroutine/state, vi/en resource, system light/dark, safe insets, loading/lỗi/thử lại. Nó chỉ kiểm kết nối; chưa có form đăng nhập/đăng ký/reset/dashboard. Không có WebView. INTERNET là quyền ứng dụng duy nhất; không lưu credential, không phát hành release variant.

Build trên VPS3:
```bash
bash scripts/android-native-builder.sh native
# Chủ động chạy probe chỉ GET API public + me401 trên quangit.pro:
bash scripts/android-native-builder.sh native-probe
```

Builder giữ giới hạn tài nguyên/lock hiện có; native chạy core:test + app:assembleDebug + app:lintDebug, xác minh chữ ký/package; output /opt/quangit-android/out/quangit-native-debug.apk. Không tự chạy probe production trong native/default CI.

## Nghiệm thu A1 — 16/10/2026

- Kotlin/JVM: 17 tests PASS, 0 fail/error/skip. 11 TLS/transport cases và 6 contract cases: challenge không mở phiên, pending approval giữ challenge, invalid envelope/flags, cookie/CSRF mismatch, đúng origin/port, TLS trust, redirect, body/UTF-8, me401, account denial, quyền và forced password.
- VPS3 native: BUILD SUCCESSFUL in 3m40s, 52 tasks; assembleDebug/lintDebug/signature v2/package PASS. Lint 0 lỗi/4 GradleDependency warnings do phiên bản pin. Các cảnh báo SDK XML/Gradle deprecation/strip .so tương tự builder đã ghi trước.
- APK SHA-256: f32d6c8485cf24979fc7ce9d301528bc51cc932960701763543dab68fd1d5136.
- Client Kotlin probe thật PASS: csrf cookie/body, login methods và me401; không gửi credential, không tạo/thu hồi phiên hoặc thao tác dữ liệu nghiệp vụ production.
- Log tại /opt/quangit-android/logs/a1-native-20261016.log và a1-probe-20261016.log; XML test/lint trong native.vQf9gG/build và các module build tương ứng.
- VPS Fast CI/static/hygiene/auth và CI-policy regression PASS; kết quả cuối tại PR. CI thêm Native contract tests chạy Kotlin/JVM trước Fast checks, nên main dispatch/deploy không đi trước kiểm thử native. CI này không chạy probe production, emulator hoặc Full CI. Exact-head GitHub/main/deploy được ghi ở PR. Không Full CI. UI/instrumentation/Android thật và các luồng auth có database nằm ở A2–A4; fixture A1 không chứng nhận chúng.
