# Android Device Agent · 0.2.0

## Scope

Separate application `com.ismd5.agent`, Android 11+, Shizuku in ADB shell mode (UID 2000). Does not replace the account application `com.ismd5.app`. Uses `uiautomator dump` in a Shizuku UserService; this is a snapshot bridge, not a persistent UiAutomation session. Native, Canvas and WebView element coverage depends on the target app.

Capabilities: inspect UI, guarded element tap, coordinate tap, swipe, Back/Home/Recent, Unicode text through explicitly selected Agent IME, live JPEG screen images about every 2 seconds while an authorized Dashboard viewer is present. Frames use shell `screencap`, not MediaProjection; no video/WebRTC in this version. FLAG_SECURE/DRM and device lock limitations remain. Cannot operate a separate hidden Android desktop.

## Device setup / Thiết lập điện thoại

1. Install Shizuku. Enable Developer options, USB debugging and Wireless debugging, pair and start Shizuku. Android 11+ can do this on-device. Restart Shizuku after reboot.
2. Install the Agent APK, open it and grant Shizuku access. Allow notifications and background execution for both apps; battery/autostart settings vary by vendor.
3. Admin → Android devices / Thiết bị Android → Add device / Thêm thiết bị. Enter a name, copy the HTTPS origin and one-time displayed device token into Agent. Connect.
4. For Vietnamese/Unicode input, enable Android Agent Keyboard in system keyboard settings and explicitly select it. Tap the destination text field before Enter text / Nhập liệu. Switch back to your normal keyboard afterward.
5. Open the device in Dashboard. Inspect reads the current hierarchy; click element validates a fresh hierarchy before touching. Coordinate taps/swipes operate on the current displayed screen. Avoid acting on an old frame during transitions.
6. Stop using the foreground notification or Agent Stop button. Revoke device in Dashboard permanently invalidates the token; create a new enrollment to reconnect.

## Backend and permissions

Uses the existing HTTPS reverse proxy and Socket.IO path `/socket.io`, namespace `/android-agent`. No extra public port or remote ADB access. `android.read` views devices, frames, cached UI and history; `android.write` enrolls, controls and revokes. Mutations keep existing session, CSRF, recent authentication and admin guards. Device tokens are shown once and stored hashed; Agent retains credentials only in memory. Process death requires explicit reconnect. A foreground service improves continuity but does not guarantee survival of force-stop, vendor battery management, memory pressure or reboot.

Only one admin session may own a device's 60-second control lease; viewing renews an owned lease every 20 seconds. One in-flight command per device. Device command request IDs are unique, bind action/arguments and the issuing session, and are not automatically replayed. A 30-second timeout or disconnect becomes UNKNOWN; late valid results can settle it. A reconnected Agent emits READY only after its serialized prior work drains. New READY fences old results and marks unfinished history unknown. On backend restart existing running commands become unknown at the next ready handshake.

Mongo collections AndroidDevice and AndroidCommand; unique request ID index and 7-day command-history TTL. No input contents, raw UI, screenshots or device token stored in command history/audit. Frames and snapshots live in memory until disconnect/revoke/shutdown. Audit must persist before dispatch. Requires a single application process for this initial transport; multi-node agent ownership/relay is not implemented. Do not enable load balancing for this feature until a cross-node relay/fence is implemented.

## Build

JDK17, Android SDK35/BuildTools35, Gradle8.9. From `android/agent`: `./gradlew --no-daemon --max-workers=2 :app:assembleDebug :app:lintDebug`. Debug APK is for sideload evaluation; do not claim release signing or physical-device acceptance from a successful build.

## Acceptance and rollback

Protocol tests plus isolated Mongo/Socket.IO tests and Fast CI must pass before merge. Verify actual install, Shizuku authorization, secure-window behavior, shell screenshot support, element coverage, Unicode IME, coordinate mapping/rotation, lost connection, force-stop and reboot on a physical phone. Automated fake-agent tests do not certify these device behaviors.

Rollback server source through the existing deployment pipeline; revoke enrolled tokens first if abandoning the feature. Device/command collections are additive; no existing user data migration. Stop/uninstall Agent and restore the normal input method on the phone. No production acceptance is implied by source completion.

## Validation evidence · 2026-10-20

- `assembleDebug` + `lintDebug`: PASS, 0 errors / 2 warnings (newer Core version suggestion and legacy backup declaration; backups remain disabled).
- APK SHA256 `68adf7ffe9b6a382d8d30ad1c9a517a6a1a49ab3f2f3188baf7c233e399293dc`; v2 signing verified; debug certificate SHA256 `8dfad4f1c8a5bdced1c3f21fe2ba07871da60b1f4bd7c5137fb3a8cbb965ddb0`.
- Protocol: 5/5 PASS. Isolated Mongo + real Socket.IO: enrollment, hash, deny bad/revoked token, two-session lease, duplicate/rebound request, late UNKNOWN result, audit failure, password redaction, revoked viewer grant and replaced-connection fence PASS.
- Chromium fixture: vi/en × 390/1280, real Metronic CSS/module, Unicode input, screen-to-device coordinates, XSS text, cancellation and listener cleanup PASS. This fixture is not a physical-phone or production-session certification.
- Fast CI and exact-head GitHub/main/deploy evidence: see release PR; no Full CI.

Local VPS Fast CI: 882/882 unit tests PASS, 0 failed/0 skipped; static/format/release hygiene PASS. Final connection-specific result/disconnect fencing rechecked with protocol + real Mongo/Socket.IO 6/6 PASS. Chromium vi/en 390/1280 PASS. Exact-head GitHub checks and production identity remain separate gates.

CI environment: transport uses Mongo7 with explicit healthcheck, matching existing browser workflows (Mongo8 on the hosted runner kernel refused startup with SERVER-121912). VPS isolated acceptance uses Mongo8. Android SDK setup explicitly requests platform-tools because the legacy tools package is no longer served. APK itself is unchanged by these CI configuration corrections.

## Dashboard element feedback · 2026-10-20

Ảnh có khung và số tương ứng danh sách element. Rê chuột trên ảnh hoặc rê chuột/focus nút Click trong danh sách để tô sáng vị trí. Click trên ảnh vẫn chạm theo tọa độ; nút Click trong danh sách dùng element đã kiểm tra. Sau click 5 giây, Dashboard đọc lại element một lần; nếu lệnh còn chạy thì chờ kết quả. Toast báo Thành công, Thất bại hoặc Chưa xác định từ kết quả thực thi, không coi HTTP tiếp nhận là thành công. Rời thiết bị hoặc mất kết nối hủy lịch đọc lại. Xoay màn hình xóa khung cũ; bấm Đọc element để lấy cây mới.

Numbered screenshot bounds match the element list. Hover the image or hover/focus a list Click button to highlight a position. Image clicks retain coordinate taps; list Click uses validated elements. Five seconds after a click, one inspect is requested, deferred until active work settles. Toasts report device success, failure or unknown outcomes; HTTP acceptance is not success. Leaving or disconnecting cancels the refresh. Rotation clears old bounds; use Inspect elements for a fresh tree. No APK update is required for this Dashboard-only change.


## Network Inspector / cấu hình · Agent 0.3.0
Install the 0.3.0 debug APK as an upgrade of com.ismd5.agent. Grant Shizuku and connect Agent as before. Select an installed launcher application (or enter its visible package), tap Start Network Inspector and accept Android VPN consent on the phone. The app must already be installed; Agent itself cannot be selected. Android replaces an existing VPN, so this feature cannot run alongside another VPN. No root, APK modification, CA installation or certificate-pinning bypass is performed. Native dependency is the official HevSocks5Tunnel 2.19.1 AAR, SHA256 107958f7a07051386248ba8dba778b63d8dcefdfb2c3665b0ee9a8c93de5f6ca; source archive SHA256 8bfdc02ce90b5007e30d7f538114c89cf5a9c00e776b624d5d7483d066879d47. Binary and bundled dependency license notices ship in app assets. ARM64 libraries have 16 KiB LOAD alignment.

The loopback SOCKS relay authenticates using random per-session credentials and protects outgoing sockets. Native tunnel consumes an AF_UNIX datagram peer; a bounded pump transfers original IP packets between it and Android TUN, preserving packet boundaries. It records local PCAP RAW link type101, up to 10 MiB; forwarding continues when the PCAP fills. First 500 flow metadata records are tracked per capture. Relay has 24 authenticated associations, native maximum64 sessions, and TCP idle timeout300 seconds. TCP TLS header parsing buffers at most32 KiB per direction and never decrypts application records. Other IP protocols are not forwarded. Existing app connections may need reopening when VPN starts. Stop and restart the Inspector after changing Wi-Fi/mobile networks; automatic VPN recovery/reboot startup is not enabled.

Cài APK 0.3.0 đè bản Agent cũ, cấu hình URL/token và kết nối Agent. Chọn ứng dụng rồi Bật Network Inspector, đồng ý hộp thoại VPN của Android. Xem bảng Network Inspector tại Admin → Android → Mở thiết bị. Lọc tên miền/IP/package và TCP/UDP bằng Lọc/tải lại; bảng tự nạp cursor ở 80%. Xuất metadata JSON lấy tối đa1.000 dòng theo bộ lọc, có cờ truncated khi còn dữ liệu. Dừng Inspector trên Dashboard cần android.write, xác thực gần đây và lease; việc bật VPN chỉ thực hiện từ điện thoại. Dừng trên điện thoại qua nút hoặc thông báo riêng. Sau khi dừng có thể Xuất PCAP gần nhất bằng trình chọn file Android. Bắt đầu phiên mới thay PCAP cũ. PCAP chứa gói gốc (HTTPS vẫn mã hóa, giao thức cleartext có thể lộ nội dung); file không được gửi lên Dashboard.

Dashboard forwards only validated metadata over the existing authenticated Agent namespace, with connection/revocation fencing and android.read watcher permission checks. Records persist in AndroidNetworkFlow, unique device/flow ID with monotonic seq updates, TTL7 days and a 5,000-row device cap. API history and export exclude expired rows. No frame, token, request body, TLS key or HTTP authorization is stored in this collection. Byte counters are relayed application payload bytes, not complete IP/PCAP bytes. Clock fields startedAt/updatedAt are device time; receivedAt is server time. Request ID means the last UI command observed within15 seconds, with no causal guarantee. ServerHello merely observes negotiation, not successful certificate validation or completed TLS. Generic connection_error cannot diagnose pinning/certificate failures. QUIC is opaque UDP; ECH may conceal SNI.

URL/token/package drafts save automatically after400 ms and when leaving Activity. AES-GCM key stays in Android Keystore; ciphertext stays in private preferences, backups disabled. Open Agent after process death to restore fields, then Connect; foreground sessions are not automatically restarted. Export JSON includes the token and must be kept private. Import accepts format ismd5-agent-config/version1, at most16 KiB, known string fields, valid HTTPS origin and device token; invalid imports leave existing settings unchanged. Import does not grant Shizuku/VPN permission, select an IME, start capture or connect to a server. An invalidated Keystore/app-data reset requires entering configuration again or importing your exported file.

Rollback server through the existing pipeline; stop VPN on the phone before downgrading Agent. Metadata collection is additive. To remove capture data, delete private app data/uninstall Agent and remove exported files separately; device metadata expires via retention. Revoking the Dashboard token prevents subsequent remote metadata access but does not stop a user-started local VPN; use the phone notification to stop it. Single application process relay limitation remains.

Validation: JVM tests cover config import/validation, fragmented/malformed TLS headers, bounded PCAP and real authenticated TCP/UDP loopback forwarding. An unprivileged native test drives complete IPv4 TCP/UDP packets through the real native engine and datagram pump, with no external network or TUN privileges. Mongo/Socket.IO tests cover metadata schema/redaction/authorization/filter/export. Chromium vi/en mobile/desktop covers live metadata/XSS and existing UI controls. These tests do not certify Android VPN consent, actual app traffic, device Keystore lifecycle, OEM background behavior or network changes on a physical phone.
