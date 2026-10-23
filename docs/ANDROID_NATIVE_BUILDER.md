## Native A3 builder restored on VPS2 — 2026-10-23

The current native project is com.ismd5.app; the active repository is isrsa/myapp. Use the existing VPS2 Java17/Gradle8.13/SDK36 toolchain through scripts/android-native-vps2.sh doctor/build with the explicit review profile while the original A3 private key is unavailable. The default a3 profile fails closed. Preserve /opt/ismd5/signing/native-review and its local backup outside Git; a same-host copy is not offsite recovery. Original A3/TWA/Agent keys are distinct. Current procedures, source/signing receipts, restoration and limits: [ANDROID_A3_RECOVERY.md](ANDROID_A3_RECOVERY.md).

# Android native builder tạm trên VPS3

Phạm vi: chuẩn bị và kiểm chứng máy build headless cho Kotlin + Jetpack Compose; Issue [#81](https://github.com/isbase64/myapp/issues/81). Không phải ứng dụng xác thực/Admin Dashboard hoàn chỉnh. Không thay pipeline TWA hiện có và không dùng WebView trong ứng dụng smoke.

## Môi trường và cách chạy

VPS3 `quangit3`: CentOS 8 x86_64, 2 vCPU, 3736 MiB RAM, root 19 GiB. Sau khi máy được ổn định, HugePages_Total=0, MemAvailable khoảng 3 GiB. Đã thêm swap 2 GiB tại `/swapfile-quangit-android`, mode 600, đăng ký trong fstab. Không xóa dữ liệu/dịch vụ để lấy tài nguyên.

Host cần Docker, Bash, curl, unzip, sha256sum, flock, timeout. Không cài Java bằng RPM trên CentOS 8; dùng image Temurin JDK 17 được pin bằng digest trong script. Không cài GUI Android Studio, emulator hay self-hosted GitHub runner.

Tại checkout source trên máy build:

```bash
bash scripts/android-native-builder.sh setup
bash scripts/android-native-builder.sh smoke
```

Thư mục mặc định `/opt/quangit-android`; đổi bằng `ANDROID_BUILDER_ROOT` là đường dẫn tuyệt đối. Không dùng thư mục chứa dữ liệu ứng dụng/bí mật làm builder root. `setup` chấp nhận các license Android SDK chuẩn, tải ZIP SDK/Gradle từ nhà phát hành và kiểm SHA-256 cố định trước giải nén. Không thay sysctl/swap/dịch vụ host trong script.

| Thành phần | Phiên bản |
| --- | --- |
| JDK container | Temurin 17; digest cố định trong script |
| Command-line tools | 22.0 (ZIP 15859902) |
| Android SDK platform / target | 36 |
| SDK Build Tools | 35.0.0 |
| Gradle | 8.13 |
| Android Gradle Plugin | 8.13.2 |
| Kotlin / Compose compiler plugin | 2.2.21 / 2.2.21 |
| Compose BOM | 2025.10.01 |
| Activity Compose | 1.11.0 |
| minSdk | 24 |

Bộ phiên bản cố định phục vụ kiểm chứng môi trường, không tuyên bố là bộ mới nhất. Tham chiếu compatibility: https://developer.android.com/build/releases/agp-8-13-0-release-notes và https://developer.android.com/develop/ui/compose/setup-compose-dependencies-and-compiler.

## Giới hạn tài nguyên và kết quả

Script yêu cầu ít nhất 2 GiB RAM khả dụng; setup cần 5 GiB đĩa trống, smoke cần 2 GiB. Container giới hạn 1,5 CPU, 2 GiB RAM/3 GiB RAM+swap, 256 PID, timeout 30 phút; một Gradle worker, heap 1 GiB, Kotlin chạy trong process, không daemon lâu dài. flock chặn hai lần chạy đồng thời trên cùng builder root. Chạy tuần tự với các bộ kiểm thử/build nặng khác.

Mỗi smoke tạo thư mục source/output riêng `smoke.*` từ `android/native-smoke`, chạy `assembleDebug` + `lintDebug`, xác minh chữ ký và manifest, rồi chép APK vào:

```text
/opt/quangit-android/out/quangit-builder-smoke-debug.apk
```

Package `pro.quangit.buildersmoke`, versionCode 1, UI Compose có strings en/vi. Không quyền INTERNET, không gọi backend, không có login/register/reset/dashboard. APK chỉ ký debug; không dùng nó thay ứng dụng QuangIT đang cài. Build/lint/signature PASS chỉ chứng nhận toolchain; chưa chứng nhận hiển thị/vận hành trên Android thật.

Lưu stdout/stderr mỗi lần chạy vào `logs/` để nghiệm thu. Gradle cache nằm trong builder root, không trong Git. Không commit APK, cache, SDK hoặc khóa ký. Fast CI thông thường kiểm repo; build Android ở VPS là chứng nhận riêng, không suy ra từ Fast CI.

## Khóa ký và dữ liệu cần giữ

Keystore hiện có `/root/quangit-android-signing/quangit-release.jks` được giữ nguyên. Script không mount đường dẫn này, không đọc mật khẩu, không tạo đè keystore. Trước khi chuyển từ APK TWA sang native thật phải đối chiếu applicationId, chứng chỉ và versionCode; smoke chưa giải quyết gate đó.

SDK/Gradle/downloads/cache có thể tái tạo. Thư mục source Git, log kết quả cần giữ, APK cần dùng và keystore không được dọn cùng cache. Không dùng Docker prune volumes hay xóa dịch vụ điều khiển để chuẩn bị build.

## Chuyển sang VPS2

1. Khi VPS2 online, kiểm RAM/đĩa/Docker và chọn builder root riêng; tối thiểu đủ preflight ở trên, khuyến nghị khoảng 4 GiB RAM và swap.
2. Checkout đúng commit repo, chạy setup rồi smoke. Không cần chép SDK/cache từ CentOS sang máy mới.
3. Đối chiếu log build/lint/signature/manifest. Chưa chuyển công việc chính nếu smoke không PASS.
4. Khi cần ký release thật, chuyển/khôi phục bản sao keystore qua kênh bảo mật cùng thông tin cần thiết; không cho khóa vào Git hoặc log. Không tạo khóa mới để thay khóa cũ.
5. Dừng tác vụ build VPS3, lưu source/log cần thiết rồi mới dọn từng thư mục builder đã xác định. Chỉ bỏ swap tạm khi đủ RAM cho swapoff và bỏ đúng dòng fstab tương ứng; không ảnh hưởng các swap/dịch vụ khác.

## Nghiệm thu 16/10/2026

- Setup PASS: SDK/Gradle archive SHA-256 khớp; SDK tools 22.0, API 36, Build Tools 35.0.0; JDK thực tế 17.0.20.1.
- `assembleDebug :app:lintDebug` PASS trên VPS3: BUILD SUCCESSFUL in 12m 9s, 48 tasks executed. Khóa chạy đồng thời từ chối lần chạy thứ hai đúng dự kiến.
- Lint 0 errors / 4 warnings: GradleDependency ×2 (bộ phiên bản được pin), DataExtractionRules và MissingApplicationIcon của app smoke. Log còn cảnh báo SDK XML v4/v3, không strip libandroidx.graphics.path.so và Gradle deprecation; không có lỗi build, không tuyên bố đã hỗ trợ Gradle 9.
- APK ~9,9 MiB; apksigner verify PASS, APK Signature Scheme v2=true, một signer. Manifest: pro.quangit.buildersmoke / minSdk 24 / targetSdk 36.
- APK SHA-256: `a05fe635c573252d1d2e86434d6beb5f5587df43c2606f3b5dba75a4f4c7e913`.
- Log: `/opt/quangit-android/logs/setup-20261016.log`, `smoke-20261016.log`; lint XML/HTML trong `smoke.D46vDe/app/build/reports/`. Sau build RAM khả dụng ~2,9 GiB, đĩa trống ~7,5 GiB, swap dùng ~4,5 MiB. Container tự xóa khi kết thúc.
- Keystore mode 600 / 3498 bytes / mtime 1791921047 giữ nguyên so với trước setup.
- Bash syntax, Admin guide checker, Fast CI/static/hygiene local và 9/9 Android/TWA regression PASS. Exact-head GitHub CI/merge được ghi tại PR.
- Chưa nghiệm thu thiết bị thật, chưa triển khai các tính năng A1–A4, không Full CI.

## A1 native project

The command native builds android/native (core:test, app:assembleDebug, app:lintDebug); native-probe explicitly runs the Kotlin anonymous read-only contract probe against quangit.pro. Output out/quangit-native-debug.apk uses development package pro.quangit.app.native.dev. Release disabled; no keystore access. See [ANDROID_A1_CONTRACT.md](ANDROID_A1_CONTRACT.md).

## A2 — stable native-dev signing

A2 native uses versionCode2/0.2.0-A2 and package pro.quangit.app.native.dev; release stays disabled. Builder mounts its dedicated debug-home to /root/.android, keeps directory700/key600 and compares the signed APK SHA-256 certificate against android/native/debug-certificate.json. Save/restore this key securely when moving to VPS2 or rebuilding the host; otherwise existing native-dev installs cannot update. Never replace the separate release keystore. The checked certificate is public; its private key is outside source and must not be committed.

[Auth implementation, tests and Android acceptance limits](ANDROID_A2_AUTH.md). A normal native build runs core:test, assembleDebug and lintDebug, then verifies package/signature/certificate. A certificate mismatch fails the build rather than silently publishing an APK under a new key. The snapshot builder and its logs/APK remain under /opt/quangit-android; SOURCE_COMMIT and a sorted native-file SHA manifest associate them with reviewed source.
