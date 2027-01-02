# Android Agent OTA · GitHub Releases

Từ 0.7.0 (versionCode 29), bản release của `com.ismd5.agent` được ký trên GitHub Actions. Chứng chỉ SHA-256 là `92c6d27d082f945a7832f7ea5a2f95b828cd5751a6bcedd042f97d63ff76a02f`. Khóa cũ trên VPS2 không dùng được cho kênh này. Trước khi gỡ bản cũ, xuất riêng kịch bản và bộ sưu tập cần giữ, lưu thông tin kết nối ở nơi an toàn. Gỡ ứng dụng xóa dữ liệu cục bộ. Sau khi cài lại, cấp quyền và ghép nối ADB Wireless nếu cần. Từ bản 0.7.0 có thể cập nhật tại chỗ khi cùng chữ ký và versionCode tăng.

## Quy trình phát hành

1. Giữ môi trường GitHub `android-agent-release` giới hạn cho nhánh `main`. Hai Secrets của môi trường là `AGENT_P12_BASE64` (PKCS12 mã hóa base64, alias `android-agent`) và `AGENT_STORE_PASSWORD`. Không đưa bí mật vào Git, tham số dispatch hoặc artifact. Khi khôi phục từ bản sao lưu, đối chiếu fingerprint trước khi cấp lại Secrets.
2. Tăng versionCode và versionName trong PR. Sau CI và merge, chạy `gh workflow run android-agent-release.yml --ref main`. Job build kiểm thử, lint và tạo APK release. Job ký trên máy riêng kiểm tra package, URL OTA, chữ ký và căn chỉnh. Job publish xác nhận main vẫn đúng SHA và versionCode tăng rồi tạo GitHub Release `android-agent-v<versionName>-code<versionCode>` chứa APK và `latest.json`. Không ghi đè tag hoặc thay đổi bản Latest của sản phẩm khác.
3. Đồng bộ thủ công đúng hai tệp của tag đã xác minh sang máy chủ OTA. Dùng `gh release download <tag> -R ismd5-2/myapp -p '*.apk' -p latest.json` trong thư mục riêng. So sánh sourceCommit, package, versionCode, sizeBytes và sha256. Chạy `apksigner verify --verbose --print-certs` và kiểm tra fingerprint ở trên. Chỉ đưa APK đã xác minh vào thư mục công khai `/var/www/ismd5-android-agent/`, kiểm tra tải xuống bằng HTTPS rồi thay `latest.json` bằng thao tác đổi tên nguyên tử trên cùng phân vùng. Không ghi đè APK đã công bố. Giữ bản cũ cho các lượt tải đang chạy.
4. Kiểm tra HTTP 200 trực tiếp, không chuyển hướng tại https://quangit.pro/api/updates/android-agent/latest.json và apkUrl cùng origin. Đối chiếu lại SHA-256 của APK công khai với GitHub. Nếu cần thu hồi, khôi phục metadata trước đó. Android không tự hạ phiên bản đã cài.

GitHub Releases là kho phát hành. Liên kết tải asset GitHub có chuyển hướng nên Agent tải từ bản sao HTTPS. Kênh cấu hình Hot Update dùng khóa ECDSA riêng và không thuộc quy trình phát hành APK. Tài liệu VPS2 bên dưới chỉ mô tả lịch sử.

# Android Agent OTA update — 0.6.7

The Android Agent Settings page has its own update card with manual check, manual download, install via Android package installer, HTTPS feed customization, and separate automatic check/download toggles.

The default feed is https://test.quangit.pro/api/updates/android-agent/latest.json.
The Build Center serves only signed artifacts matching the Android Agent filename + package whitelist. Normal Build Center content remains protected by login.

Behavior:
- Periodic JobScheduler checks every 6 hours when connectivity is available. Checks on app open are throttled to 6 hours.
- Auto-check defaults ON and auto-download defaults OFF. A downloaded update prompts the user with a local notification, not a silent install.
- Feed must use HTTPS; APK must use the same HTTPS origin, matching package, strictly newer versionCode, matching size, SHA-256, and an Android signing certificate matching the installed package.
- APK is cached privately and shared read-only via the non-exported AgentUpdateFileProvider with a temporary URI grant to the system installer.
- Settings are stored in separate SharedPreferences; OTA never wipes or overwrites AgentConfigStore, AdbIdentity, controls, connection token, or Shizuku/ADB pairing data.
- Existing update settings persist across normal installs. To retain all other settings, **update in place**, do not uninstall the app.
- Android 8+ requires the user to allow installation from this app's source and confirm the package install. No remote or automatic silent installer.
- The exported UpdateJobService is protected by android.permission.BIND_JOB_SERVICE; update ContentProvider is not exported and only serves the verified APK.
- Background failures must not crash MainActivity or prevent Agent connecting. Users can check manually if JobScheduler is unavailable.
- The user should test in-place install, existing ADB reconnect, settings persistence, foreground service health and update notification on a real Android phone. JVM tests don't replace real-device verification.


## v0.6.8: Signed Hot Update
- Endpoint https://test.quangit.pro/api/hot-updates/android-agent/latest.json, SHA256withECDSA P-256 verification.
- Allowlist: reconnectMaxDelayMs 5000–30000 (applies to next socket connection), notice max 120 characters.
- Revision checks, per-app compatibility, previous-config rollback; no code injection, DEX, shell or user preference overrides.

## Build Center Hot Update publisher
- Root-only signing key on VPS2 at /root/.ismd5-hot-update/signing-private.pem (never commit).
- Versioned publisher source: scripts/hot-publish-android.js. The release endpoint exposes only /api/hot-updates/{notifyvn|android-agent}/latest.json.
- Manifest contains signed base64 JSON bytes; app verifies ECDSA P-256 SHA-256 with pinned public key and hard allowlist.
- New release revisions must increase monotonically; to revoke an unwanted release, sign a new revision with previous safe values. Clients also expose a one-level local rollback.
- APK 0.1.10 (NotifyVN) and 0.6.8 (Agent) are prerequisite base clients.

## v0.6.9 — Update prompt, defer and background download
- Signed Hot Update is silent and uses an independent scheduled connectivity-constrained job, even if APK auto-check is disabled.
- APK release metadata is automatically checked; auto-download is configurable. An in-app Snackbar-style view offers Update/Later, percentage while downloading, and Install/Later after verification.
- Later snoozes the selected release for up to 24 hours, reset on next app opening. Repeated metadata for the same APK does not reset snooze.
- A user-started foreground Android dataSync service downloads in the background and reports progress via Android notification and in-app percentage; hash, package, version and signer are validated before installation.
- The system installer requires explicit user approval. APK and partial download are removed at next app start after actual installed version upgrade, retaining connection and ADB pairing data.
- OEM background/battery constraints and physical-device installation remain acceptance criteria.
