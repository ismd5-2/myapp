> Update 24/10/2026: owner explicitly accepts fresh native installation without preserving old local data. Use the preserved review signer; missing old A3 key no longer blocks this fresh-install path. Historical restrictions below describe the recovery-only task. A4 status: ANDROID_A4_ACCEPTANCE.md.

# A3 native Android recovery — VPS2

Checked 24/10/2026. Repository: https://github.com/isrsa/myapp. Native package: com.ismd5.app. Current review: 0.5.1-Morphe / code 13. This is the Kotlin/Compose A3 project, separate from Android Agent and TWA.

## Trạng thái khôi phục

Mã nguồn A3 vẫn trong Git: đăng nhập/đăng ký/quên mật khẩu, xác thực bổ sung, Dashboard theo quyền và các thao tác A3 đã triển khai. Giao diện Morphe và cập nhật APK ở PR #178 được giữ lại, không quay về bản A3 cũ để làm mất các sửa lỗi mới. Repository đã chuyển sang isrsa/myapp, cùng repository ID; quyền đọc/ghi đã xác minh. CI native, Fast checks, Agent transport và Agent APK của head a5c9bdf đã chạy lại đạt trên tài khoản mới; PR #178 merge thành 928769540af85f6c97a7a0ffae6e5fa3b8dee197.

VPS2 hiện có JDK17, keytool/javac, Gradle8.13, Android platform36, Build Tools35.0.0, command-line tools/sdkmanager và adb. Không cần Android Studio hoặc emulator để build headless. Chạy build/test tuần tự; không chạy Full CI khi chưa được yêu cầu.

Khóa native A3 gốc chưa khôi phục được. Fingerprint công khai ở android/native/debug-certificate.json vẫn giữ nguyên (D3:32:62:57:...). Đã kiểm tra các vị trí ký/builder/backup còn truy cập được, ZIP Agent lưu trữ trên VPS2 và thư mục dự án/tải xuống Windows; chưa tìm được private key khớp. Không suy ra private key từ APK hoặc fingerprint. Khóa TWA pro.quangit.app và khóa Agent không thay được khóa A3 com.ismd5.app. Không thay assetlinks, không tạo khóa A3 mới và không gỡ/xóa dữ liệu ứng dụng trên điện thoại.

Chuỗi bản thử Morphe dùng khóa VPS2 hiện có, fingerprint 8D:85:DB:A6:...:38:60, được tách riêng trong android/native/review-certificate.json. Đã bảo tồn chính file khóa hiện có tại /opt/ismd5/signing/native-review/debug.keystore (dir700/file600), cùng bản sao byte-identical tại /opt/ismd5/backups/signing/native-review/debug.keystore. Hai bản này cùng máy, chưa phải sao lưu offsite. Khóa không ở Git, không được công khai qua Build Center. Bản thử 0.5.0 và0.5.1 cùng chữ ký; không cài đè được A3 gốc. Passkey/device acceptance cho A3 gốc vẫn cần khóa gốc và nghiệm thu riêng.

## Cách tiếp tục trên VPS2

Từ worktree riêng đã đối chiếu source:

```bash
# Kiểm tra toolchain và khóa thử hiện có — không ghi/sinh khóa.
bash scripts/android-native-vps2.sh doctor review

# Build cô lập, chạy core/app tests, assemble/lint và kiểm package/chữ ký.
bash scripts/android-native-vps2.sh build review

# Kiểm tra khả năng ký tương thích A3 gốc; hiện trả lỗi thiếu khóa.
bash scripts/android-native-vps2.sh doctor a3
```

Mặc định profile là a3. Thiếu khóa, sai fingerprint, sai quyền file hoặc không mở được private signing entry đều dừng trước khi compile; không để AGP tự tạo khóa thay thế. Profile review phải chọn rõ. Helper host dùng lại SDK/Gradle hiện có thay vì tạo thêm toolchain Docker; scripts/android-native-builder.sh vẫn là đường setup/smoke Docker theo checksum cố định nếu phải dựng lại máy. Lệnh native Docker cũng chặn khi thiếu debug-home/debug.keystore.

Đường mặc định: ANDROID_HOME=/opt/android-sdk, NATIVE_GRADLE_BIN=/opt/gradle/gradle-8.13/bin/gradle, NATIVE_WORK_ROOT=/opt/ismd5/native-work. Có thể đổi bằng biến môi trường; work root phải tuyệt đối và ngoài source. Helper khóa flock, một Gradle worker, timeout30 phút, yêu cầu RAM khả dụng/đĩa trống tối thiểu2GiB. Mỗi build sao chép source vào thư mục mới, bỏ build/cache/local.properties; APK, log, SOURCE.json và receipt JSON nằm trong work root, không tự publish/merge.

Receipt ghi package/version, profile, fingerprint signer, APK SHA-256/bytes và native source manifest. gitCommit là HEAD lúc chạy; workingTreeDirty=true nghĩa source có sửa chưa commit, không được gọi là chứng nhận release đúng commit. Đối chiếu nativeFiles trong SOURCE.json với Git khi cần. Unit/lint/build local không thay GitHub CI bắt buộc hoặc nghiệm thu Android thật.

Muốn kiểm tra kết nối nền tảng A3 mà không dùng tài khoản, chạy task đã có trên đúng source bằng Gradle8.13:

```bash
ANDROID_HOME=/opt/android-sdk /opt/gradle/gradle-8.13/bin/gradle \
  -p android/native --no-daemon --max-workers=1 :core:contractProbe
```

Probe chỉ bootstrap anonymous (CSRF cookie/login methods/me401), không gửi mật khẩu hay sửa dữ liệu. Không coi probe này là nghiệm thu đăng nhập/CAPTCHA/passkey/thiết bị thật.

## Khi có bản sao khóa A3 cũ

Khôi phục file nguyên gốc qua kênh riêng vào /opt/ismd5/signing/native-a3/debug.keystore, dir700/file600; không ghi đè file đang có. Có thể dùng đường tuyệt đối NATIVE_KEYSTORE_FILE. Với debug A3 gốc, alias androiddebugkey và mật khẩu debug chuẩn; nếu bản sao có mật khẩu khác, đặt NATIVE_KEYSTORE_PASSWORD, NATIVE_KEY_PASSWORD, NATIVE_KEY_ALIAS qua môi trường kín, không chèn giá trị vào lệnh hoặc Git.

Chạy doctor a3: keytool lấy mật khẩu từ biến môi trường (-storepass:env); public certificate xuất ra chỉ để so SHA-256 với pin gốc và xác nhận có PrivateKeyEntry. Build chỉ chạy khi khớp. Sau build, apksigner kiểm lại chữ ký APK và aapt kiểm package/version. Phải tăng versionCode nếu phát hành APK mới, giữ chữ ký cũ, rồi kiểm thử/CI trước publish. Không dùng secrets TWA thay khóa native và không xuất secret GitHub vào log.

Nếu mất hẳn khóa gốc, đánh dấu A3 signing BLOCKED; không chứng nhận cài đè A3. Phát triển mã và kiểm thử tiếp bằng profile review vẫn được. Việc chuyển chuỗi ký phát hành/binding hoặc di chuyển dữ liệu cần kế hoạch riêng, không thực hiện ngầm trong khôi phục công cụ.

## English operating notes

The A3 source and development toolchain are available on VPS2. Use doctor/build with the explicit review profile to continue development with the preserved Morphe signer. The default a3 profile requires the original private key and fails closed when it is absent or mismatched. Neither path generates a replacement key. The TWA and Agent keys are separate identities.

The host helper uses the pinned Java17/Gradle8.13/SDK36/BuildTools35.0.0 installation, isolated source snapshots, one worker, flock, resource checks and a30-minute limit. It runs core/app tests, assemble and lint, then checks the APK's signer/package and writes an integrity receipt. It never publishes or accepts an Android installation. Current local backups of the review key share one VPS; offsite recovery is not certified.

Restore an original A3 backup privately, retaining its existing alias/password, restrict its permissions and run doctor a3 before any build. Environment overrides are documented above; passwords are read through environment variables rather than process arguments. Keep the original fingerprint/assetlinks. Until its key is recovered, old-A3 in-place upgrades and device/passkey acceptance remain blocked. GitHub checks must succeed on the final PR head before merge/deploy; Full CI requires an explicit request.


## Verified recovery evidence (24/10/2026)

Host doctor review PASS; original a3 profile stops with signing key unavailable, without creating a replacement. Three negative builder regressions PASS (missing key, mismatched certificate, unknown profile). Full isolated host build core73 + app9 tests, assembleDebug and lintDebug PASS; APK SHA-256 d3b187d6abc12bc67c52e40b08738a32ee81e3eb00c9ff476cfdd2a557ed0f16 matches the published0.5.1 byte-for-byte. Build source snapshot is /opt/ismd5/native-work/build.m5NbOL, with workingTreeDirty=true recorded honestly in its receipt. Anonymous live contract probe against quangit.pro PASS: CSRF cookie, login methods and me401; no credentials submitted. No phone acceptance was performed.


Native update endpoint activated on24/10 after the merged #178 main CI PASS (9287695). The live Build Center also contains independent Windows updates, so activation applied only the two versioned native allowlist additions, preserving its existing Windows/EXE support. Live source before/after SHA-256:0311ce4a3c7f8ab30dadf0263f31dc5cfa9b85fc31e6b0b77232c297ddd64a98 /825f0e8802ad42c06ae2593ac8a86d9e8d13a071e4527eb80c770490863b08cf. Backup: /opt/ismd5/build-center/server.js.before-native-20261024-020250. Roll back only after checking for subsequent concurrent changes; restore that scoped backup and restart ismd5-build-center.service. Never replace the whole live server with the older ops copy and remove Windows support.

Live https://test.quangit.pro/api/updates/native/latest.json returns code13/0.5.1-Morphe. Its allowlisted APK HEAD/GET return200, streamed size11,441,455 and SHA-256 match the receipt above. NotifyVN/Agent/Windows feed responses remained byte-identical, login200 and protected general download401. The app's installed0.5.1 correctly reports current; a future update must increase code and preserve the review signer. This is HTTPS transport acceptance, not a phone installer test.
