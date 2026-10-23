## Current recovery status — 2026-10-24

Repository is now isrsa/myapp. PR #178 merged as928769540af85f6c97a7a0ffae6e5fa3b8dee197 after native/Fast/Agent CI PASS; merged-main CI also PASS. The native public update feed is active: latest.json and APK return200 with code13/0.5.1 and the verified SHA-256 below. Source/toolchain restoration and fail-closed signer profiles are documented in [ANDROID_A3_RECOVERY.md](ANDROID_A3_RECOVERY.md). The original A3 private key remains unavailable: no old-A3 in-place upgrade or phone/passkey acceptance is claimed. Earlier CI/quota/401 notes below record the pre-restoration state.

# Native Android — Morphe appearance and updates

Version: 0.5.1-Morphe / code 13 · 2026-10-23 · package com.ismd5.app.

## Sử dụng

Giao diện đăng nhập, đăng ký, xác thực và Admin dùng nền dịu, thẻ chuyển sắc và nút bo tròn theo bản Morphe đã duyệt. Tên ứng dụng lấy từ siteName của hệ thống. Nút bánh răng mở Cài đặt: chọn Theo hệ thống/Sáng/Tối, chọn màu nhấn hoặc nhập mã #RRGGBB rồi Lưu. Thiết lập chỉ lưu trên máy. Thanh nhóm Admin và tab con chỉ hiện chức năng tài khoản có quyền; API và xác nhận thay đổi của A3 được giữ nguyên.

Ứng dụng kiểm tra bản mới khi mở, tối đa mỗi 6 giờ; có thể bấm Kiểm tra cập nhật trong Cài đặt. Khi có bản mới, chọn Tải hoặc Để sau (hoãn nhắc 24 giờ). Màn tải hiện phần trăm và MB đã tải/tổng; Đóng chỉ đóng màn hình, tác vụ tải nền tiếp tục. Chạm thông báo để mở lại. Nếu Android yêu cầu, cấp quyền thông báo để thấy trạng thái tải. Từ chối thông báo không vô hiệu hóa tải.

Chỉ APK đúng package, versionCode cao hơn, đúng dung lượng, SHA-256 và cùng chữ ký hiện tại mới được chuyển sang sẵn sàng cài. Khi màn cập nhật còn mở, tải xong sẽ mở trình cài; nếu màn đã đóng, mở lại và bấm Cài đặt. Lần đầu Android có thể yêu cầu quyền cài từ nguồn này: mở quyền, quay lại và bấm Cài đặt. Xác nhận bằng hộp thoại Android; ứng dụng không tự đồng ý thay người dùng. Android đóng ứng dụng khi thay APK. Hủy cài đặt có thể thử lại; lỗi tải có nút Thử lại, file tải dở bị xóa và tải lại từ đầu.

## Usage

The gear button opens local appearance settings: System/Light/Dark and a preset or #RRGGBB accent. Save applies and persists the choice. Authentication and Admin actions retain A3 behavior, server branding and permission gates. The group bar and section tabs show only permitted destinations.

An opening check is cached for six hours; Settings also offers a manual check. Download or defer reminders for 24 hours. The full-screen progress view shows percentage and downloaded/total MB. Close leaves the foreground download running; its notification reopens the screen. Notification denial does not disable downloading. APK verification checks package, newer versionCode, exact byte count, SHA-256 and equality with the installed app's current signer set. A verified download opens Android's installer only while the update screen is visible; otherwise reopen and tap Install. Grant per-app unknown-source permission if Android requests it, return and tap Install again. Android owns the final confirmation and application replacement. A cancelled install can be retried; interrupted downloads restart from zero.

## Signing limitation for this review build

The original A3 debug certificate remains pinned in android/native/debug-certificate.json and website assetlinks. Its private key was on VPS3 and was not found on the available VPS1/VPS2 hosts. The APK built on VPS2 uses the pre-existing VPS2 debug signer (SHA-256 8D:85:DB:A6:96:24:48:7C:8E:F8:6B:84:9B:4C:58:F5:1F:72:38:83:31:08:06:2E:EB:89:C5:96:0D:6C:38:60). It cannot replace the old A3 installation. No device data was cleared and no uninstall was performed. Restore the original private key to deliver an in-place A3 upgrade. Do not rotate assetlinks or claim native passkey acceptance for this new signer. Subsequent builds updating this review installation must retain its signer and increase versionCode.

## Feed and operation

Metadata: https://test.quangit.pro/api/updates/native/latest.json. APK URLs are on the same HTTPS origin. Redirects are rejected; metadata is bounded to 32 KiB and APKs to 200 MiB. Checks/downloads are serialized. Cache is internal and installation uses a non-exported read-only ContentProvider with a temporary URI grant. No account token is sent to the update origin.

The Build Center source is versioned in ops/build-center/server.js. Native routes accept only GET/HEAD, package com.ismd5.app, source build, and filenames matching ismd5-native-X.Y.Z-morphe-debug.apk. Uploaded files, arbitrary paths and other packages are excluded. Existing NotifyVN/Agent feed rules and protected general downloads retain their behavior. The publisher derives bytes/hash/code from artifacts; publish the verified final APK to /opt/ismd5/artifacts, root:caddy 0644, then run /opt/ismd5/scripts/publish_apks.py. This makes allowlisted update artifacts public, as required for token-free checks; other Build Center files remain protected.

Before activating server changes, compare the live base SHA, back up /opt/ismd5/build-center/server.js and validate node syntax. Install the tested Git version atomically and restart only ismd5-build-center.service. Verify login, old feeds, native metadata and the streamed APK hash. Roll back by restoring that server backup and restarting the same unit; remove an incorrect native artifact and regenerate the catalog. Keep auth.json, uploads and signing keys intact. No database migration or new port is required.

## Validation scope

Core tests cover hostile manifest fields/origins/bounds. Robolectric tests cover same/wrong signer, byte/hash mismatch, tampering, interrupted cache recovery, deferral, provider isolation and appearance persistence. Compose fixtures render shared production login/register/Admin/download/installing components in both modes and check permission-filtered navigation; fixture data is not a live authenticated session or physical-phone installation proof. Related A3/branding/feed Node tests, native build/lint and Fast CI are release gates. Full CI was not requested. Physical Android install confirmation, upgrade/relaunch, OEM notification behavior and old-A3 passkeys require device acceptance and the original signing key.

VPS2 0.5.0 local evidence: 73 core tests and 8 app/Compose tests PASS (0 failures/skips), assembleDebug and lintDebug PASS, 10 vi light/dark fixture renders reviewed. A3/branding/feed Node regressions 34 PASS; Fast CI 41 PASS including static/guide/format/release hygiene. APK size 11,690,048 bytes; SHA-256 8688e68a50b00546fb9dfc5e96d8240ea160cf21a0e875865539977df63cba3d. The four-screen render board is docs/images/android-native-morphe.png. GitHub CI and activation evidence are tracked in the release PR and do not certify a physical A3 upgrade.


## 0.5.1 follow-up

Closing the update view explicitly disables automatic installer handoff; foreground downloading and cached verified APKs are retained. Opening the view later does not restore that handoff. The user taps Install. The regression drives downloading → Close → download complete → reopen and verifies retained progress/verified APK and an unset handoff flag. Original A3 signing-key searches have not found a usable copy on available VPS hosts or Windows Downloads/Documents/Desktop/project folders; first_app.zip contains no .jks/.keystore entries. No signing identity/binding was rotated.

PR #178 remains unmerged because mandatory GitHub jobs failed before test steps started (CI and Android Agent runs, retry attempt 2). No replacement repository has been verified through the connector; do not assume isrsa/myapp is active. The native public feed has not been activated: the old Build Center route returns 401. The existing public NotifyVN/Agent feeds remain separate. A new review artifact and local checks do not replace that required merge/deploy gate.


The previously supplied GitHub Actions usage screenshot confirms that the isbase64 account had exhausted its included Actions minutes. Current jobs stop before test steps, consistent with that quota block; rerunning code cannot restore account quota. Restore Actions capacity or complete/verify an authorized repository migration before rerunning the mandatory checks. Do not change account billing, move the repository or bypass checks implicitly as part of an APK bug fix.

VPS2 0.5.1 evidence: 73 core + 9 app/Compose tests PASS, assembleDebug/lintDebug PASS, related A3/brand/feed Node regressions 34 PASS, Fast CI 41 PASS (0 failures/skips). APK SHA-256 d3b187d6abc12bc67c52e40b08738a32ee81e3eb00c9ff476cfdd2a557ed0f16; size 11,441,455 bytes. apksigner confirms the same current signer as the 0.5.0 review APK; package remains com.ismd5.app and code increases 12 → 13. This establishes signing/version compatibility for the two review APKs, not physical-device upgrade acceptance or old-A3 compatibility. Filename: ismd5-native-0.5.1-morphe-debug.apk. The native public feed remains inactive pending the required GitHub checks.
