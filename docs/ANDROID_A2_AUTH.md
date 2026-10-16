## UI follow-up · 2026-10-17

VPS3: 30 Kotlin/TLS tests PASS; final assembleDebug/lintDebug/signature/package/versionCode check PASS. Lint 0 errors/7 warnings (existing dependency/manifest/KTX advisories plus the retired session heading resource). Final build log /opt/quangit-android/logs/auth-design-final-20261017.log; isolated project native.MPc7cZ. APK QuangIT-0.2.1-A2-debug.apk, 11,669,721 bytes, SHA256 d69e5c53ba78e03c434043bee3fd36025ba48a09e0ffb662323b6c9325888aef. Native source file manifest aggregate dd7bc9073944b421dbc07f42c148ed80a7147ffe44c547cd8f1a9074a683cf6f matches VPS1 and VPS3. Signing certificate matches preserved D3:32:62:57:C5:A6:58:CA:A8:0C:44:43:75:AD:79:6B:1E:FD:EE:87:3C:FB:6D:1D:87:CA:35:87:A8:AD:78:99. VPS1 Fast CI 23/23 PASS, syntax/static/hygiene PASS (/tmp/quangit-auth-design-fast.log). No native-core or vault implementation changes. Exact-head GitHub/release evidence is recorded at the PR.

Version 0.2.1-A2 / versionCode3 refines the existing Compose authentication screens. AuthDesign.kt centralizes the light/dark palette, typography, width-limited scrollable form surface, rounded inputs and primary/outlined/text actions. MainActivity keeps the same ViewModel/API flow; password visibility is RAM-only, all mutations remain busy-gated, and password/OTP/link state is never saved. Remember controls expose one checkbox semantics target; optional verification/session tools expand on demand. CAPTCHA is shown only when configured, and remains reachable without changing the proof-bound server flow.

New APK uses the existing native-dev certificate and can update versionCode2. Release variant remains disabled. Kotlin/TLS tests, assemble/lint/signature/package and local Fast CI are gates; exact results are recorded at the PR. No Android emulator/physical visual acceptance is claimed. A3/A4 remain pending. No new dependencies or backend configuration.

# A2 — Xác thực Android native

Issue [#90](https://github.com/isbase64/myapp/issues/90), MVP [#81](https://github.com/isbase64/myapp/issues/81). Tiếp nối [A1](ANDROID_A1_CONTRACT.md). A2 triển khai luồng tài khoản bằng Kotlin + Jetpack Compose; A3 Dashboard và A4 nghiệm thu Android thật được theo dõi riêng. Exact-head CI, merge và runtime được ghi ở PR phát hành.

## Phạm vi đã triển khai

- Đăng nhập mật khẩu, ghi nhớ phiên tùy chọn; kiểm GET me và quyền máy chủ sau khi nhận cookie. Payload login hoặc sự kiện socket không tự mở giao diện đã xác thực.
- Đăng ký, chờ/xác minh email và gửi lại; đăng ký không tự tạo phiên hoặc cấp quyền Admin.
- Quên mật khẩu với phản hồi chung; nhận/dán liên kết reset hoặc verify và xác nhận thủ công. Reset thành công quay về đăng nhập.
- 2FA/TOTP/recovery code và phê duyệt bằng email/thiết bị khác; giữ challenge trong RAM, giữ remember qua các bước. Phê duyệt qua socket chỉ thông báo; người dùng bấm Tiếp tục để server hoàn tất.
- Màn hình bắt buộc đổi mật khẩu, đăng xuất, kiểm tra lại phiên và xóa phiên cục bộ khi không xác nhận được logout. Xóa cục bộ không được thông báo là đã thu hồi phiên máy chủ.
- Form native vi/en, sáng/tối theo hệ thống, bàn phím/insets/scroll, khóa nút lúc gửi và Snackbar. Password/OTP/token không dùng SavedStateHandle hoặc rememberSaveable; hủy/đổi màn không tự gửi lại.
- Một Socket.IO ở foreground; đóng listener/transport khi ra nền/đổi luồng. Thu hồi phiên khóa giao diện ngay và loại phản hồi cũ bằng epoch; reconnect/đổi quyền kiểm lại me/grants. Màn hình forced-password không mở socket vì server chủ động từ chối socket của phiên này.

Không có WebView. Trình duyệt chỉ phục vụ CAPTCHA web theo cấu hình hiện có. Google/Facebook, Telegram và passkey chưa có UI đăng nhập native; app ghi rõ giới hạn này. Không gọi web OAuth complete từ cookie của Custom Tab. Recent-auth đã có phương thức client riêng; chưa có thao tác Admin nhạy cảm để tự tiếp tục sau reauth ở A2.

## Cookie, CSRF và lưu phiên

HTTPS origin cố định; TLS hệ thống, không redirect/retry ngầm/cache HTTP. Cookie jar riêng của app, chỉ host-only Secure auth_token/csrf_token/maintenance_admin và lang vi/en. Không mượn cookie trình duyệt, không thêm Authorization giả để miễn CSRF. Mọi POST dùng CSRF mới nhất; GET csrf-token đối chiếu cookie/body, cookie được cập nhật khi server xoay token.

Core chấp nhận success data:null của logout/reset/forgot và vẫn kiểm envelope/status/code/UTF-8/giới hạn 256KiB. Error có messageKey được server công bố cho khóa i18n đã biết; message dịch và cấu trúc cũ giữ nguyên. Không dùng chuỗi lỗi dịch để quyết định quyền. Mất phản hồi sau POST là kết quả chưa xác nhận; không tự replay thao tác.

remember=false chỉ giữ cookie trong RAM. remember=true chỉ lưu cookie có expiry sau khi GET me và quyền đã được kiểm chứng; thời hạn và thu hồi vẫn do AuthSession máy chủ quyết định. Không có refresh token hoặc tự giải JWT để cấp quyền.

AndroidSessionVault dùng AES-GCM với AAD/version, khóa không xuất được trong Android Keystore và AtomicFile trong noBackupFilesDir. Chỉ ciphertext được ghi; backup/transfer ứng dụng bị tắt. Ciphertext lỗi/khóa mất hoặc vô hiệu bị xóa, không khôi phục phiên. Logout xác nhận, me401 hoặc thu hồi xóa cookie/vault/alias; khi logout chưa xác nhận, UI bị khóa và cho phép kiểm lại hoặc xóa phiên khỏi thiết bị. Keystore và lifecycle vẫn cần thử Android thật ở A4; JVM MemoryVault không chứng nhận Android Keystore.

## CAPTCHA handoff dùng một lần

Các endpoint mới nằm dưới /api/auth/native, đều giữ CSRF/rate limit:

| POST | Vai trò |
| --- | --- |
| /admin-entry | Mở maintenance admin lane hiện có; không xác thực tài khoản |
| /captcha/start | Native gửi action, identifier, SHA-256 proofChallenge; server tạo id 256 bit |
| /captcha/info | Trình duyệt gửi id qua body để lấy provider/site key/action; không đưa id vào API path |
| /captcha/complete | Trình duyệt gửi token provider; tái sử dụng bộ kiểm hostname/time/action/score hiện có |

Native giữ proof ngẫu nhiên 256 bit trong RAM; chỉ id xuất hiện ở trang /auth/native-captcha. Trang bỏ query khỏi history trước khi nạp provider, no-store/no-referrer, CSP nonce và managed i18n/Metronic. Không gửi password, native proof hoặc cookie phiên qua trang này.

Sau xác minh, app gửi nativeCaptcha:{id,proof} cùng login/register. Server consume bằng một findOneAndUpdate với id hash, proof hash, HMAC chủ CSRF, định danh, action, policy hash, verifiedAt/usedAt và expiry. Vé có hạn năm phút; replay/race/sai chủ/sai định danh/sai action/hết hạn/đổi cấu hình đều bị từ chối. CAPTCHA OFF không tạo vé dùng để vượt chính sách sau này. Vé không tạo user/session và không miễn password, 2FA, phê duyệt, verification, maintenance hoặc quyền.

Login vẫn áp dụng ngưỡng CAPTCHA của server; register luôn theo cấu hình CAPTCHA. Browser link có admin=1 để mở cùng admin lane khi bảo trì; browser và native vẫn có cookie riêng. Chỉ các auth path hẹp được allowlist; tài khoản thường bị từ chối, register và API Admin vẫn bị chặn khi bảo trì.

Collection NativeCaptcha mới chỉ chứa hash/state, unique idHash và TTL expiresAt. Không thay schema tài khoản hoặc dữ liệu nghiệp vụ. Rollback backend cũ bỏ qua collection; client mới gặp API thiếu phải thất bại an toàn. Không xóa collection/khóa người dùng khi rollback.

## App Links và ký ứng dụng

Debug package pro.quangit.app.native.dev, versionCode 2, versionName 0.2.0-A2; release variant vẫn tắt. Không thay APK TWA pro.quangit.app hoặc release keystore.

Intent filter HTTPS chỉ bốn path reset/verify của quangit.pro. Core từ chối host/port/userinfo/path/query/token sai hoặc trùng; nhận link chỉ mở form, không consume token. Có ô dán đầy đủ liên kết nếu Android chưa tự mở app. Nhận autoVerify trong manifest và DAL HTTP đúng không đồng nghĩa thiết bị đã xác minh App Links.

android/native/debug-certificate.json chứa chứng chỉ công khai đã đối chiếu APK trên VPS3. /.well-known/assetlinks.json thêm binding native-dev bên cạnh TWA đã cấu hình, giữ riêng package/chứng chỉ. Cần kiểm public response sau deploy, rồi adb/thiết bị thật ở A4.

Builder mount /opt/quangit-android/debug-home vào /root/.android, thư mục 700/key 600; native build đối chiếu SHA-256 chứng chỉ APK với manifest công khai và fail khi sai. Sao lưu/chuyển debug key này an toàn khi đổi builder để APK cập nhật được. Không commit key, không tạo đè /root/quangit-android-signing/quangit-release.jks. Khóa release cũ vẫn mode600, 3498bytes và mtime1791921047 khi kiểm tra.

## Kiểm thử và giới hạn nghiệm thu

- 30 Kotlin/JVM tests: envelope, cookie/TLS/CSRF, login → challenge → me, remember false/restore/me401/logout, dữ liệu null, token/link validation, proof không ở URL, không replay mutation mất phản hồi và Socket.IO TLS nhận thu hồi.
- VPS3: core:test + app:assembleDebug + app:lintDebug, chữ ký v2/package/certificate. Log cuối và APK hash được bổ sung dưới đây sau build; lint warnings được ghi riêng, không tuyên bố warning-free.
- Fast CI trên Node22.23.3/PHP8.4.26: syntax/format/static/hygiene và 786/786 unit PASS, 0 fail/skip; central registry thay đổi nên chạy toàn bộ unit. Hai unit native và Mongo/auth regression có bằng chứng riêng.
- Mongo riêng: proof/CSRF/owner/action/identifier/policy/TTL/race/replay và maintenance role gates; regression login methods, email/approval/2FA PASS. Không dùng DB/volume production.
- Chromium: 12 tổ hợp ba provider × vi/en × light/dark ở 390px; form thật, cookie jar tách, CSP, xóa query, token proof và consume/replay. Provider network/widget doubles có chủ đích; không chứng nhận Google/Cloudflare thật. Production hiện bật reCAPTCHA v2, nên smoke tương tác provider thật và Android browser return vẫn là gate A4.
- Credential Browser CI ban đầu fail ở bước bấm tab Database trước khi view hoàn tất. Bài browser được sửa để chờ adminView=core, căn tab vào viewport và kiểm hit-test trước click thật; vẫn giữ assertions reader/owner/repair-cancel/mobile. Reader chỉ có database.read đã ở sẵn Database: không bấm lại tab để tránh đọc DOM cũ trong khi fragment navigation đang thay view; chờ renderer hoàn tất và dialog hủy đóng trước bước tiếp theo. Repro fail cũ và targeted PASS mới lưu tại /tmp/quangit-a2-database-browser*.log. Không đổi chức năng Database hoặc navigation để né bài kiểm thử. Lượt tiếp theo phát hiện assertion reader của Object Storage đọc controls trước async lifecycle init; chờ view/socket/controls hoàn tất rồi vẫn kiểm đúng một nút read-only, không bỏ assertion quyền. Bài Credentials cũng chờ tab đích hydration và late request thật sự settle trước khi kiểm DOM/socket; tránh đọc DOM trong khoảng fragment chưa mount và làm mạnh hơn kiểm tra không hồi sinh tab cũ. Load Balancer reader cũng tránh bấm lại tab đã mở sẵn; bài browser chờ view hoàn tất, hit-test tab và chờ AJAX/dialog đóng khi chuyển qua lại; giữ nguyên dirty-cancel và actions=0.
- Sửa assertion unit cũ: bỏ nhầm lẫn branding với managed translations/package/project/storage IDs; đúng tham số loader và EJS versioned CSS. Fixture PHP tự tạo tệp trạng thái tạm khi chạy riêng. Không đổi loader/CSS hay điều khiển CI production.

Không Full CI. Không emulator/KVM hoặc Android thật đã nghiệm thu. A4 còn Keystore/tamper/process death, Back/keyboard/rotation, live provider, App Links verification, cập nhật APK cùng chữ ký và logout/thu hồi trên điện thoại. A3 Dashboard chưa triển khai.

## Evidence build cuối

- VPS3 log: /opt/quangit-android/logs/a2-native-final-source-20261016.log; project native.HzFsoo; 52 tasks, BUILD SUCCESSFUL in 3m15s.
- 30 core tests PASS/0 fail/error/skip; lint 0 errors/6 warnings (4 GradleDependency, IntentFilterUniqueDataAttributes, UseKtx). SDK XML, Gradle9 deprecation, test override-parameter naming và unstripped .so là warnings đã thấy; không che kết quả.
- APK: /opt/quangit-android/out/quangit-native-debug.apk, SHA256 dae590287322dae5727b1101da4020b28c66ed447dc0ce37bdbecdd23e6cdb5f.
- Sorted native-file manifest aggregate trên worktree và VPS3 đều 1c1c7c595b8d9171023ff0d131862704e590105f4f7e1672912e2fba415d7df5. Công thức: find android/native -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum.
- Certificate SHA256 D3:32:62:57:C5:A6:58:CA:A8:0C:44:43:75:AD:79:6B:1E:FD:EE:87:3C:FB:6D:1D:87:CA:35:87:A8:AD:78:99, khớp nhiều build dùng debug-home; key mode600. Release keystore giữ nguyên.
- VPS1 Fast CI: /tmp/quangit-a2-fast-final.log, 786 PASS. Auth/Mongo suite: /tmp/quangit-a2-auth-acceptance.log, 21 PASS; ma trận browser mở rộng: /tmp/quangit-a2-matrix-final.log, 12 tổ hợp trong native handoff suite. Screenshots tại /tmp/quangit-a2-evidence.
- Exact-head GitHub CI, merge/main/deploy/runtime và public assetlinks được ghi tại PR liên kết Issue #90; không dùng build trung gian để chứng nhận native source mới hơn.
